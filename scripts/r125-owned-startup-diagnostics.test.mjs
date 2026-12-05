import test from 'node:test';
import assert from 'node:assert/strict';
import {OwnedStartupFailure, ownedStartupSettlement, parseOwnedOllamaStartupLine, matchesOwnedJobStopReceipt}
 from './r125-local-architecture-plan-owned.mjs';

const hold={status:'HOLD_OWNED_PROCESS_UNPROVEN',modelCalls:0,networkCalls:0,worldWrites:0};
const generic=/^Error: OWNED_OLLAMA_START_UNVERIFIED$/;
test('controller preserves only the allowed zero-call startup reason',()=>{
 for(const code of ['OWNED_OLLAMA_PORT_11435_NOT_FREE','OWNED_OLLAMA_EXITED_BEFORE_LISTEN',
  'OWNED_OLLAMA_PORT_PID_MISMATCH','OWNED_OLLAMA_LISTENER_NOT_READY','OWNED_OLLAMA_OS_ACCESS_DENIED',
  'OWNED_OLLAMA_OS_DLL_MISSING']){
  assert.throws(()=>parseOwnedOllamaStartupLine(JSON.stringify({...hold,startupReason:code,
   raw:'MUST_NOT_ESCAPE'})),new RegExp('^Error: '+code+'$'));
 }
});
test('untrusted, malformed, oversized and nonzero-call frames fail closed with no raw details',()=>{
 for(const line of ['{MUST_NOT_ESCAPE','null','[]','x'.repeat(5000),undefined,
  JSON.stringify({...hold,startupReason:'C:\\PRIVATE\\MUST_NOT_ESCAPE'}),
  JSON.stringify({...hold,networkCalls:1,startupReason:'OWNED_OLLAMA_PORT_11435_NOT_FREE'}),
  JSON.stringify({status:'OWNED_OLLAMA_STOPPED',pid:4711,jobClosed:true}),
  JSON.stringify({status:'OWNED_OLLAMA_STARTED',port:11435,pid:4711,killOnCloseJob:false})]){
  assert.throws(()=>parseOwnedOllamaStartupLine(line),generic);
 }
});
test('valid first startup fields are still returned for mandatory monitor/settings checks',()=>{
 const data={status:'OWNED_OLLAMA_STARTED',port:11435,pid:4711,killOnCloseJob:true,monitorPid:281};
 assert.deepEqual(parseOwnedOllamaStartupLine(JSON.stringify(data)),data);
 const cannotAssumeCleanup=new OwnedStartupFailure('OWNED_OLLAMA_EXITED_BEFORE_LISTEN',
  {ownerLaunchAttempted:true,monitorStopConfirmed:true});
 assert.deepEqual(ownedStartupSettlement(cannotAssumeCleanup),{});
});

const stopBinding={nonce:'b'.repeat(32),supervisorPid:282,monitorPid:281};
const startupStop={status:'OWNED_OLLAMA_STOPPED',port:11435,jobClosed:true,
 pid:4711,...stopBinding};

test('startup failure can settle before STARTED only with exact pipe job-close and exited monitor/supervisor',()=>{
 assert.equal(matchesOwnedJobStopReceipt(startupStop,stopBinding),true);
 const state={ownerLaunchAttempted:true,ownerJobStopConfirmed:true,
  ownerExitConfirmed:true,monitorStopConfirmed:true};
 assert.deepEqual(ownedStartupSettlement(new OwnedStartupFailure('OWNED_OLLAMA_LISTENER_NOT_READY',state)),
  {unloadedConfirmed:true,ownedServiceStopConfirmed:true,monitorStopConfirmed:true});
 for(const key of ['ownerJobStopConfirmed','ownerExitConfirmed','monitorStopConfirmed'])
  assert.deepEqual(ownedStartupSettlement(new OwnedStartupFailure('START_FAILED',{...state,[key]:false})),{});
});

test('wrong nonce, process, port, or unconfirmed close cannot release a startup lease',()=>{
 for(const frame of [
  {...startupStop,nonce:'c'.repeat(32)},{...startupStop,supervisorPid:283},
  {...startupStop,monitorPid:0},{...startupStop,pid:'4711'},{...startupStop,port:11434},
  {...startupStop,jobClosed:false},{...startupStop,status:'OWNED_OLLAMA_STARTED'}]){
  assert.equal(matchesOwnedJobStopReceipt(frame,stopBinding),false);
 }
 assert.equal(matchesOwnedJobStopReceipt(startupStop,{...stopBinding,servicePid:4712}),false);
 assert.equal(matchesOwnedJobStopReceipt(startupStop,{...stopBinding,servicePid:4711}),true);
});
