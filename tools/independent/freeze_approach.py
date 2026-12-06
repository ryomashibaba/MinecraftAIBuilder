from pathlib import Path
from argparse import Namespace
import json,hashlib,difflib
root=Path(__file__).parent
from app.q4_building_prepare import prepare,save
from app.q4_runtime.q4_studio_one_shot import freeze_request,verify_frozen,approval_text
prior=root.parent/'chat_dynamic_port_20261206'
old=json.loads((prior/'library-approval-target.json').read_bytes())
oldjob=Path(old['paths']['job'])
assert hashlib.sha256((oldjob/'qwen4-original-response.json').read_bytes()).hexdigest()=='088288f01eb76bd4e0e2dcb533d843e53592ab9729bc4ae091537de9b883f99f'
assert list(oldjob.glob('*.claim'))
p=root/'candidate/ordered-prompt.json'
j=json.loads(p.read_bytes())
j['system']+='\nOn a wall carrying a route portal, reserve the exact route width and both corner cells. A centered portal can split the remaining free space into two small spans; use other wall faces for wide glazing rather than trying to fit it beside a doorway on a short wall. Keep roof longitudinal length and cross width consistent with actual room dimensions and intended overhang.'
p.write_text(json.dumps(j,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
engine=Path(old['paths']['engine'])
payload=prepare(root,engine,old['prompt'],(32,20,32),'housing')
prep,h=save(payload,root/'preparations')
a=Namespace(preparation=prep,preparation_sha=h,root=root,engine=engine,runner=root/'graph-massing-2203/qwen4-owned-desktop-replay-once.py',converter=root/'app/q4_runtime/bounded_facade_to_source.mjs',job=root/'library-genuine-candidate')
r=freeze_request(a)
spec,wire,_=verify_frozen(a,r['requestSha256'])
before=json.loads((oldjob/'wire.json').read_bytes());after=json.loads(wire)
assert before['messages'][1]==after['messages'][1]
assert {k:v for k,v in before.items() if k not in ('messages','response_format')}=={k:v for k,v in after.items() if k not in ('messages','response_format')}
assert not list(a.job.glob('*.claim'))
record={'request':r,'paths':{k:str(v) for k,v in vars(a).items()},'approvalText':approval_text(r['requestSha256']),'prompt':old['prompt'],'status':'AWAITING_INDIVIDUAL_APPROVAL','priorRunConsumed':True}
(root/'library-approval-target.json').write_text(json.dumps(record,ensure_ascii=False,indent=2),encoding='utf-8')
with (root/'portal-approach.patch').open('x',encoding='utf-8',newline='\n') as f:
 for n in ('candidate/semantic-exit.mjs','candidate/connection-graph.mjs','candidate/wall-preference.mjs','candidate/ordered-network.mjs','candidate/review.mjs','candidate/ordered.schema.json','candidate/ordered-prompt.json','app/q4_building_prepare.py','app/q4_runtime/bounded_facade_to_source.mjs'):
  op=prior/n;np=root/n
  f.writelines(difflib.unified_diff(op.read_text(encoding='utf-8-sig').splitlines(True) if op.exists() else [],np.read_text(encoding='utf-8-sig').splitlines(True),fromfile='a/'+n if op.exists() else '/dev/null',tofile='b/'+n))
print(json.dumps(record,ensure_ascii=True),flush=True)
