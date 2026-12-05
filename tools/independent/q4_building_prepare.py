"""Qwen4 building request preparation only. No runner, HTTP, approval or model start."""
from pathlib import Path
import hashlib
import json
import re
import uuid

PIN="477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d"
FILES={
    "massing-wings-2224":("facade-form-first.schema.json","facade-form-first.gbnf","review-facade.mjs","compact-facade-review.mjs","compact-facade-decode.mjs","wall-insert.mjs"),
    "graph-aperture-2214":("connection-graph.mjs","portal-landing.mjs","semantic-exit.mjs","reserved-route.mjs","protected-rooms.mjs","layout.mjs","explicit-spaces.mjs","closed-steps.mjs","section-sweeps.mjs","dimensioned-profile.mjs","centered-site-profile.mjs"),
}
SYSTEM="""Design one editable Minecraft building from the user's request. Do not use a fixed housing template. Choose the overall silhouette, spatial sequence, materials, light and relationship to site first. Use rooms and profiles to realize the chosen form, not merely decorate a box. Respect understated designs when requested. Output one JSON object matching the supplied schema; no SOURCE metadata. Y is up. Stay within the user's XYZ cap.
Rooms are [originXYZ,sizeXYZ,floorMaterial,wallMaterial,ceilingMaterial]; they create empty shells. Use 1–4 rooms. Adjacent linked rooms share a wall plane and floor height. Network from/to designate exterior anchors; spaces have an id and either at=[x,floorY,z] or room=zero-based index. Each link names from,to,portal. Portal is [positionPercent,width] when the face is unique or [signedFace,positionPercent,width]; face belongs to first room in link or destination room for an exterior-to-room link. Percent is within the feasible shared wall span. Give one unambiguous principal exterior-to-exterior route through rooms. The inclusive envelope must contain supported floors and three head-clear blocks. No duplicate door table or route steps.
Form has 1–4 principal profiles. profile or joined-profile: [kind,'+',material,axis,anchor,stations]; horizontal axis x or z, anchor XYZ or ['room-top',roomIndex,offsetXYZ]. Stations are [forward,sideways,rise,width,thickness]; forward strictly increases; positive width/thickness, rise from anchor Y. joined-profile connects neighboring slices. site-profile uses the schema's centered land sections. Use ordered supporting ops; tuple starts shape, '+' or '-', then material only for '+', then schema geometry arguments. No raw staircases. Do not overlap room interiors with structural masses. Avoid duplicate forms. Keep combined authored ops and trim <=32.
Facade inserts are [roomIndex,signedFace,positionPercent,width,sillOffset,height,optionalMaterial]; without material the opening is empty, otherwise the inset fills it. Sill is measured from room floor, keep all insert cells within the wall and away from doors and other inserts. Do not duplicate the same window as a raw operation. Details are [roomIndex,interiorOffsetXYZ,sizeXYZ,material] and must not block routes. Use empty lists when not needed. Consider the finished silhouette from multiple sides. State only significant assumptions and keep explanation short."""
def digest(b):return hashlib.sha256(b).hexdigest()
def canonical(o):return json.dumps(o,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode("utf-8")
def prepare(root,engine,prompt,xyz):
    root=Path(root);engine=Path(engine)
    if not isinstance(prompt,str) or not 1<=len(prompt.strip())<=500 or re.search(r"[\x00-\x1f<>]",prompt):
        raise ValueError("Brief: 1–500 characters, single line, no control characters or angle brackets")
    if len(xyz)!=3 or any(type(n) is not int or not 8<=n<=cap for n,cap in zip(xyz,(32,20,32))):
        raise ValueError("This building candidate supports only X8–32, Y8–20, Z8–32")
    if digest(engine.read_bytes())!=PIN:raise ValueError("Fixed B143 SHA mismatch")
    pins={}
    contents={}
    for d,names in FILES.items():
        for name in names:
            rel=d+"/"+name
            data=(root/rel).read_bytes()
            if not data or len(data)>1000000:raise ValueError("Candidate file size: "+rel)
            pins[rel]=digest(data);contents[rel]=data
    schema=json.loads(contents["massing-wings-2224/facade-form-first.schema.json"])
    expected={"network","assumptions","design","facade","trim","explanation","details"}
    if set(schema["properties"])!=expected:raise ValueError("Unexpected facade schema")
    caps=schema["properties"]["design"]["properties"]["bounds"]["properties"]
    if any(caps[k]["maximum"]!=v for k,v in zip(("width","height","depth"),(32,20,32))):
        raise ValueError("Schema cap changed")
    bounds=dict(zip(("width","height","depth"),xyz))
    body={"model":"unsloth/Qwen4-35B-A3B-GGUF","messages":[{"role":"system","content":SYSTEM},{"role":"user","content":canonical({"creative_request":prompt.strip(),"effectiveBoundsLimit":bounds,"mode":"creation","previousDesign":None,"attempt":1,"maxAttempts":1}).decode()}],"n":1,"stream":False,"temperature":0.35,"max_tokens":6144,"reasoning_effort":"low","reasoning_budget_tokens":1024,"response_format":{"type":"json_schema","json_schema":{"name":"mab_b143_design","strict":True,"schema":schema}}}
    payload={"format":"mab-q4-building-preparation-v1","status":"PREPARATION_ONLY_NOT_EXECUTABLE","executionAuthorized":False,"maxAttempts":1,"automaticRetry":False,"worldWritesAllowed":False,"bounds":bounds,"fixedB143Sha256":PIN,"candidateFiles":pins,"wireBodySha256":digest(canonical(body)),"body":body,"proposedRuntime":{"context":16384,"ubatch":2048,"kv":"q8_0","mtpDraft":4,"parallel":1,"startFloorsMiB":[15360,20480,15000],"duringFloorsMiB":[128,8192,1024]},"requiredBeforeExecution":["validate actual runner and model identities","freeze exact wire bytes and grammar","enforce requested bounds on compiled SOURCE","check exclusive lock and live resources","obtain individual approval of executable request SHA"]}
    return payload
def save(payload,folder):
    folder=Path(folder);folder.mkdir(parents=True,exist_ok=True)
    data=canonical(payload)
    path=folder/("q4-preparation-"+uuid.uuid4().hex+".json")
    with path.open("xb") as f:f.write(data)
    return path,digest(data)
