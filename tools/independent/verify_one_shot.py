import argparse,json,pathlib,sys,tempfile,shutil
from q4_studio_one_shot import gate,verify_frozen,sha,read
p=argparse.ArgumentParser()
for n in ("preparation","root","engine","runner","converter","job"):p.add_argument("--"+n,type=pathlib.Path,required=True)
p.add_argument("--preparation-sha",required=True)
a=p.parse_args()
h=sha(read(a.job/"request.json"))
def reject(fn,expected):
    try:fn()
    except ValueError as e:assert expected in str(e),str(e)
    else:raise AssertionError("unexpected acceptance")
reject(lambda:gate(a,h,None),"MISSING_CURRENT_USER_APPROVAL")
reject(lambda:verify_frozen(a,"0"*64),"REQUEST_SHA_MISMATCH")
spec,wire,_=verify_frozen(a,h)
body=json.loads(wire)
assert spec["status"]=="AWAITING_INDIVIDUAL_APPROVAL"
assert spec["maxAttempts"]==1 and spec["automaticRetry"] is False
caps=body["response_format"]["json_schema"]["schema"]["properties"]["design"]["properties"]["bounds"]["properties"]
assert {k:caps[k]["maximum"] for k in spec["bounds"]}==spec["bounds"]
assert not list(a.job.glob("*.claim")) and not (a.job/"qwen4-original-response.json").exists()
# A separately copied request may not be replayed in a different job directory.
original=a.job
with tempfile.TemporaryDirectory() as tmp:
    a.job=pathlib.Path(tmp)/"copy"
    shutil.copytree(original,a.job)
    reject(lambda:verify_frozen(a,h),"REQUEST_CHANGED")
a.job=original
assert read(a.job/"wire.json")==wire
print(json.dumps({"request_sha_verified":True,"missing_approval_rejected":True,"wrong_sha_rejected":True,"copied_request_rejected":True,"schema_caps_match":True,"claims_created":0,"model_posts":0,"world_writes":0}))
