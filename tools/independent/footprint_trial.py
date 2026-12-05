"""Independent footprint-union prototype; no model, Studio, or world calls.
Input zones specify design intent; this compiles only geometry, not aesthetics.
"""
import argparse
import collections
import itertools
import json
from pathlib import Path

def connected(points):
    if not points:
        return False
    seen = {next(iter(points))}
    queue = collections.deque(seen)
    while queue:
        x,z = queue.popleft()
        for q in ((x-1,z),(x+1,z),(x,z-1),(x,z+1)):
            if q in points and q not in seen:
                seen.add(q)
                queue.append(q)
    return seen == set(points)

def footprint(zones, bounds, floor):
    w,h,d = bounds
    top = {}
    for x,z,dx,dz,roof in zones:
        if not (0 <= x < x+dx <= w and 0 <= z < z+dz <= d and floor+5 <= roof < h):
            raise ValueError("invalid footprint zone")
        for p in itertools.product(range(x,x+dx),range(z,z+dz)):
            top[p] = max(roof,top.get(p,roof))
    if not connected(top):
        raise ValueError("footprint must be face-connected")
    boundary = {p for p in top if any(q not in top for q in adjacent(p))}
    interior = set(top)-boundary
    if not connected(interior):
        raise ValueError("interior must be connected and nonempty")
    return top,boundary,interior

def adjacent(p):
    x,z = p
    return ((x-1,z),(x+1,z),(x,z-1),(x,z+1))

def envelope(zones, bounds, floor, doors, windows, wall="concrete", roof="wood"):
    top,boundary,interior = footprint(zones,bounds,floor)
    doors,windows = set(doors),set(windows)
    if not doors <= boundary or not windows <= boundary or doors & windows:
        raise ValueError("openings must be distinct boundary cells")
    if any(not any(q in interior for q in adjacent(p)) for p in doors):
        raise ValueError("door must face interior")
    out = {}
    for (x,z),yroof in top.items():
        out[x,floor,z]="wood"
        out[x,yroof,z]=roof
        if (x,z) in boundary:
            for y in range(floor+1,yroof):
                if (x,z) in doors and y <= floor+3:
                    continue
                out[x,y,z] = "glass" if (x,z) in windows and floor+2 <= y <= floor+3 else wall
        # Vertical closure on higher side of any roof step; no interior floor/wall below lower roof.
        lower = [top[q] for q in adjacent((x,z)) if q in top and top[q] < yroof]
        if lower:
            for y in range(min(lower),yroof):
                out[x,y,z]=roof
    return out,interior

def boxes(cells):
    # Deterministic greedy packing, with no overlapping elements.
    pending = dict(cells)
    result = []
    while pending:
        x,y,z = min(pending,key=lambda p:(p[1],p[2],p[0]))
        material = pending[x,y,z]
        x1,z1,y1=x+1,z+1,y+1
        while pending.get((x1,y,z))==material:
            x1+=1
        while all(pending.get((i,y,z1))==material for i in range(x,x1)):
            z1+=1
        while all(pending.get((i,y1,k))==material for i in range(x,x1) for k in range(z,z1)):
            y1+=1
        for p in itertools.product(range(x,x1),range(y,y1),range(z,z1)):
            del pending[p]
        result.append({"id":f"part-{len(result)+1:03}","shape":"box","mode":"add",
                       "origin":[x,y,z],"size":[x1-x,y1-y,z1-z],"material":material})
    return result

def sample():
    bounds=(32,20,32)
    floor=4
    # Hand-authored comparison intent: road-side entry, offset living wing, garden-side narrowing.
    zones=[(9,7,14,9,9),(10,14,16,7,11),(13,19,10,6,10)]
    doors={(x,z) for x in range(15,18) for z in (7,24)}
    windows={(9,z) for z in range(9,14)} | {(25,z) for z in range(16,20)} | {(x,20) for x in (23,24)} | {(x,24) for x in (19,20,21)}
    env,interior=envelope(zones,bounds,floor,doors,windows)
    cells={}
    foundation={(x,z) for x,y,z in env if y==floor}
    for x,z in itertools.product(range(32),range(32)):
        # Modelled terrain: lower road edge; irregular upper terraces instead of full-width bands.
        height=3
        if 5<=z<=24 and 5<=x<=27:
            height=4
        if (z>=22 and 3<=x<=11) or (z>=21 and 23<=x<=28):
            height=5
        # A level foundation is deliberately under the building and the route.
        if (x,z) in foundation or (15<=x<=17 and 1<=z<=29):
            height=4
        for y in range(height):
            cells[x,y,z]="stone"
    cells.update(env)
    # Road/entry and rear terrace are independently chosen external surfaces.
    for x,z in itertools.product(range(15,18),range(1,30)):
        if (x,floor,z) not in cells:
            cells[x,floor,z]="wood" if z>=24 else "concrete"
    for x,z in itertools.product(range(13,23),range(25,29)):
        cells[x,floor,z]="wood"
    # One-block support underneath all deck cells without altering headroom.
    for x,y,z in list(cells):
        if y==floor and (x,y-1,z) not in cells:
            cells[x,y-1,z]="stone"
    route=[(16,5,z) for z in range(1,30)]
    assert all((x,4,z) in cells and all((x,y,z) not in cells for y in (5,6,7))
               for _,_,z in route for x in range(15,18))
    assert all((x,y,z) not in cells for x,z in interior for y in range(5,9))
    design={"id":"independent-footprint-study","title":"Hand-authored slope footprint study",
            "brief":"Offline comparison only; not a genuine model output or approved Studio draft",
            "schema":"minecraftaibuilder-b143-building-dsl-v1","designOnly":True,
            "bounds":dict(zip(("width","height","depth"),bounds)),"elements":boxes(cells)}
    assert len(design["elements"])<=160
    return design,{"route_edges":len(route)-1,"route_width":3,"clear_headroom":3,
                   "interior_plan_cells":len(interior),"protected_interior_cells":len(interior)*4,
                   "zone_count":len(zones),"elements":len(design["elements"]),"hand_authored":True}

def tests():
    for zones in ([(2,2,5,8,8),(6,2,5,4,10)],
                  [(2,2,4,9,8),(5,2,6,4,9),(5,7,6,4,10)],
                  [(2,2,9,9,8)]):
        e,i=envelope(zones,(20,20,20),3,[],[])
        assert i and all((x,y,z) not in e for x,z in i for y in range(4,8))
        assert e
    try:
        envelope([(1,1,4,4,8),(10,10,4,4,8)],(20,20,20),3,[],[])
    except ValueError:
        pass
    else:
        raise AssertionError("disconnected footprint accepted")
    try:
        envelope([(1,1,6,6,8)],(20,20,20),3,[(3,3)],[])
    except ValueError:
        pass
    else:
        raise AssertionError("interior door accepted")

def render(cells,path):
    from PIL import Image, ImageDraw
    colors={"stone":(139,145,145),"concrete":(219,221,215),"wood":(166,108,66),
            "glass":(87,175,190),"metal":(100,106,116),"accent":(137,111,155),"glow":(248,221,125)}
    img=Image.new("RGB",(1000,650),(232,239,238))
    draw=ImageDraw.Draw(img)
    scale=7
    for index,flip in enumerate((False,True)):
        c={(31-x,y,31-z):m for (x,y,z),m in cells.items()} if flip else cells
        ox=250+index*500
        def project(p):
            x,y,z=p
            return (ox+scale*(x-z),85+scale*.46*(x+z)-scale*y)
        for (x,y,z),m in sorted(c.items(),key=lambda t: t[0][0]+t[0][2]+2*t[0][1]):
            rgb=colors.get(m,(160,160,160))
            faces=[((x+1,y,z),[(x+1,y,z),(x+1,y+1,z),(x+1,y+1,z+1),(x+1,y,z+1)],.72),
                   ((x,y,z+1),[(x,y,z+1),(x+1,y,z+1),(x+1,y+1,z+1),(x,y+1,z+1)],.85),
                   ((x,y+1,z),[(x,y+1,z),(x+1,y+1,z),(x+1,y+1,z+1),(x,y+1,z+1)],1)]
            for neighbor,vertices,k in faces:
                if neighbor not in c:
                    draw.polygon([project(p) for p in vertices],fill=tuple(int(a*k) for a in rgb))
        draw.text((index*500+16,15),["View A","View B"][index],fill=(25,45,45))
    # Topmost material plan; useful even if isometric painter ordering hides a face.
    for x,z in itertools.product(range(32),range(32)):
        ys=[y for y in range(20) if (x,y,z) in cells]
        if ys:
            m=cells[x,max(ys),z]
            draw.rectangle((370+x*8,350+z*8,377+x*8,357+z*8),fill=colors.get(m,(160,160,160)))
    draw.text((370,330),"Top view / hand-authored geometry study",fill=(25,45,45))
    img.save(path)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--audit-dir",type=Path,required=True)
    parser.add_argument("--output",type=Path,required=True)
    args=parser.parse_args()
    import sys
    sys.path.insert(0,str(args.audit_dir))
    from exterior_audit import audit,replay
    tests()
    design,details=sample()
    _,cells=replay(design)
    report=audit(design)
    assert report["ground_face_disconnected_cells"]==0
    args.output.mkdir(exist_ok=True)
    (args.output/"manual_footprint_design.json").write_text(json.dumps(design,indent=2),encoding="utf-8")
    (args.output/"prototype_result.json").write_text(json.dumps({"details":details,"audit":report},indent=2),encoding="utf-8")
    render(cells,args.output/"manual_footprint_views.png")
    print(json.dumps({"tests":"PASS","details":details,"occupied":len(cells),
                      "floating":report["ground_face_disconnected_cells"],
                      "full_site_layers":report["full_site_layers"]}))
if __name__=="__main__":
    main()
