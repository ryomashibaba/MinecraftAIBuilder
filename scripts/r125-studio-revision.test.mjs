import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {parseOwnedArgs,prepareR125StudioRevisionRequest,runR125ArchitecturePlanOwned,
 summarizeR125StudioRun} from './r125-local-architecture-plan-owned.mjs';

const input={model:'qwen3:14b',headSha:'a'.repeat(40)};
const prompt='建物の入口と動線を保ち、室内の採光を改善してください。';
const hash=value=>createHash('sha256').update(value).digest('hex');

test('revision preparation binds the exact authored base and sends no request',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-v44-revision-'));
 try{
  const planPath=path.join(root,'base.json');
  const original=fs.readFileSync(new URL('../evidence/r125-real-l-corner-20261101/MODEL_RESPONSE_ORIGINAL.txt',import.meta.url));
  fs.writeFileSync(planPath,original);
  const before=fs.readdirSync(root).sort();let wire;
  const request=await prepareR125StudioRevisionRequest({...input,prompt,revisionPlanPath:planPath},
    {onWireBody:body=>{wire=body;}});
  const payload=JSON.parse(JSON.parse(wire).messages[1].content);
  assert.equal(request.schema,'r125-studio-revision-request-v1');
  assert.equal(request.mode,'revision');assert.equal(request.modelPostCount,0);
  assert.equal(request.requestSha256,hash(wire));assert.equal(request.briefSha256,hash(prompt));
  assert.equal(request.basePlanSha256,hash(JSON.stringify(JSON.parse(original))));
  assert.equal(request.sourceDiagnosisSha256,null);
  assert.deepEqual(payload.previousArchitecturePlan,JSON.parse(original));
  assert.equal(payload.revisionRequest,prompt);
  assert.equal(fs.readFileSync(planPath).toString(),original.toString());
  assert.deepEqual(fs.readdirSync(root).sort(),before);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('revision CLI requires one base file and prepares without creating a run directory',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-v44-revision-cli-'));
 try{
  const planPath=path.join(root,'base.json'),outDir=path.join(root,'run');
  fs.copyFileSync(new URL('../evidence/r125-real-l-corner-20261101/MODEL_RESPONSE_ORIGINAL.txt',import.meta.url),planPath);
  const args=['--model',input.model,'--prompt',prompt,'--out',outDir,'--revise-plan',planPath];
  assert.equal(parseOwnedArgs(args,{revision:true}).revisionPlanPath,planPath);
  assert.throws(()=>parseOwnedArgs(args),/ARGUMENTS_INVALID/);
  assert.throws(()=>parseOwnedArgs(args.slice(0,6),{revision:true}),/ARGUMENTS_INVALID/);
  assert.throws(()=>parseOwnedArgs([...args,'--revise-plan',planPath],{revision:true}),/ARGUMENTS_INVALID/);
  const script=fileURLToPath(new URL('./r125-local-architecture-plan-owned.mjs',import.meta.url));
  const child=await import('node:child_process');
  const result=child.spawnSync(process.execPath,[script,'--prepare-studio-revision',...args],{
   encoding:'utf8',timeout:10000,env:{...process.env,MAB_HEAD:input.headSha}});
  assert.equal(result.status,0,result.stdout+result.stderr);
  const receipt=JSON.parse(result.stdout);
  assert.equal(receipt.schema,'r125-studio-revision-request-v1');
  assert.equal(receipt.mode,'revision');assert.equal(receipt.modelPostCount,0);
  assert.equal(fs.existsSync(outDir),false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('bounded owned revision posts once, preserves its base and reports a review-only result',
 {timeout:15000},async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-v44-bounded-revision-'));
 try{
  const planPath=path.join(root,'base.json'),outDir=path.join(root,'run');
  const original=fs.readFileSync(new URL('../evidence/r125-real-l-corner-20261101/MODEL_RESPONSE_ORIGINAL.txt',import.meta.url),'utf8');
  fs.writeFileSync(planPath,original);
  const request=await prepareR125StudioRevisionRequest({...input,prompt,revisionPlanPath:planPath});
  const runtime='d'.repeat(64),digest='bdbd181c33f2ed1b31c972991882db3cf4d192569092138a7d29e973cd9debe8';
  const start={ramFree:14000,commitHeadroom:33000,gpuFree:16003,gpuTotal:16384};
  let sequence=0,posts=0,loaded=false,observedResolve;
  const observed=new Promise(resolve=>{observedResolve=resolve;});
  const controller={headSha:request.headSha,port:11435,servicePid:5001,supervisorPid:5000,
   monitorPid:4999,monitorId:'a'.repeat(32),killOnCloseJob:true,configuredContextLength:16384,
   ollamaExecutableSha256:runtime,configuredParallelRequests:1,configuredMaxLoadedModels:1,
   configuredKeepAliveSeconds:0,cloudDisabled:true,configuredFlashAttention:false,
   configuredKvCacheType:'f16',configuredGpuOverheadBytes:0,configuredScheduleSpread:false,
   configuredMaxQueue:1,
   async checkResourceSafety(){const now=Date.now();return {independentMonitorActive:true,
    ownedServiceInKillOnCloseJob:true,ownedServicePort:11435,ownedServicePid:5001,
    supervisorPid:5000,monitorPid:4999,monitorId:'a'.repeat(32),
    monitorHeartbeatEpochMs:now,monitorSequence:++sequence,
    observedResourcesMiB:{ramFree:14000,commitHeadroom:33000,gpuFree:16003,gpuTotal:16384}};},
   async stop(){loaded=false;observedResolve();return {ownerStopConfirmed:true,monitorStopConfirmed:true};}};
  const evidence={schema:'r125-studio-bounded-private-evidence-v1',provenanceVerified:true,
   headSha:request.headSha,requestSha256:request.requestSha256,
   tokenObservation:{requestSha256:request.requestSha256,modelDigest:digest,
    runtimeSha256:runtime,inputUpperBound:8000},
   history:{runtimeSha256:runtime,modelDigest:digest,contextLength:16384,maxOutputTokens:4096,
    responseFormat:'json_schema',kvCacheType:'f16',flashAttention:false,parallel:1,
    maxLoadedModels:1,evidenceSha256:'b'.repeat(64),start,
    minimum:{ramFree:11000,commitHeadroom:22000,gpuFree:3650,gpuTotal:16384},
    placement:{sizeBytes:12949368339,sizeVramBytes:12949368339}}};
  const boundedStudio={async loadEvidence(value){assert.equal(value.request.mode,'revision');
    assert.equal(value.request.requestSha256,request.requestSha256);return evidence;},
   async verifyApproval(value){assert.equal(value.mode,'revision');
    assert.equal(value.basePlanSha256,request.basePlanSha256);
    assert.equal(value.sourceDiagnosisSha256,null);return true;}};
  const fetcher=async(url,init)=>{
   if(init.method==='POST'){
    assert.equal(createHash('sha256').update(init.body).digest('hex'),request.requestSha256);
    posts++;loaded=true;
    return {ok:true,status:200,async text(){let timer;try{await Promise.race([observed,
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('monitor not observed')),4000);})]);}
      finally{clearTimeout(timer);}loaded=false;return JSON.stringify({choices:[{message:{content:original},
       finish_reason:'stop'}],usage:{prompt_tokens:4000,completion_tokens:1000}});}};
   }
   if(url.endsWith('/api/tags'))return {ok:true,json:async()=>({models:[{name:input.model,
    digest,size:9276198565,details:{quantization_level:'Q4_K_M'}}]})};
   if(url==='http://127.0.0.1:11435/api/ps'&&loaded)return {ok:true,json:async()=>{
    observedResolve();return {models:[{name:input.model,digest,context_length:16384,
     size:9276198565,size_vram:9276198565}]};}};
   return {ok:true,json:async()=>({models:[]})};
  };
  const result=await runR125ArchitecturePlanOwned({model:input.model,prompt,outDir,
   revisionPlanPath:planPath},{controller,studioRequest:request,
    projectLease:{assertHeld:async()=>true},boundedStudio,fetcher});
  const receipt=summarizeR125StudioRun(request,result,outDir,true);
  assert.equal(posts,1,JSON.stringify({result,receipt}));
  assert.equal(receipt.status,'SOURCE_READY_REVIEW_ONLY',JSON.stringify({result,receipt}));
  assert.equal(receipt.mode,'revision');assert.equal(receipt.basePlanSha256,request.basePlanSha256);
  assert.equal(receipt.sourceDiagnosisSha256,null);assert.deepEqual(receipt.BuildPlan.operations,[]);
  assert.equal(fs.readFileSync(planPath,'utf8'),original);
  assert.equal(fs.readFileSync(path.join(outDir,'REVISION_BASE_PLAN.json'),'utf8'),original);
  const saved=JSON.parse(fs.readFileSync(path.join(outDir,'RUN_REPORT.json'),'utf8'));
  assert.equal(saved.revisionBasePlanSha256,request.basePlanSha256);
  assert.equal(result.worldWrites,0);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
