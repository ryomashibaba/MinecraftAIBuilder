"""Read-only exterior diagnostics for box-only B143 draft designs.
This is not a B143 validator, aesthetic score, or repair tool.
"""
import argparse
import collections
import json
from pathlib import Path

LIMIT = 500_000
NEIGHBORS = ((1,0,0),(-1,0,0),(0,1,0),(0,-1,0),(0,0,1),(0,0,-1))

def xyz(values):
    if not isinstance(values, list) or len(values) != 3 or any(type(v) is not int for v in values):
        raise ValueError("expected three integer coordinates")
    return tuple(values)

def replay(design):
    b = design["bounds"]
    bounds = (b["width"], b["height"], b["depth"])
    if any(type(v) is not int or v <= 0 for v in bounds) or bounds[0]*bounds[1]*bounds[2] > LIMIT:
        raise ValueError("unsupported bounds")
    cells = {}
    for e in design["elements"]:
        if e["shape"] != "box" or e["mode"] not in ("add","cut"):
            raise ValueError("unsupported shape/mode: " + str(e.get("id")))
        o, s = xyz(e["origin"]), xyz(e["size"])
        if any(a < 0 or n <= 0 or a+n > hi for a,n,hi in zip(o,s,bounds)):
            raise ValueError("box outside bounds: " + str(e.get("id")))
        if e["mode"] == "add" and not isinstance(e.get("material"), str):
            raise ValueError("missing material")
        for x in range(o[0],o[0]+s[0]):
            for y in range(o[1],o[1]+s[1]):
                for z in range(o[2],o[2]+s[2]):
                    if e["mode"] == "add":
                        cells[x,y,z] = e["material"]
                    else:
                        cells.pop((x,y,z),None)
    return bounds, cells

def audit(design):
    (w,h,d), cells = replay(design)
    layers = [set() for _ in range(h)]
    for x,y,z in cells:
        layers[y].add((x,z))
    grounded = {p for p in cells if p[1] == 0}
    todo = collections.deque(grounded)
    while todo:
        x,y,z = todo.popleft()
        for dx,dy,dz in NEIGHBORS:
            q = (x+dx,y+dy,z+dz)
            if q in cells and q not in grounded:
                grounded.add(q)
                todo.append(q)
    top = {}
    for x,y,z in cells:
        top[x,z] = max(y,top.get((x,z),-1))
    # Show plan variation, not a target or pass/fail threshold.
    def plan(s):
        if not s:
            return None
        xs,zs = zip(*s)
        area=(max(xs)-min(xs)+1)*(max(zs)-min(zs)+1)
        return {"cells":len(s),"bbox_area":area,"bbox_fill":round(len(s)/area,4)}
    # Source-level evidence, not semantic inference about all shapes.
    long_thin = []
    full_span = []
    for e in design["elements"]:
        if e["mode"] != "add":
            continue
        x,y,z = e["size"]
        if y >= 2 and min(x,z)==1 and max(x,z)>=8:
            long_thin.append({"id":e["id"],"size":e["size"],"material":e["material"]})
        if x==w or z==d:
            full_span.append({"id":e["id"],"size":e["size"],"material":e["material"]})
    return {"bounds":[w,h,d],"occupied_cells":len(cells),
            "ground_face_disconnected_cells":len(cells)-len(grounded),
            "ground_face_disconnected_materials":dict(collections.Counter(cells[p] for p in cells.keys()-grounded)),
            "layers":[{"y":y,**plan(s)} for y,s in enumerate(layers) if s],
            "top_surface_height_histogram":dict(sorted(collections.Counter(top.values()).items())),
            "full_site_layers":[y for y,s in enumerate(layers) if len(s)==w*d],
            "long_thin_source_boxes":long_thin,"full_span_source_boxes":full_span,
            "material_counts":dict(collections.Counter(cells.values()))}

def self_test():
    def box(i,o,s,mode="add"):
        return {"id":i,"origin":o,"size":s,"mode":mode,"shape":"box","material":"stone"}
    design={"bounds":{"width":4,"height":4,"depth":4},"elements":[
        box("ground",[0,0,0],[2,1,2]),box("pillar",[0,1,0],[1,2,1]),
        box("cut",[0,1,0],[1,1,1],"cut"),box("diagonal",[1,2,1],[1,1,1])]}
    result=audit(design)
    assert result["occupied_cells"]==6
    assert result["ground_face_disconnected_cells"]==2
    design["elements"].append(box("reconnect",[0,1,0],[1,1,1]))
    assert audit(design)["ground_face_disconnected_cells"]==1
    design["elements"].append({**box("bad",[0,0,0],[1,1,1]),"shape":"sphere"})
    try:
        audit(design)
    except ValueError:
        pass
    else:
        raise AssertionError("unsupported shape silently accepted")

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("drafts",nargs="*",type=Path)
    parser.add_argument("--self-test",action="store_true")
    args=parser.parse_args()
    if args.self_test:
        self_test()
        print("SELF_TEST_PASS")
    for p in args.drafts:
        data=json.loads(p.read_text(encoding="utf-8-sig"))
        report=audit(data.get("design",data))
        print(json.dumps({"file":p.name,"report":report},ensure_ascii=True))

if __name__=="__main__":
    main()
