import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {inspectGenericApprovalReadiness} from './r125-local-architecture-plan-owned.mjs';

const names=['.strata-desktop-active.lock','.strata-pilot-active.lock','.strata-tps-ollama-active.lock'];
function fixture(t,{create=true}={}){
 const local=fs.mkdtempSync(path.join(os.tmpdir(),'mab-approval-readiness-'));
 t.after(()=>fs.rmSync(local,{recursive:true,force:true}));
 const runs=path.join(local,'StrataP','runs');
 if(create)fs.mkdirSync(runs,{recursive:true});
 return {local,runs};
}
test('a clear snapshot is informational, not inference authorization',t=>{
 const {local,runs}=fixture(t);
 const state=inspectGenericApprovalReadiness(local);
 assert.deepEqual(state,{status:'CLEAR_SNAPSHOT',modelPostCount:0});
 assert.deepEqual(fs.readdirSync(runs),[]);
});
test('all shared markers block independent of content, including a directory marker',t=>{
 for(const [i,name] of names.entries()){
  const {local,runs}=fixture(t);
  const marker=path.join(runs,name);
  if(i===0)fs.mkdirSync(marker);else fs.writeFileSync(marker,'private unknown payload');
  assert.deepEqual(inspectGenericApprovalReadiness(local),{
   status:'HOLD',reason:'GENERIC_APPROVAL_SHARED_LOCK_PRESENT',modelPostCount:0,automaticRetries:0});
  if(i===0) assert.ok(fs.statSync(marker).isDirectory());
  else assert.equal(fs.readFileSync(marker,'utf8'),'private unknown payload');
 }
});
test('missing, redirected and ambiguous lock roots are never classified clear',t=>{
 const {local,runs}=fixture(t,{create:false});
 assert.equal(inspectGenericApprovalReadiness('relative').reason,'GENERIC_APPROVAL_SHARED_LOCK_STATE_UNVERIFIED');
 assert.equal(inspectGenericApprovalReadiness(local).reason,'GENERIC_APPROVAL_SHARED_LOCK_STATE_UNVERIFIED');
 const target=path.join(local,'elsewhere');
 fs.mkdirSync(target); fs.mkdirSync(path.dirname(runs));
 fs.symlinkSync(target,runs,process.platform==='win32'?'junction':'dir');
 assert.equal(inspectGenericApprovalReadiness(local).reason,'GENERIC_APPROVAL_SHARED_LOCK_STATE_UNVERIFIED');
});
test('the real approval preparation CLI reports HOLD before private binding or owner work',t=>{
 const {local,runs}=fixture(t);
 fs.writeFileSync(path.join(runs,names[1]),'do not disclose this');
 const script=fileURLToPath(new URL('./r125-local-architecture-plan-owned.mjs',import.meta.url));
 const env={...process.env,LOCALAPPDATA:local,MAB_V7_PRIVATE_HOST_MODULE:'not-a-private-path'};
 const approval=spawnSync(process.execPath,[script,'--prepare-generic-review-for-approval'],{env,encoding:'utf8',timeout:10000});
 assert.equal(approval.status,2,approval.stderr);
 assert.deepEqual(JSON.parse(approval.stdout),{status:'HOLD',reason:'GENERIC_APPROVAL_SHARED_LOCK_PRESENT',modelPostCount:0,automaticRetries:0});
 assert.equal(approval.stderr,'');
 const offline=spawnSync(process.execPath,[script,'--prepare-generic-review'],{env,encoding:'utf8',timeout:10000});
 assert.notEqual(offline.status,0);
 assert.doesNotMatch(offline.stdout,/GENERIC_APPROVAL_SHARED_LOCK_PRESENT/);
});
