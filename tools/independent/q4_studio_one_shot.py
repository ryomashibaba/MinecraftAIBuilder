"""Isolated, one-shot Studio Qwen4 launcher using the existing owned runner.
Freeze and check do not launch models. Execute requires exact SHA and existing
user-approval gate; do not manufacture that approval or call execute implicitly.
"""
from pathlib import Path
import argparse, json, os, re, sys, subprocess
from bind_q4_runtime import need, sha, canonical, read, validate_preparation, bind, preflight

def write_new(p,data):
    with p.open("xb") as f:f.write(data)

def materialize(a):
    doc=validate_preparation(a.preparation,a.preparation_sha,a.root,a.engine)
    bound,wire,runner=bind(doc,a.runner,a.root)
    body=json.loads(wire)
    # Keep the candidate schema ordering, constrain the actual declared bounds.
    caps=body["response_format"]["json_schema"]["schema"]["properties"]["design"]["properties"]["bounds"]["properties"]
    for k,n in doc["bounds"].items():caps[k]["maximum"]=n
    wire=runner.wirebytes(body)
    spec={
        "format":"mab-studio-q4-one-shot-v1","status":"AWAITING_INDIVIDUAL_APPROVAL",
        "jobDirectory":str(a.job.resolve()),"preparationSha256":a.preparation_sha,
        "bounds":doc["bounds"],"fixedB143Sha256":bound["fixedB143Sha256"],
        "candidateFiles":bound["candidateFiles"],"runtimeReference":bound["runtimeReference"],
        "launcherSha256":sha(read(Path(__file__))),
        "bindingSha256":sha(read(Path(__file__).with_name("bind_q4_runtime.py"))),
        "converterSha256":sha(read(a.converter)),
        "wireSha256":sha(wire),"wireLength":len(wire),
        "maxAttempts":1,"automaticRetry":False,"worldWritesAllowed":False,
        "body":body,
    }
    return spec,wire,runner

def verify_frozen(a,approved_sha):
    need(re.fullmatch("[0-9a-f]{64}",approved_sha),"REQUEST_SHA_FORMAT")
    saved=read(a.job/"request.json")
    need(sha(saved)==approved_sha,"REQUEST_SHA_MISMATCH")
    spec,wire,runner=materialize(a)
    need(saved==canonical(spec),"REQUEST_CHANGED")
    need(read(a.job/"wire.json")==wire,"WIRE_CHANGED")
    return spec,wire,runner

def gate(a,approved_sha,approval):
    # Same gate as reference launcher. This is not proof of a chat message
    # by itself: the caller must actually have the user's current exact approval.
    need(bool(re.fullmatch(r"Sentinel_[a-f0-9]{30,}",approval or "")),"MISSING_CURRENT_USER_APPROVAL")
    spec,wire,runner=verify_frozen(a,approved_sha)
    need(not (a.job/("approved-once-"+approved_sha+".claim")).exists(),"REQUEST_ALREADY_CLAIMED")
    need(not (a.job/"qwen4-original-response.json").exists(),"RESPONSE_ALREADY_EXISTS")
    ready=preflight(runner)
    need(ready["quiet"] and ready["resourceEligible"],"LIVE_PREFLIGHT_HOLD: "+str(ready))
    return spec,wire,runner

def main():
    p=argparse.ArgumentParser(description=__doc__)
    for n in ("preparation","root","engine","runner","converter","job"):p.add_argument("--"+n,type=Path,required=True)
    p.add_argument("--preparation-sha",required=True)
    mode=p.add_mutually_exclusive_group(required=True)
    mode.add_argument("--freeze",action="store_true")
    mode.add_argument("--check")
    mode.add_argument("--execute-approved")
    mode.add_argument("--review")
    p.add_argument("--response-sha")
    a=p.parse_args()
    if a.freeze:
        spec,wire,runner=materialize(a)
        a.job.mkdir(exist_ok=False)
        data=canonical(spec)
        write_new(a.job/"request.json",data)
        write_new(a.job/"wire.json",wire)
        print(json.dumps({"requestSha256":sha(data),"wireSha256":sha(wire),"preflight":preflight(runner),"executionAuthorized":False,"modelPosts":0}),flush=True)
    elif a.check:
        spec,wire,runner=verify_frozen(a,a.check)
        print(json.dumps({"requestSha256":a.check,"preflight":preflight(runner),"executionAuthorized":False,"modelPosts":0}),flush=True)
    elif a.review:
        spec,wire,runner=verify_frozen(a,a.review)
        claim=a.job/("approved-once-"+a.review+".claim")
        need(claim.is_file() and claim.read_text(encoding="ascii")==a.review,"NO_RUN_CLAIM")
        response=a.job/"qwen4-original-response.json"
        need(a.response_sha and sha(read(response,4194303))==a.response_sha,"RESPONSE_SHA_MISMATCH")
        brief=json.loads(spec["body"]["messages"][1]["content"])["creative_request"]
        brief_path=a.job/"review-brief.txt"
        write_new(brief_path,brief.encode("utf-8"))
        cap=",".join(str(spec["bounds"][k]) for k in ("width","height","depth"))
        subprocess.run(["node",str(a.converter),str(a.root/"massing-wings-2224/review-facade.mjs"),
                        str(a.engine),str(response),a.response_sha,str(brief_path),
                        str(a.job/"reviewed"),cap],check=True,timeout=60)
    else:
        spec,wire,runner=gate(a,a.execute_approved,os.environ.get("MAB_EXACT_USER_APPROVAL_MESSAGE"))
        r=spec["runtimeReference"]
        # Reuse the original ownership, resource and GPU residency checks,
        # shard hashing, claim, one POST and cleanup without replacing them.
        runner.H=a.job.resolve()
        runner.execute({"body":spec["body"],"wireBodySha256":spec["wireSha256"],
                        "weights":r["weightsRecordedNotRehashed"]},a.execute_approved)
        # Response review is deliberately a separate offline step.
if __name__=="__main__":main()
