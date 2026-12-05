"""Read-only checks of runtime-bound candidate; never invokes a model."""
import argparse, hashlib, json, pathlib, shutil, tempfile
from bind_q4_runtime import validate_preparation, sha, canonical
p=argparse.ArgumentParser()
for n in ("preparation","candidate-root","engine","bound"):p.add_argument("--"+n,type=pathlib.Path,required=True)
a=p.parse_args()
prep=a.preparation.read_bytes(); h=sha(prep)
doc=validate_preparation(a.preparation,h,a.candidate_root,a.engine)
def rejected(fn,code):
    try:fn()
    except ValueError as e:assert code in str(e),str(e)
    else:raise AssertionError("accepted "+code)
rejected(lambda:validate_preparation(a.preparation,"0"*64,a.candidate_root,a.engine),"PREPARATION_SHA")
with tempfile.TemporaryDirectory() as t:
    temp=pathlib.Path(t)
    for name in doc["candidateFiles"]:
        target=temp/name;target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(a.candidate_root/name,target)
    target=temp/"massing-wings-2224/review-facade.mjs"
    with target.open("ab") as f:f.write(b"\n// changed")
    rejected(lambda:validate_preparation(a.preparation,h,temp,a.engine),"CANDIDATE_CHANGED")
wire=(a.bound/"wire.json").read_bytes()
m=json.loads((a.bound/"bound-candidate.json").read_bytes())
receipt=json.loads((a.bound/"preflight.json").read_bytes())
assert m["status"]=="BOUND_NOT_EXECUTABLE" and m["executionAuthorized"] is False
assert m["preparationSha256"]==h and m["wireSha256"]==sha(wire) and m["wireLength"]==len(wire)
assert receipt["candidateSha256"]==sha((a.bound/"bound-candidate.json").read_bytes())
body=json.loads(wire)
assert body==doc["body"]
schema=json.loads((a.candidate_root/"massing-wings-2224/facade-form-first.schema.json").read_bytes())
wire_schema=body["response_format"]["json_schema"]["schema"]
assert json.dumps(wire_schema,ensure_ascii=False)==json.dumps(schema,ensure_ascii=False)
assert m["maxAttempts"]==1 and m["automaticRetry"] is False and m["worldWritesAllowed"] is False
print(json.dumps({"wrong_preparation_sha_rejected":True,"changed_candidate_rejected":True,"wire_sha_verified":True,"schema_order_preserved":True,"execution_disabled":True,"model_posts":0,"world_writes":0}))
