"""Read-only Qwen4 runtime/Studio request binding. Deliberately no execution command."""
from pathlib import Path
import argparse, hashlib, importlib.util, json, sys, re
from datetime import datetime, timezone

PIN="477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d"
def need(ok,msg):
    if not ok: raise ValueError(msg)
def sha(b):return hashlib.sha256(b).hexdigest()
def canonical(o):return json.dumps(o,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode("utf-8")
def read(p,cap=1000000):
    with Path(p).open("rb") as f:b=f.read(cap+1)
    need(len(b)<=cap,"FILE_LIMIT")
    return b
def load_json(p):return json.loads(read(p))
def ref_runner(p):
    p=Path(p).resolve(strict=True)
    spec=importlib.util.spec_from_file_location("mab_reference_runner",p)
    mod=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod
def validate_preparation(prep,expected,root,engine):
    raw=read(prep)
    need(re.fullmatch("[a-f0-9]{64}",expected) and sha(raw)==expected,"PREPARATION_SHA")
    doc=json.loads(raw)
    need(doc["format"]=="mab-q4-building-preparation-v1" and doc["status"]=="PREPARATION_ONLY_NOT_EXECUTABLE" and doc["executionAuthorized"] is False,"PREPARATION_STATUS")
    need(doc["maxAttempts"]==1 and doc["automaticRetry"] is False and doc["worldWritesAllowed"] is False,"PREPARATION_POLICY")
    need(doc["fixedB143Sha256"]==PIN and sha(read(engine))==PIN,"B143_SHA")
    root=Path(root).resolve(strict=True)
    pins=doc["candidateFiles"]
    expected_files={
        "massing-wings-2224/"+n for n in ("facade-form-first.schema.json","facade-form-first.gbnf","review-facade.mjs","compact-facade-review.mjs","compact-facade-decode.mjs","wall-insert.mjs")
    }|{"graph-aperture-2214/"+n for n in ("connection-graph.mjs","portal-landing.mjs","semantic-exit.mjs","reserved-route.mjs","protected-rooms.mjs","layout.mjs","explicit-spaces.mjs","closed-steps.mjs","section-sweeps.mjs","dimensioned-profile.mjs","centered-site-profile.mjs")}
    need(set(pins)==expected_files,"CANDIDATE_FILE_SET")
    for name,expected_pin in pins.items():
        p=root/name
        need(p.resolve(strict=True).is_relative_to(root) and sha(read(p))==expected_pin,"CANDIDATE_CHANGED:"+name)
    body=doc["body"]
    need(sha(canonical(body))==doc["wireBodySha256"],"BODY_CANONICAL_SHA")
    need(set(body)=={"model","messages","n","stream","temperature","max_tokens","reasoning_effort","reasoning_budget_tokens","response_format"},"BODY_FIELDS")
    need(body["model"]=="unsloth/Qwen4-35B-A3B-GGUF" and body["n"]==1 and body["stream"] is False and body["reasoning_effort"]=="low" and body["max_tokens"]==6144 and body["reasoning_budget_tokens"]==1024 and body["temperature"]==0.35,"BODY_SETTINGS")
    messages=body["messages"]
    need(len(messages)==2 and [x["role"] for x in messages]==["system","user"],"MESSAGE_SEQUENCE")
    user=json.loads(messages[1]["content"])
    need(user["mode"]=="creation" and user["previousDesign"] is None and user["attempt"]==1 and user["maxAttempts"]==1,"USER_POLICY")
    bounds=doc["bounds"]
    need(set(bounds)=={"width","height","depth"} and user["effectiveBoundsLimit"]==bounds,"BOUNDS_MISMATCH")
    need(all(type(bounds[k]) is int and 8<=bounds[k]<=v for k,v in (("width",32),("height",20),("depth",32))),"BOUNDS_LIMIT")
    schema=load_json(root/"massing-wings-2224/facade-form-first.schema.json")
    need(body["response_format"]=={"type":"json_schema","json_schema":{"name":"mab_b143_design","strict":True,"schema":schema}},"SCHEMA_MISMATCH")
    return doc
def bind(doc,runner_path,root):
    runner_path=Path(runner_path).resolve(strict=True)
    before=sha(read(runner_path))
    runner=ref_runner(runner_path)
    runtime=runner.prepare() # existing reference's read-only runtime identity verification; not execute()
    need(sha(read(runner_path))==before==runtime["runnerScriptSha256"],"RUNNER_CHANGED")
    need(list(runtime["startFloorsMiB"])==[15360,20480,15000] and list(runtime["duringFloorsMiB"])==[128,8192,1024],"RESOURCE_FLOORS_CHANGED")
    need(doc["proposedRuntime"]["startFloorsMiB"]==list(runtime["startFloorsMiB"]) and doc["proposedRuntime"]["duringFloorsMiB"]==list(runtime["duringFloorsMiB"]),"RESOURCE_POLICY_MISMATCH")
    need(all(x in runtime["serverFlags"] for x in ("16384","2048","q8_0","draft-mtp","CUDA0")),"RUNTIME_SETTINGS_CHANGED")
    need(runtime["body"]["model"]==doc["body"]["model"],"MODEL_ALIAS_MISMATCH")
    body={k:doc["body"][k] for k in runtime["body"]}
    body["response_format"]={"type":"json_schema","json_schema":{"name":"mab_b143_design","strict":True,"schema":load_json(Path(root)/"massing-wings-2224/facade-form-first.schema.json")}}
    wire=runner.wirebytes(body)
    need(json.loads(wire)==doc["body"],"WIRE_CHANGED")
    manifest={"format":"mab-q4-runtime-bound-candidate-v1","status":"BOUND_NOT_EXECUTABLE","executionAuthorized":False,"preparationSha256":sha(canonical(doc)),"wireSha256":sha(wire),"wireLength":len(wire),"fixedB143Sha256":PIN,"bounds":doc["bounds"],"candidateFiles":doc["candidateFiles"],"runtimeReference":{"runnerScriptSha256":before,"jobImplementationSha256":runtime["jobImplementationSha256"],"serverFlags":runtime["serverFlags"],"startFloorsMiB":list(runtime["startFloorsMiB"]),"duringFloorsMiB":list(runtime["duringFloorsMiB"]),"runner":runtime["runner"],"weightsRecordedNotRehashed":runtime["weights"]},"remainingBeforeExecution":["integrate and review actual one-shot runner entry point","verify grammar and bound enforcement","rehash model weights in approved runtime","obtain exact executable request approval"],"maxAttempts":1,"automaticRetry":False,"worldWritesAllowed":False}
    return manifest,wire,runner
def preflight(runner):
    try:
        owner=runner.owner_api()
        runner.check_quiet(owner)
        m=runner.meters()
        return {"quiet":True,"resourcesMiB":m,"resourceEligible":runner.enough(m,runner.START)}
    except Exception as e:
        return {"quiet":False,"resourceEligible":False,"hold":str(e)}
def main():
    p=argparse.ArgumentParser(description=__doc__)
    for n in ("preparation","root","engine","runner","output"):p.add_argument("--"+n,type=Path,required=True)
    p.add_argument("--expected-sha",required=True)
    a=p.parse_args()
    doc=validate_preparation(a.preparation,a.expected_sha,a.root,a.engine)
    manifest,wire,runner=bind(doc,a.runner,a.root)
    need(sha(read(a.preparation))==a.expected_sha,"PREPARATION_CHANGED")
    validate_preparation(a.preparation,a.expected_sha,a.root,a.engine)
    a.output.mkdir(exist_ok=False)
    data=canonical(manifest)
    for n,b in (("bound-candidate.json",data),("wire.json",wire)):
        with (a.output/n).open("xb") as f:f.write(b)
    result={"candidateSha256":sha(data),"wireSha256":sha(wire),"wireBytes":len(wire),"runtimeFiles":len(manifest["runtimeReference"]["runner"]),"candidateFiles":len(doc["candidateFiles"]),"preflight":preflight(runner),"executionAuthorized":False,"modelPosts":0,"worldWrites":0}
    with (a.output/"preflight.json").open("xb") as f:f.write(canonical(result))
    print(json.dumps(result,ensure_ascii=True),flush=True)
if __name__=="__main__":main()
