import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createB198GLocalModelAdapter} from '../source/ai/b198g-local-model-adapter.mjs';
import {compileDesign,verifyCompiled} from '../source/ai/b143-building-dsl.mjs';

const design={schema:'minecraftaibuilder-b143-building-dsl-v1',id:'orbital-ring',title:'Orbital ring',brief:'A freestanding orbital ring',bounds:{width:32,height:16,depth:32},elements:[{id:'ring',shape:'torus',mode:'add',material:'metal',center:[15,7,15],axis:'y',majorRadius:8,tubeRadius:2}],designOnly:true};
const prompt='自立した未来的な環状構造物を設計してください';
const request={mode:'creation',prompt};
function setup(opts={}){
 const calls=[];
 const fetcher=async(url,init)=>{
  calls.push({url,body:JSON.parse(init.body)});
  return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({design,explanation:'A ring in space.',assumptions:[]})}}]})};
 };
 return {calls,generate:createB198GLocalModelAdapter({model:'test-local',fetcher,...opts})};
}
test('generic authoring sends category-neutral instructions and explicit per-axis caps; actual B143 compiles the fixture',async()=>{
 const {calls,generate}=setup({designMode:'generic'});
 const result=await generate({...request,boundsLimit:{width:40,height:20,depth:50}});
 assert.equal(calls.length,1);
 const messages=calls[0].body.messages;
 const input=JSON.parse(messages[1].content);
 assert.equal(input.creative_request,prompt);
 assert.deepEqual(input.effectiveBoundsLimit,{width:40,height:20,depth:50});
 assert.match(messages[0].content,/natural terrain, spacecraft, machines, creatures, sculptures, and composite worlds/);
 assert.match(messages[0].content,/EXACT keys design, explanation, assumptions/);
 assert.match(messages[0].content,/Prioritize design elements over prose/);
 assert.match(messages[0].content,/origin, size, center, radii, start, end, repeat.offset/);
 assert.match(messages[0].content,/exactly three integers in \[x,y,z\] order, never objects/);
 assert.match(messages[0].content,/every box dimension must be strictly greater than 2\*shell/);
 assert.match(messages[0].content,/cylinder shell makes an open-ended tube/);
 assert.match(messages[0].content,/Staircase is a solid wedge down to origin Y/);
 assert.match(messages[0].content,/Torus axis is normal to the ring plane/);
 assert.match(messages[0].content,/each offset -128\.\.128/);
 assert.match(messages[0].content,/Explain limitations in the language of the request/);
 assert.match(input.output,/Complete JSON object: design .* explanation .* assumptions/);
 assert.doesNotMatch(input.output,/source only$/);
 assert.doesNotMatch(messages[0].content,/Original designs must be architectural/);
 assert.deepEqual(result.design,design);
 const scene=compileDesign(result.design);
 assert.ok(scene.stats.voxels>0);
 assert.ok(verifyCompiled(result.design,scene));
 assert.equal(scene.worldContacts,0);
});
test('generic rejects model bounds exceeding user cap without retries',async()=>{
 const {calls,generate}=setup({designMode:'generic'});
 await assert.rejects(generate({...request,boundsLimit:{width:31,height:16,depth:32}}),/B143_BOUNDS_LIMIT_EXCEEDED/);
 assert.equal(calls.length,1);
});
test('generic caps large requests to current compiler maxima',async()=>{
 const {calls,generate}=setup({designMode:'generic'});
 await generate({...request,boundsLimit:{width:200,height:100,depth:500}});
 assert.deepEqual(JSON.parse(calls[0].body.messages[1].content).effectiveBoundsLimit,{width:128,height:96,depth:128});
});
test('invalid bounds stop before transport',async()=>{
 const {calls,generate}=setup({designMode:'generic'});
 for(const boundsLimit of [{width:7,height:16,depth:32},{width:32,height:16},{width:32,height:16,depth:32,other:8},{width:32,height:16,depth:32.5},null])
  await assert.rejects(generate({...request,boundsLimit}),/INVALID_B143_BOUNDS_LIMIT/);
 assert.equal(calls.length,0);
});
test('legacy architecture remains default and unchanged',async()=>{
 const {calls,generate}=setup();
 await generate(request);
 assert.match(calls[0].body.messages[0].content,/Original designs must be architectural/);
 assert.equal(JSON.parse(calls[0].body.messages[1].content).architectural_request,prompt);
 assert.equal(JSON.parse(calls[0].body.messages[1].content).output,'entire original or safely revised B143 source only');
 assert.equal(Object.hasOwn(JSON.parse(calls[0].body.messages[1].content),'effectiveBoundsLimit'),false);
});
test('generic cannot be combined with legacy planned architecture source mode',()=>{
 assert.throws(()=>setup({designMode:'generic',plannedSourceMode:true}),/INVALID_DESIGN_MODE/);
});


test('generic review produces a compiled scene with one injected transport request',async()=>{
 const {generateGenericReview}=await import('../source/ai/v46-generic-review.mjs');
 let calls=0;
 const fetcher=async()=>{calls++;return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({design,explanation:'Ring geometry.',assumptions:[]})}}]})};};
 const result=await generateGenericReview({model:'test-local',prompt,boundsLimit:{width:40,height:20,depth:50},fetcher});
 assert.equal(calls,1);
 assert.ok(verifyCompiled(result.design,result.scene));
 assert.equal(result.scene.worldContacts,0);
});
test('generic review requires a transport and rejects pre-cancelled requests without dispatch',async()=>{
 const {generateGenericReview}=await import('../source/ai/v46-generic-review.mjs');
 await assert.rejects(generateGenericReview({model:'test-local',prompt}),/TRANSPORT_REQUIRED/);
 const controller=new AbortController();
 controller.abort();
 let calls=0;
 await assert.rejects(generateGenericReview({model:'test-local',prompt,signal:controller.signal,fetcher:async()=>{calls++;}}),/CANCELLED/);
 assert.equal(calls,0);
});
test('generic review discards a cancelled response',async()=>{
 const {generateGenericReview}=await import('../source/ai/v46-generic-review.mjs');
 const controller=new AbortController();
 await assert.rejects(generateGenericReview({model:'test-local',prompt,signal:controller.signal,fetcher:async(url,init)=>{
  controller.abort();
  assert.ok(init.signal.aborted);
  return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({design,explanation:'Ring geometry.',assumptions:[]})}}]})};
 }}),/CANCELLED/);
});
test('generic review rejects changed revision identity',async()=>{
 const {generateGenericReview}=await import('../source/ai/v46-generic-review.mjs');
 await assert.rejects(generateGenericReview({model:'test-local',prompt,previousDesign:{...design,id:'other-ring'},fetcher:async()=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({design,explanation:'Ring geometry.',assumptions:[]})}}]})})}),/REVISION_ID_CHANGED/);
});


test('unscoped revisions validate and snapshot their original before transport',async()=>{
 const {generateGenericReview,prepareGenericReviewRequest}=await import('../source/ai/v46-generic-review.mjs');
 let calls=0,captures=0;
 const invalid={...design,bounds:[8,8,8]};
 const opts={model:'test-local',prompt};
 await assert.rejects(generateGenericReview({...opts,previousDesign:invalid,fetcher:async()=>{calls++;}}),/B143_BOUNDS_FIELDS/);
 await assert.rejects(prepareGenericReviewRequest({...opts,previousDesign:invalid},{onWireBody:()=>{captures++;}}),/B143_BOUNDS_FIELDS/);
 assert.equal(calls,0);
 assert.equal(captures,0);
 const previous=structuredClone(design);
 const prepared=await prepareGenericReviewRequest({...opts,previousDesign:previous});
 const reviewed=await generateGenericReview({...opts,previousDesign:previous,fetcher:async(_url,init)=>{
  calls++;
  assert.equal(createHash('sha256').update(init.body).digest('hex'),prepared.requestSha256);
  previous.id='concurrent-caller-edit';
  return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({
   design,explanation:'Ring geometry.',assumptions:[]})}}]})};
 }});
 assert.equal(calls,1);
 assert.equal(reviewed.design.id,design.id);
 assert.ok(verifyCompiled(reviewed.design,reviewed.scene));
});

test('offline preparation captures the exact later generic dispatch bytes without network',async()=>{
 const {generateGenericReview,prepareGenericReviewRequest}=await import('../source/ai/v46-generic-review.mjs');
 let captured,actual,calls=0;
 const options={model:'test-local',prompt,endpoint:'http://127.0.0.1:11435/v1/chat/completions',boundsLimit:{width:40,height:20,depth:50},maxOutputTokens:4096};
 const prepared=await prepareGenericReviewRequest({...options,fetcher:async()=>{throw Error('must not use caller transport');}},{onWireBody:body=>{captured=body;}});
 assert.equal(prepared.modelPostCount,0);
 assert.equal(prepared.requestSha256,createHash('sha256').update(captured).digest('hex'));
 await generateGenericReview({...options,fetcher:async(url,init)=>{
  calls++;actual=init.body;assert.equal(url,prepared.endpoint);
  return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({design,explanation:'Ring geometry.',assumptions:[]})}}]})};
 }});
 assert.equal(calls,1);
 assert.equal(actual,captured);
 const changed=await prepareGenericReviewRequest({...options,boundsLimit:{width:41,height:20,depth:50}});
 assert.notEqual(changed.requestSha256,prepared.requestSha256);
});
test('offline preparation propagates invalid input and cancellation without invoking callback',async()=>{
 const {prepareGenericReviewRequest}=await import('../source/ai/v46-generic-review.mjs');
 let called=false;
 const capture={onWireBody:()=>{called=true;}};
 await assert.rejects(prepareGenericReviewRequest({model:'test-local',prompt,boundsLimit:{width:1,height:20,depth:50}},capture),/INVALID_B143_BOUNDS_LIMIT/);
 const controller=new AbortController();controller.abort();
 await assert.rejects(prepareGenericReviewRequest({model:'test-local',prompt,signal:controller.signal},capture),/CANCELLED/);
 assert.equal(called,false);
});

test('existing owned transport requires exact request approval and live project lease',async()=>{
 const {prepareGenericReviewRequest,runGenericReviewUnderOwner}=
  await import('../source/ai/v46-generic-review.mjs');
 const options={model:'test-local',endpoint:'http://127.0.0.1:11435/v1/chat/completions',
  prompt,boundsLimit:{width:40,height:20,depth:50},timeoutMs:5000,maxOutputTokens:2048};
 const request=await prepareGenericReviewRequest(options);
 let posts=0,approvals=0,held=true;
 const projectLease={async assertHeld(){return held;}};
 const fetcher=async()=>{posts++;return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({design,explanation:'A ring in space.',assumptions:[]})}}]})};};
 const verifyExactRequestApproval=async value=>{approvals++;assert.equal(value.requestSha256,request.requestSha256);assert.equal(value.purpose,'GENERIC_B143_REVIEW');return true;};
 const result=await runGenericReviewUnderOwner(options,{request,projectLease,verifyExactRequestApproval,fetcher});
 assert.equal(posts,1);assert.equal(approvals,1);assert.equal(result.reviewOnly,true);assert.ok(result.scene.stats.voxels>0);
 held=false;
 await assert.rejects(runGenericReviewUnderOwner(options,{request,projectLease,verifyExactRequestApproval,fetcher}),/LEASE_LOST/);
 assert.equal(posts,1);
 held=true;
 await assert.rejects(runGenericReviewUnderOwner({...options,prompt:prompt+' changed'},
  {request,projectLease,verifyExactRequestApproval,fetcher}),/EXACT_REQUEST_MISMATCH/);
 assert.equal(posts,1);
 await assert.rejects(runGenericReviewUnderOwner(options,{request,projectLease,
  verifyExactRequestApproval:async()=>false,fetcher}),/APPROVAL_REQUIRED/);
 assert.equal(posts,1);
});


test('owned generic preparation binds exact model, head, prompt, endpoint and dimensions',async()=>{
 const {prepareOwnedGenericReviewRequest}=await import('../scripts/r125-local-architecture-plan-owned.mjs');
 const {createHash}=await import('node:crypto');
 const headSha='a'.repeat(40);
 let wire;
 const request=await prepareOwnedGenericReviewRequest({model:'qwen3:14b',prompt,headSha,boundsLimit:{width:40,height:20,depth:50}},{onWireBody:value=>{wire=value;}});
 assert.equal(request.headSha,headSha);
 assert.equal(request.modelPostCount,0);
 assert.equal(request.endpoint,'http://127.0.0.1:11435/v1/chat/completions');
 assert.equal(request.requestSha256,createHash('sha256').update(wire).digest('hex'));
 assert.equal(request.briefSha256,createHash('sha256').update(prompt).digest('hex'));
 assert.equal(JSON.parse(wire).response_format.type,'json_object');
 assert.equal(JSON.parse(wire).max_tokens,4096);
 assert.equal(JSON.parse(wire).reasoning_effort,'none');
});
test('owned generic runner stops before transport for mismatched request or lease',async()=>{
 const {prepareOwnedGenericReviewRequest,runR125ArchitecturePlanOwned}=await import('../scripts/r125-local-architecture-plan-owned.mjs');
 const headSha='a'.repeat(40);
 const args={model:'qwen3:14b',prompt,outDir:'not-used',boundsLimit:{width:40,height:20,depth:50}};
 const request=await prepareOwnedGenericReviewRequest({...args,headSha});
 let stops=0,calls=0;
 const controller={headSha,servicePid:123,checkResourceSafety:async()=>{throw Error('must not reach resource probe');},stop:async()=>{stops++;return {ownerStopConfirmed:true,monitorStopConfirmed:true};}};
 for(const [studioRequest,held] of [[{...request,requestSha256:'b'.repeat(64)},true],[request,false]]){
  const result=await runR125ArchitecturePlanOwned(args,{controller,studioRequest,projectLease:{assertHeld:async()=>held},fetcher:async()=>{calls++;throw Error('unexpected network');}});
  assert.equal(result.status,'HOLD');
  assert.equal(result.modelPostCount,0);
  assert.equal(result.ownedServiceStopConfirmed,true);
 }
 assert.equal(calls,0);
 assert.equal(stops,2);
});

for(const scenario of ['success','usage-unverified','array-bounds','missing-finish','content-filter','length','scoped-pass','scoped-outside','scoped-bounds','socket-before-headers','socket-during-body','stream-japanese','invalid-utf8','ambiguous-provider'])
test('owned generic lifecycle (injected only): '+scenario, {timeout:15000}, async()=>{
 const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path');
 const {prepareOwnedGenericReviewRequest,runR125ArchitecturePlanOwned,summarizeR125StudioRun,verifyOwnedGenericReviewArtifact,reviewStudioRunForHandoff}=
  await import('../scripts/r125-local-architecture-plan-owned.mjs');
 const prompt='Create a freestanding stone sculpture with a square base.';
 const headSha='a'.repeat(40),model='qwen3:14b',digest='bdbd181c33f2ed1b31c972991882db3cf4d192569092138a7d29e973cd9debe8';
 const design={schema:'minecraftaibuilder-b143-building-dsl-v1',id:'square-sculpture',title:'Square sculpture',brief:'A square stone sculpture.',bounds:{width:8,height:8,depth:8},elements:[{id:'base',shape:'box',mode:'add',material:'stone',origin:[0,0,0],size:[8,1,8]}],designOnly:true};
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-v46-owned-generic-')),outDir=path.join(root,'run');
 const scoped=scenario.startsWith('scoped-');
 const socketFault=scenario.startsWith('socket-');
 const box={min:scenario==='scoped-pass'?[0,0,0]:[1,1,1],max:[2,2,2]};
 const editOptions=scoped?{previousDesign:design,editBox:box}:{};
 const request=await prepareOwnedGenericReviewRequest({model,prompt,headSha,boundsLimit:{width:32,height:20,depth:32},outDir,...editOptions});
 let seq=0,posts=0,approvals=0,stops=0,loaded=false,observedResolve;
 const observed=new Promise(resolve=>{observedResolve=resolve;});
 const controller={headSha,port:11435,servicePid:5001,supervisorPid:5000,monitorPid:4999,monitorId:'a'.repeat(32),killOnCloseJob:true,configuredContextLength:16384,ollamaExecutableSha256:'d'.repeat(64),configuredParallelRequests:1,configuredMaxLoadedModels:1,configuredKeepAliveSeconds:0,cloudDisabled:true,configuredFlashAttention:false,configuredKvCacheType:'f16',configuredGpuOverheadBytes:0,configuredScheduleSpread:false,configuredMaxQueue:1,
  async checkResourceSafety(){const now=Date.now();return {independentMonitorActive:true,ownedServiceInKillOnCloseJob:true,ownedServicePort:11435,ownedServicePid:5001,supervisorPid:5000,monitorPid:4999,monitorId:'a'.repeat(32),monitorHeartbeatEpochMs:now,monitorSequence:++seq,observedResourcesMiB:{ramFree:13000,commitHeadroom:23000,gpuFree:16000,gpuTotal:16384}};},
  async stop(){stops++;return {ownerStopConfirmed:true,monitorStopConfirmed:true};}};
 const history={runtimeSha256:controller.ollamaExecutableSha256,modelDigest:digest,contextLength:16384,maxOutputTokens:4096,responseFormat:'json_schema',responseFormatScope:'JSON_SCHEMA_TO_JSON_OBJECT_UNCALIBRATED',kvCacheType:'f16',flashAttention:false,parallel:1,maxLoadedModels:1,evidenceSha256:'c'.repeat(64),start:{ramFree:14000,commitHeadroom:33000,gpuFree:16003,gpuTotal:16384},minimum:{ramFree:11000,commitHeadroom:22000,gpuFree:3650,gpuTotal:16384},placement:{sizeBytes:12949368339,sizeVramBytes:12949368339}};
 const tokenObservation={requestSha256:request.requestSha256,modelDigest:digest,runtimeSha256:controller.ollamaExecutableSha256,inputUpperBound:6000};
 const boundedStudio={async loadEvidence({request:boundRequest,wireBody,modelDigest,runtimeSha256,contextLength,maxOutputTokens,responseFormat}){assert.equal(boundRequest.requestSha256,request.requestSha256);assert.equal(createHash('sha256').update(wireBody).digest('hex'),request.requestSha256);assert.equal(modelDigest,digest);assert.equal(runtimeSha256,controller.ollamaExecutableSha256);assert.equal(contextLength,16384);assert.equal(maxOutputTokens,4096);assert.equal(responseFormat,'json_object');return {schema:'r125-studio-bounded-private-evidence-v1',provenanceVerified:true,headSha,requestSha256:request.requestSha256,history,tokenObservation,responseFormatScope:'JSON_SCHEMA_TO_JSON_OBJECT_UNCALIBRATED'};},async verifyApproval(value){approvals++;assert.equal(value.purpose,'GENERIC_B143_REVIEW');assert.equal(value.mode,scoped?'revision':'creation');assert.equal(value.responseFormat,'json_object');assert.equal(value.responseFormatScope,'JSON_SCHEMA_TO_JSON_OBJECT_UNCALIBRATED');assert.equal(value.requestSha256,request.requestSha256);assert.equal(value.inputTokens,tokenObservation.inputUpperBound);assert.equal(value.headSha,headSha);assert.equal(value.outDir,outDir);assert.equal(value.model,model);assert.equal(value.modelDigest,digest);assert.equal(value.endpoint,request.endpoint);assert.equal(value.briefSha256,request.briefSha256);assert.equal(value.ollamaExecutableSha256,controller.ollamaExecutableSha256);assert.equal(value.contextLength,16384);assert.equal(value.maxOutputTokens,4096);assert.equal(value.maxPosts,1);assert.equal(value.automaticRetries,0);assert.deepEqual(value.effectiveBoundsLimit,request.effectiveBoundsLimit);assert.equal(createHash('sha256').update(value.wireBody).digest('hex'),request.requestSha256);assert.equal(value.resourceBudgetMiB.gpuFree,15425);assert.equal(value.inferenceMemoryPeakCalibrated,false);return true;}};
 const fetcher=async(url,init)=>{
  if(init.method==='POST'){
   assert.equal(url,request.endpoint);assert.equal(createHash('sha256').update(init.body).digest('hex'),request.requestSha256);assert.equal(JSON.parse(init.body).response_format.type,'json_object');
   assert.equal(JSON.parse(init.body).reasoning_effort,request.mode==='creation'?'none':undefined);posts++;
   if(socketFault){
    const disconnected=Object.assign(Error('synthetic disconnected transport'),{code:'ECONNRESET'});
    if(scenario==='socket-before-headers')throw disconnected;
    return {ok:true,status:200,async text(){throw disconnected;}};
   }
   loaded=true;
   if(['stream-japanese','invalid-utf8','ambiguous-provider'].includes(scenario)){
    const body=JSON.stringify({choices:[{message:{content:JSON.stringify({design,explanation:'日本語の石造形です。',assumptions:[]})},
     finish_reason:'stop'}],usage:{prompt_tokens:4000,completion_tokens:1000}});
    const text=scenario==='ambiguous-provider'?body.slice(0,-1)+',"metadata":{},"metadata":{}}':body;
    const bytes=Buffer.from(text);
    const i=bytes.indexOf(Buffer.from('日'));
    if(scenario==='invalid-utf8')bytes[i+1]=0xff;
    return {ok:true,status:200,body:new ReadableStream({async start(stream){
     let timer;try{await Promise.race([observed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('TEST_MONITOR_NOT_OBSERVED')),4000);})]);}finally{clearTimeout(timer);}
     loaded=false;
     stream.enqueue(bytes.subarray(0,i+1));
     stream.enqueue(bytes.subarray(i+1));
     stream.close();
    }})};
   }
   const scopedFill={id:'accent',shape:'box',mode:'add',material:'glass',origin:scenario==='scoped-outside'?[3,1,1]:[1,1,1],size:[1,1,1]};
   const input=JSON.parse(JSON.parse(init.body).messages[1].content);
   if(scoped)assert.deepEqual(input.editBox,box); else assert.equal(Object.hasOwn(input,'editBox'),false);
   const offeredDesign=scenario==='array-bounds'?{...design,bounds:[8,8,8]}:
    scenario==='scoped-bounds'?{...design,bounds:{width:9,height:8,depth:8}}:
    scoped?{...design,elements:[...design.elements,scopedFill]}:design;
   const finishReason={length:'length','content-filter':'content_filter'}[scenario]??
    (scenario==='missing-finish'?undefined:'stop');
   return {ok:true,status:200,async text(){let timer;try{await Promise.race([observed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('TEST_MONITOR_NOT_OBSERVED')),4000);})]);}finally{clearTimeout(timer);}loaded=false;return JSON.stringify({choices:[{message:{content:JSON.stringify({design:offeredDesign,explanation:'A stone sculpture.',assumptions:[]})},finish_reason:finishReason}],...(scenario==='usage-unverified'?{}:{usage:{prompt_tokens:4000,completion_tokens:1000}})});}};
  }
  assert.equal(init.method,'GET');
  if(url.endsWith('/api/tags'))return {ok:true,json:async()=>({models:[{name:model,digest,size:9276198565,details:{quantization_level:'Q4_K_M'}}]})};
  if(url==='http://127.0.0.1:11435/api/ps'&&loaded)return {ok:true,json:async()=>{observedResolve();return {models:[{name:model,digest,context_length:16384,size:9276198565,size_vram:9276198565}]};}};
  return {ok:true,json:async()=>({models:[]})};
 };
 try{
  const result=await runR125ArchitecturePlanOwned({model,prompt,outDir,boundsLimit:request.effectiveBoundsLimit,...editOptions},{controller,studioRequest:request,projectLease:{assertHeld:async()=>true},boundedStudio,fetcher});
  if(socketFault||scenario==='invalid-utf8'){
   const receipt=summarizeR125StudioRun(request,result,outDir,false);
   assert.equal(posts,1);assert.equal(approvals,1);assert.equal(stops,1);
   assert.equal(receipt.status,'HOLD');
   assert.equal(receipt.reason,'MODEL_UNLOAD_UNCONFIRMED');
   assert.equal(receipt.transportFailureCode,scenario==='invalid-utf8'?'INVALID_UTF8':'ECONNRESET');
   assert.equal(receipt.transportFailurePhase,scenario==='socket-before-headers'?'HEADERS':'BODY');
   assert.equal(receipt.unloadConfirmed,false);
   assert.equal(receipt.ownedServiceStopConfirmed,true);
   assert.equal(receipt.monitorStopConfirmed,true);
   assert.equal(receipt.projectLockReleased,false);
   assert.equal(receipt.sourceVerified,false);
   assert.equal(fs.existsSync(path.join(outDir,'B143_SOURCE_REVIEW_ONLY.json')),false);
   return;
  }
  assert.equal(result.modelPostCount,1);assert.equal(result.unloadConfirmed,true);assert.equal(result.ownedServiceStopConfirmed,true);assert.equal(result.monitorStopConfirmed,true);assert.equal(result.loadedModelObserved,true);assert.equal(result.resourceSafetyCertified,false);assert.equal(result.inferenceMemoryPeakCalibrated,false);
  if(scenario==='ambiguous-provider'){
   const receipt=summarizeR125StudioRun(request,result,outDir,true);
   assert.equal(receipt.status,'HOLD');
   assert.equal(receipt.sourceFailureCode,'GENERIC_PROVIDER_RESPONSE_JSON_INVALID');
   assert.equal(fs.existsSync(path.join(outDir,'BOUNDED_PROVIDER_RESPONSE_ORIGINAL.json')),true);
   assert.equal(fs.existsSync(path.join(outDir,'B143_SOURCE_REVIEW_ONLY.json')),false);
   assert.equal(posts,1);assert.equal(approvals,1);assert.equal(stops,1);
   return;
  }
  if(!['success','usage-unverified','scoped-pass','stream-japanese'].includes(scenario)){
   const receipt=summarizeR125StudioRun(request,result,outDir,true);
   const reason={'array-bounds':'B143_BOUNDS_FIELDS',length:'B198G_LOCAL_TRUNCATED_MODEL_RESPONSE','scoped-outside':'V46_GENERIC_REVISION_OUTSIDE_EDIT_BOX','scoped-bounds':'V46_GENERIC_REVISION_BOUNDS_CHANGED'}[scenario]??
    'B198G_LOCAL_GENERIC_RESPONSE_NOT_COMPLETE';
   assert.equal(receipt.status,'HOLD');
   assert.equal(receipt.reason,'ARCHITECTURE_PLAN_RUN_FAILED');
   assert.equal(receipt.sourceFailureCode,reason);
   assert.equal(receipt.runPath,null);assert.equal(receipt.sourceSha256,null);
   assert.equal(receipt.sourceVerified,false);assert.equal(receipt.worldWrites,0);
   assert.equal(receipt.automaticRetries,0);assert.equal(posts,1);assert.equal(approvals,1);assert.equal(stops,1);
   const captured=JSON.parse(fs.readFileSync(path.join(outDir,'BOUNDED_PROVIDER_RESPONSE_ORIGINAL.json'),'utf8'));
   const preserved=fs.readFileSync(path.join(outDir,'MODEL_RESPONSE_ORIGINAL.txt'),'utf8');
   assert.equal(captured.choices[0].message.content,preserved);
   assert.equal(fs.existsSync(path.join(outDir,'B143_SOURCE_REVIEW_ONLY.json')),false);
   assert.equal(fs.existsSync(path.join(outDir,'RUN_REPORT.json')),false);
   assert.equal(JSON.stringify(receipt).includes('stone sculpture'),false);
   return;
  }
  assert.equal(result.sourceVerified,true,JSON.stringify(result));
  assert.equal(posts,1);assert.equal(approvals,1);assert.equal(stops,1);assert.ok(seq>=3);
  const saved=JSON.parse(fs.readFileSync(path.join(outDir,'RUN_REPORT.json'),'utf8'));
  assert.equal(saved.status,'SOURCE_READY_REVIEW_ONLY');assert.equal(saved.worldWrites,0);assert.equal(saved.voxels,scoped?65:64);
  assert.equal(JSON.parse(fs.readFileSync(path.join(outDir,'B143_SOURCE_REVIEW_ONLY.json'),'utf8')).id,design.id);
  assert.equal(JSON.parse(fs.readFileSync(path.join(outDir,'MODEL_RESPONSE_ORIGINAL.txt'),'utf8')).design.id,design.id);
  const handoff=reviewStudioRunForHandoff(request,result,outDir);
  assert.equal(handoff.sourceVerified,true);
  assert.equal(handoff.boundedReplayEvidence.schema,'mab-bounded-offline-replay-evidence-v1');
  if(scenario==='usage-unverified'){
   assert.equal(result.actualTokenUsageVerified,false);
   assert.equal(result.boundedUsageStatus,'USAGE_UNVERIFIED');
  }
  const receipt={...summarizeR125StudioRun(request,handoff,outDir,true),resourceMode:handoff.resourceMode};
  const {publishBoundedStudioReceipt,emitStudioRunHandoff}=await import('../scripts/r125-local-architecture-plan-owned.mjs');
  const receiptPath=path.join(outDir,'BOUNDED_OWNED_RESULT.json'),captureLines=[];
  assert.deepEqual(emitStudioRunHandoff(outDir,receipt,true,line=>captureLines.push(line)),receipt);
  const readyBytes=fs.readFileSync(receiptPath,'utf8');
  assert.equal(captureLines.length,2);
  const [capture,last]=captureLines;
  assert.deepEqual(JSON.parse(last),JSON.parse(readyBytes)); // Studio's parallel comparison
  assert.deepEqual(JSON.parse(last),receipt);
  const captured=JSON.parse(capture);
  assert.deepEqual(captured,{
   schema:'mab-bounded-offline-replay-pin-v1',
   receiptSha256:createHash('sha256').update(readyBytes).digest('hex'),
   requestSha256:request.requestSha256
  });
  assert.doesNotMatch(capture,/path|source|design|model|prompt|response/i);
  const {spawnSync}=await import('node:child_process');
  const {fileURLToPath:toPath}=await import('node:url');
  const replayScript=toPath(new URL('../scripts/v46-generic-replay.mjs',import.meta.url));
  const pin=captured.receiptSha256;
  const replay=(runFolder=outDir,receiptPin=pin,wirePin=captured.requestSha256)=>
   spawnSync(process.execPath,[replayScript,'--settled-run',runFolder,
    '--receipt-sha256',receiptPin,'--request-sha256',wirePin],{encoding:'utf8',timeout:5000});
  const replayResult=replay();
  assert.equal(replayResult.status,0,replayResult.stdout+replayResult.stderr);
  assert.doesNotMatch(replayResult.stdout,/freestanding|square sculpture|bounded-provider|mab-v46-owned-generic/i);
  const replayRecord=JSON.parse(replayResult.stdout);
  assert.equal(replayRecord.verification,'PINNED_SETTLED_RUN');
  assert.equal(replayRecord.requestSha256,request.requestSha256);
  assert.equal(replayRecord.sourceSha256,saved.sourceSha256);
  assert.equal(replayRecord.geometrySha256,saved.geometrySha256);
  assert.equal(replayRecord.voxels,saved.voxels);
  assert.equal(replayRecord.modelPostCount,0);
  assert.equal(replayRecord.worldWrites,0);
  if(scoped)assert.deepEqual(replayRecord.revisionDelta,receipt.revisionDelta);
  const wrongReceipt=replay(outDir,'0'.repeat(64));
  assert.equal(wrongReceipt.status,2);
  assert.equal(JSON.parse(wrongReceipt.stdout).reason,'REPLAY_SETTLED_RECEIPT_SHA256_MISMATCH');
  const wrongRequest=replay(outDir,pin,'f'.repeat(64));
  assert.equal(wrongRequest.status,2);
  assert.equal(JSON.parse(wrongRequest.stdout).reason,'REPLAY_SETTLED_REQUEST_SHA256_MISMATCH');
  if(scenario==='success'){
   // Portability is the point of review-only replay: the complete, trusted
   // bundle may be moved, but any substituted bytes are rejected.
   const recoveryCopy=path.join(root,'portable-recovery-copy');
   fs.cpSync(outDir,recoveryCopy,{recursive:true});
   const readBefore=Object.fromEntries(fs.readdirSync(recoveryCopy).map(name=>
    [name,fs.readFileSync(path.join(recoveryCopy,name))]));
   assert.equal(replay(recoveryCopy).status,0);
   for(const [name,bytes] of Object.entries(readBefore))
    assert.deepEqual(fs.readFileSync(path.join(recoveryCopy,name)),bytes);
   const provider=path.join(recoveryCopy,'BOUNDED_PROVIDER_RESPONSE_ORIGINAL.json');
   fs.appendFileSync(provider,' '); // equivalent JSON but no longer the captured bytes
   const altered=replay(recoveryCopy);
   assert.equal(altered.status,2);
   assert.equal(JSON.parse(altered.stdout).reason,'REPLAY_SETTLED_ARTIFACT_MISMATCH');
   fs.writeFileSync(provider,readBefore['BOUNDED_PROVIDER_RESPONSE_ORIGINAL.json']);
   fs.unlinkSync(path.join(recoveryCopy,'MODEL_RESPONSE_ORIGINAL.txt'));
   const incomplete=replay(recoveryCopy);
   assert.equal(incomplete.status,2);
   assert.equal(JSON.parse(incomplete.stdout).sourceSha256,undefined);
  }
  const saveHold=publishBoundedStudioReceipt(outDir,receipt);
  assert.equal(saveHold.status,'HOLD');
  assert.equal(saveHold.reason,'STUDIO_RECEIPT_SAVE_FAILED');
  assert.equal(saveHold.modelPostCount,1);
  assert.equal(saveHold.automaticRetries,0);
  assert.equal(saveHold.sourceVerified,false);
  assert.equal(saveHold.runPath,null);
  assert.equal(saveHold.sourceSha256,null);
  assert.equal(saveHold.geometrySha256,null);
  assert.equal(saveHold.revisionDelta,undefined);
  assert.equal(saveHold.boundedReplayEvidence,undefined);
  assert.equal(fs.readFileSync(receiptPath,'utf8'),readyBytes);
  assert.equal(publishBoundedStudioReceipt(path.join(root,'missing'),receipt).status,'HOLD');
  const blockedLines=[];
  const blocked=emitStudioRunHandoff(outDir,receipt,true,line=>blockedLines.push(line));
  assert.equal(blocked.status,'HOLD');
  assert.deepEqual(blockedLines.map(line=>JSON.parse(line)),[blocked]);
  assert.equal(fs.readFileSync(receiptPath,'utf8'),readyBytes);
  const otherLines=[];
  assert.deepEqual(emitStudioRunHandoff(outDir,receipt,false,line=>otherLines.push(line)),receipt);
  assert.deepEqual(otherLines.map(line=>JSON.parse(line)),[receipt]);
  const priorHold={...saveHold,reason:'MONITOR_INTERRUPTED',status:'INTERRUPTED'};
  assert.deepEqual(publishBoundedStudioReceipt(outDir,priorHold),priorHold);
  assert.equal(posts,1);
  if(scoped){
   assert.equal(receipt.mode,'generic-revision');
   assert.equal(receipt.status,'SOURCE_READY_REVIEW_ONLY');
   assert.deepEqual(receipt.editBox,box);
   assert.deepEqual(receipt.revisionDelta.counts,{added:1,removed:0,replaced:0,unchanged:64});
   assert.equal(receipt.revisionDelta.outsideChanges,0);
   assert.equal(receipt.revisionDelta.scopeChecked,true);
   assert.doesNotThrow(()=>verifyOwnedGenericReviewArtifact(request,result,outDir));
   const studioDir=process.env.MAB_SYNTHETIC_STUDIO_ROOT;
   if(studioDir){
    const {execFileSync}=await import('node:child_process');
    const {fileURLToPath}=await import('node:url');
    const studioFixture=fileURLToPath(new URL('./verify_studio_scoped_draft.py',import.meta.url));
    const verified=execFileSync('python',['-B',studioFixture,outDir],
      {cwd:studioDir,env:{...process.env,PYTHONPATH:[studioDir,path.join(studioDir,'tests')].join(path.delimiter)},encoding:'utf8',timeout:12000});
    assert.match(verified,/tampered receipt rejected/);
   }
   const prior=path.join(outDir,'PREVIOUS_SOURCE.json');
   fs.writeFileSync(prior,JSON.stringify({...design,title:'different prior design'}));
   assert.throws(()=>verifyOwnedGenericReviewArtifact(request,result,outDir),/STUDIO_REVISION_SCOPE_UNVERIFIED/);
   assert.equal(summarizeR125StudioRun(request,{...result,revisionDelta:null},outDir,true).sourceVerified,false);
   return;
  }
  assert.equal(receipt.mode,'generic-review');assert.equal(receipt.status,'SOURCE_READY_REVIEW_ONLY');assert.equal(receipt.runPath,outDir);
  assert.equal(saved.dispatchedRequestSha256,request.requestSha256);
  const alternate=await prepareOwnedGenericReviewRequest({model,prompt,headSha,boundsLimit:{width:31,height:20,depth:32},outDir});
  assert.equal(alternate.briefSha256,request.briefSha256);
  const mismatched=summarizeR125StudioRun(alternate,result,outDir,true);
  assert.equal(mismatched.status,'HOLD');assert.equal(mismatched.reason,'STUDIO_WIRE_REQUEST_MISMATCH');assert.equal(mismatched.runPath,null);
  assert.doesNotThrow(()=>verifyOwnedGenericReviewArtifact(request,result,outDir));
  const sourcePath=path.join(outDir,'B143_SOURCE_REVIEW_ONLY.json');
  const reportPath=path.join(outDir,'RUN_REPORT.json');
  const providerPath=path.join(outDir,'BOUNDED_PROVIDER_RESPONSE_ORIGINAL.json');
  const usagePath=path.join(outDir,'BOUNDED_RESPONSE_USAGE.json');
  const rawPath=path.join(outDir,'MODEL_RESPONSE_ORIGINAL.txt');
  const briefPath=path.join(outDir,'REQUEST_ORIGINAL.txt');
  const files=[reportPath,providerPath,usagePath,rawPath,briefPath];
  const initial=files.map(file=>fs.readFileSync(file));
  const writeJson=(file,value)=>fs.writeFileSync(file,JSON.stringify(value));
  const holdMutations=[
   ()=>fs.unlinkSync(providerPath),
   ()=>fs.truncateSync(providerPath,13),
   ()=>fs.writeFileSync(briefPath,'Synthetic substituted brief'),
   ()=>writeJson(reportPath,{...saved,status:'HOLD'}),
   ()=>writeJson(reportPath,{...saved,constructionApproved:true}),
   ()=>writeJson(reportPath,{...saved,voxels:saved.voxels+1}),
   ()=>writeJson(reportPath,{...saved,generationMode:'revision'}),
   ()=>writeJson(usagePath,{...JSON.parse(initial[2]),requestSha256:'f'.repeat(64)}),
   ()=>{const originalUsage=JSON.parse(initial[2]);writeJson(usagePath,{...originalUsage,usageVerified:!originalUsage.usageVerified});},
   ()=>{
    const envelope=JSON.parse(initial[1]);
    envelope.choices[0].finish_reason='length';
    writeJson(providerPath,envelope);
    writeJson(usagePath,{...JSON.parse(initial[2]),responseSha256:createHash('sha256').update(fs.readFileSync(providerPath)).digest('hex')});
   },
   ()=>{
    const envelope=JSON.parse(initial[1]);
    const alternateCapture={...JSON.parse(initial[3]),explanation:'A different capture with the same SOURCE.'};
    envelope.choices[0].message.content=JSON.stringify(alternateCapture);
    fs.writeFileSync(rawPath,envelope.choices[0].message.content);
    writeJson(providerPath,envelope);
    writeJson(usagePath,{...JSON.parse(initial[2]),responseSha256:createHash('sha256').update(fs.readFileSync(providerPath)).digest('hex')});
   }
  ];
  for(const mutate of holdMutations){
   try{
    mutate();
    const held=reviewStudioRunForHandoff(request,result,outDir);
    const rejected=summarizeR125StudioRun(request,held,outDir,true);
    assert.equal(rejected.status,'HOLD');
    assert.equal(rejected.reason,'STUDIO_RUN_ARTIFACT_MISMATCH');
    assert.equal(rejected.runPath,null);
    assert.equal(rejected.sourceVerified,false);
    assert.equal(rejected.sourceSha256,null);
    assert.equal(rejected.modelPostCount,1);
    assert.equal(rejected.automaticRetries,0);
   }finally{files.forEach((file,i)=>fs.writeFileSync(file,initial[i]));}
  }
  const staleCopy=path.join(root,'another-run-directory');
  fs.cpSync(outDir,staleCopy,{recursive:true});
  const stale=reviewStudioRunForHandoff(request,result,staleCopy);
  assert.equal(summarizeR125StudioRun(request,stale,staleCopy,true).status,'HOLD');
  assert.equal(posts,1);
  const canonical=fs.readFileSync(sourcePath,'utf8');
  try {
   // A valid SOURCE with the same voxels with a different identity must still fail.
   fs.writeFileSync(sourcePath,JSON.stringify({...design,title:'Substituted title'}));
   assert.throws(()=>verifyOwnedGenericReviewArtifact(request,result,outDir),/STUDIO_RUN_ARTIFACT_MISMATCH/);
  }finally{fs.writeFileSync(sourcePath,canonical);}
  for(const name of ['RUN_REPORT.json','B143_SOURCE_REVIEW_ONLY.json','MODEL_RESPONSE_ORIGINAL.txt']){
   const file=path.join(outDir,name),original=fs.readFileSync(file);
   const value=JSON.parse(original.toString('utf8'));
   const initial=Object.keys(value)[0];
   try {
    fs.writeFileSync(file,'{'+JSON.stringify(initial)+':null,'+original.toString('utf8').slice(1));
    assert.throws(()=>verifyOwnedGenericReviewArtifact(request,result,outDir),/STUDIO_RUN_ARTIFACT_MISMATCH/);
    fs.writeFileSync(file,Buffer.concat([original,Buffer.from([0xff])]));
    assert.throws(()=>verifyOwnedGenericReviewArtifact(request,result,outDir),/STUDIO_RUN_ARTIFACT_MISMATCH/);
   }finally{fs.writeFileSync(file,original);}
  }
  const rawFile=path.join(outDir,'MODEL_RESPONSE_ORIGINAL.txt'),raw=fs.readFileSync(rawFile);
  try {
   const altered=JSON.parse(raw.toString('utf8'));
   altered.design.title='Different model capture';
   fs.writeFileSync(rawFile,JSON.stringify(altered));
   assert.throws(()=>verifyOwnedGenericReviewArtifact(request,result,outDir),/STUDIO_RUN_ARTIFACT_MISMATCH/);
   const reordered=JSON.parse(raw.toString('utf8'));
   reordered.design=Object.fromEntries(Object.entries(reordered.design).reverse());
   fs.writeFileSync(rawFile,JSON.stringify(reordered));
   assert.throws(()=>verifyOwnedGenericReviewArtifact(request,result,outDir),/STUDIO_RUN_ARTIFACT_MISMATCH/);
   fs.writeFileSync(rawFile,raw.toString('utf8').replace('"origin":[0,0,0]','"origin":[-0,0,0]'));
   assert.throws(()=>verifyOwnedGenericReviewArtifact(request,result,outDir),/STUDIO_RUN_ARTIFACT_MISMATCH/);
  }finally{fs.writeFileSync(rawFile,raw);}
  assert.throws(()=>verifyOwnedGenericReviewArtifact(alternate,result,outDir),/STUDIO_WIRE_REQUEST_MISMATCH/);
  for(const [label,verifyApproval,reason] of [
   ['denied',async value=>{assert.equal(value.inputTokens,tokenObservation.inputUpperBound);return false;},'GENERIC_APPROVAL_DENIED'],
   ['error',async value=>{assert.equal(value.inputTokens,tokenObservation.inputUpperBound);throw Error('PRIVATE_TEST_FAILURE');},'GENERIC_APPROVAL_VERIFIER_ERROR']
  ]){
   const rejectedDir=path.join(root,label);
   const rejectedRequest=await prepareOwnedGenericReviewRequest({model,prompt,headSha,boundsLimit:request.effectiveBoundsLimit,outDir:rejectedDir});
   const rejected=await runR125ArchitecturePlanOwned({model,prompt,outDir:rejectedDir,boundsLimit:request.effectiveBoundsLimit},{controller,studioRequest:rejectedRequest,projectLease:{assertHeld:async()=>true},boundedStudio:{...boundedStudio,verifyApproval},fetcher});
   assert.equal(rejected.modelPostCount,0);assert.equal(rejected.reason,reason,JSON.stringify(rejected));
   assert.equal(rejected.ownedServiceStopConfirmed,true);assert.equal(rejected.monitorStopConfirmed,true);
   assert.equal(summarizeR125StudioRun(rejectedRequest,rejected,rejectedDir,true).reason,reason);
   assert.equal(posts,1);
  }
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});


test('owned CLI forwards XYZ for generic only and rejects malformed or duplicate args',async()=>{
 const {parseOwnedArgs,prepareOwnedGenericReviewRequest}=await import('../scripts/r125-local-architecture-plan-owned.mjs');
 const base=['--model','qwen3:14b','--prompt',prompt,'--out','private-run'];
 const a=parseOwnedArgs([...base,'--bounds','40,20,50'],{generic:true});
 assert.deepEqual(a.boundsLimit,{width:40,height:20,depth:50});
 const prepared=await prepareOwnedGenericReviewRequest({...a,headSha:'a'.repeat(40)});
 assert.deepEqual(prepared.effectiveBoundsLimit,a.boundsLimit);
 assert.equal(prepared.modelPostCount,0);
 assert.notEqual(prepared.requestSha256,(await prepareOwnedGenericReviewRequest({...a,boundsLimit:{width:41,height:20,depth:50},headSha:'a'.repeat(40)})).requestSha256);
 assert.throws(()=>parseOwnedArgs([...base,'--bounds','40,20,50']));
 for(const raw of ['7,20,50','40,20','40,20,50,1','40.5,20,50','40, 20,50','9007199254740992,20,50'])
  assert.throws(()=>parseOwnedArgs([...base,'--bounds',raw],{generic:true}),/GENERIC_BOUNDS_XYZ_INVALID/);
 assert.throws(()=>parseOwnedArgs([...base,'--out','another'],{generic:true}));
 assert.deepEqual(parseOwnedArgs(base),{model:'qwen3:14b',prompt,outDir:'private-run'});
});


test('owned revision preparation includes the actual prior SOURCE and different request digest',async()=>{
 const {prepareOwnedGenericReviewRequest}=await import('../scripts/r125-local-architecture-plan-owned.mjs');
 const opts={model:'qwen3:14b',prompt:'Add an asymmetric stone arch above the ring.',headSha:'a'.repeat(40),boundsLimit:{width:40,height:24,depth:40}};
 let wire;
 const request=await prepareOwnedGenericReviewRequest({...opts,previousDesign:design},{onWireBody:value=>{wire=value;}});
 const before=compileDesign(design);
 assert.equal(request.mode,'revision');
 assert.equal(request.previousSourceSha256,before.sourceSha256);
 assert.equal(request.previousGeometrySha256,before.geometrySha256);
 assert.equal(request.modelPostCount,0);
 assert.deepEqual(JSON.parse(JSON.parse(wire).messages[1].content).previousDesign,design);
 assert.notEqual(request.requestSha256,(await prepareOwnedGenericReviewRequest(opts)).requestSha256);
 const changed=await prepareOwnedGenericReviewRequest({...opts,previousDesign:{...design,title:'Different title'}});
 assert.notEqual(request.requestSha256,changed.requestSha256);
 await assert.rejects(prepareOwnedGenericReviewRequest({...opts,previousDesign:{}}));
});

test('owned revision CLI reads the source only for the generic runner',async()=>{
 const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path');
 const {parseOwnedArgs}=await import('../scripts/r125-local-architecture-plan-owned.mjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-revision-source-'));
 try{
  const file=path.join(root,'previous.json');
  fs.writeFileSync(file,JSON.stringify(design));
  const args=['--model','qwen3:14b','--prompt',prompt,'--out',path.join(root,'result'),'--bounds','40,24,40','--previous-source',file];
  assert.deepEqual(parseOwnedArgs(args,{generic:true}).previousDesign,design);
  assert.deepEqual(parseOwnedArgs([...args,'--edit-box','1,2,3:4,5,6'],{generic:true}).editBox,{min:[1,2,3],max:[4,5,6]});
  assert.throws(()=>parseOwnedArgs([...args.slice(0,8),'--edit-box','1,2,3:4,5,6'],{generic:true}),/GENERIC_EDIT_BOX_INVALID/);
  assert.throws(()=>parseOwnedArgs([...args,'--edit-box','1,2,3:4,5,-6'],{generic:true}),/GENERIC_EDIT_BOX_INVALID/);
  assert.throws(()=>parseOwnedArgs(args));
  const duplicate='{"id":"another-ring",'+JSON.stringify(design).slice(1);
  fs.writeFileSync(file,duplicate);
  assert.throws(()=>parseOwnedArgs(args,{generic:true}),/GENERIC_PREVIOUS_SOURCE_INVALID/);
  fs.writeFileSync(file,Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(JSON.stringify(design))]));
  assert.throws(()=>parseOwnedArgs(args,{generic:true}),/GENERIC_PREVIOUS_SOURCE_INVALID/);
  fs.writeFileSync(file,'{}');
  assert.throws(()=>parseOwnedArgs(args,{generic:true}));
  fs.writeFileSync(file,Buffer.alloc(1024*1024+1));
  assert.throws(()=>parseOwnedArgs(args,{generic:true}),/GENERIC_PREVIOUS_SOURCE_INVALID/);
  assert.equal(fs.existsSync(path.join(root,'result')),false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('generic HOLD receipts expose only known SOURCE failure codes',async()=>{
 const {summarizeR125StudioRun}=await import('../scripts/r125-local-architecture-plan-owned.mjs');
 const request={schema:'mab-generic-review-request-v1',mode:'creation'};
 const result={reason:'ARCHITECTURE_PLAN_RUN_FAILED',reasonDetail:'B143_BOX_COORD'};
 const receipt=summarizeR125StudioRun(request,result,null,true);
 assert.equal(receipt.status,'HOLD');
 assert.equal(receipt.sourceFailureCode,'B143_BOX_COORD');
 assert.equal(receipt.sourceVerified,false);
 for(const reasonDetail of ['PRIVATE_DIAGNOSTIC','B143_BOX_COORD: private content','B143_UNRECOGNIZED'])
  assert.equal(Object.hasOwn(summarizeR125StudioRun(request,{...result,reasonDetail},null,true),'sourceFailureCode'),false);
});

test('generic revision receipts cannot be accepted as new generation and require original source identity',async()=>{
 const {prepareOwnedGenericReviewRequest,summarizeR125StudioRun}=await import('../scripts/r125-local-architecture-plan-owned.mjs');
 const request=await prepareOwnedGenericReviewRequest({model:'qwen3:14b',prompt,headSha:'a'.repeat(40),previousDesign:design});
 const result={sourceVerified:true,model:request.model,requestSha256:request.briefSha256,dispatchedRequestSha256:request.requestSha256,
  generationMode:'revision',previousSourceSha256:request.previousSourceSha256,
  previousGeometrySha256:request.previousGeometrySha256,sourceSha256:'b'.repeat(64),
  geometrySha256:'c'.repeat(64),modelPostCount:1,unloadConfirmed:true,
  ownedServiceStopConfirmed:true,monitorStopConfirmed:true,loadedModelObserved:true};
 const receipt=summarizeR125StudioRun(request,result,'private-run',true);
 assert.equal(receipt.mode,'generic-revision');
 assert.equal(receipt.status,'SOURCE_READY_REVIEW_ONLY');
 assert.equal(receipt.previousSourceSha256,request.previousSourceSha256);
 assert.equal(summarizeR125StudioRun(request,{...result,previousSourceSha256:'d'.repeat(64)},'private-run',true).status,'HOLD');
 assert.equal(summarizeR125StudioRun(request,result,'private-run',false).status,'HOLD');
});

test('generic preparation and execution require all existing PRIVATE functions without invoking them',async()=>{
 const {assertGenericPrivateBinding}=await import('../scripts/r125-local-architecture-plan-owned.mjs');
 let calls=0;
 const never=()=>{calls++;throw Error('must not invoke during contract check');};
 const bindings={loadStudioBoundedEvidence:never,verifyBoundedStudioRequestApproval:never,acquireProjectModelLock:never};
 assert.doesNotThrow(()=>assertGenericPrivateBinding(bindings));
 for(const [key,reason] of [
  ['loadStudioBoundedEvidence','GENERIC_BOUNDED_PRIVATE_BINDING_REQUIRED'],
  ['verifyBoundedStudioRequestApproval','GENERIC_PRIVATE_APPROVAL_BINDING_REQUIRED'],
  ['acquireProjectModelLock','EXISTING_PROJECT_MODEL_LOCK_BINDING_REQUIRED']
 ]){
  assert.throws(()=>assertGenericPrivateBinding({...bindings,[key]:undefined}),new RegExp(reason));
  assert.throws(()=>assertGenericPrivateBinding({...bindings,[key]:true}),new RegExp(reason));
 }
 assert.equal(calls,0);
});

test('generic wire distinguishes the named bounds object from XYZ coordinate vectors',async()=>{
 const {calls,generate}=setup({designMode:'generic'});
 await generate({...request,boundsLimit:{width:40,height:20,depth:50}});
 const system=calls[0].body.messages[0].content;
 const snippet=system.match(/Syntax example: "bounds":(\{[^}]+\})\./)?.[1];
 assert.deepEqual(JSON.parse(snippet),{width:24,height:12,depth:28});
 assert.match(system,/design\.bounds MUST be a JSON object .* never an array/);
 assert.match(system,/Do not output volume or other keys/);
 assert.match(system,/"origin":\[1,2,3\],"size":\[5,6,7\]/);
});

test('wire shape examples compile and the two known raw format mistakes are not repaired',async()=>{
 const {prepareGenericReviewRequest,generateGenericReview,replayGenericReviewResponse}=await import('../source/ai/v46-generic-review.mjs');
 const options={prompt,model:'test-local',boundsLimit:{width:32,height:16,depth:32}};
 let body;
 await prepareGenericReviewRequest(options,{onWireBody:value=>{body=value}});
 const requestBody=JSON.parse(body);
 assert.equal(requestBody.response_format.type,'json_object');
 const system=requestBody.messages[0].content;
 const element=label=>JSON.parse(system.split('\n').find(line=>line.startsWith(label)).slice(label.length));
 const opening=element('Cut syntax: ');
 const stairs=element('Staircase syntax: ');
 assert.equal(Object.hasOwn(opening,'material'),false);
 assert.equal(Object.hasOwn(opening,'shell'),false);
 assert.equal(stairs.mode,'add');
 assert.equal(stairs.axis,'x');
 assert.match(system,/coordinates\):/);
 assert.match(system,/Never set a staircase axis to y/);
 const original={...design,elements:[
  {id:'wall',shape:'box',mode:'add',material:'stone',origin:[2,0,2],size:[6,5,1]},
  opening,stairs
 ]};
 const wrapped=design=>JSON.stringify({design,explanation:'Wire examples tested against B143.',assumptions:[]});
 const raw=wrapped(original);
 const result=replayGenericReviewResponse(raw,{finishReason:'stop',boundsLimit:options.boundsLimit});
 assert.equal(result.scene.stats.voxels,36);
 assert.equal(result.scene.worldContacts,0);
 for(const [index,key,bad,err] of [[1,'material','wood',/B143_MATERIAL/],[2,'axis','y',/B143_STAIRCASE_FIELDS/]]){
  const broken=structuredClone(original);
  broken.elements[index][key]=bad;
  const response=wrapped(broken);
  let attempts=0;
  await assert.rejects(generateGenericReview({...options,fetcher:async(url,wire)=>{
   attempts++;
   assert.equal(wire.body,body);
   return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:response}}]})};
  }}),err);
  assert.equal(attempts,1);
 }
});

test('generic offline replay verifies review geometry and exact response bytes without a dispatch',async()=>{
 const {generateGenericReview,replayGenericReviewResponse}=await import('../source/ai/v46-generic-review.mjs');
 const raw=JSON.stringify({design,explanation:'Test geometry.',assumptions:[]},null,2)+'\n';
 const boundsLimit={width:40,height:20,depth:50};
 const replay=replayGenericReviewResponse(raw,{finishReason:'stop',boundsLimit});
 const live=await generateGenericReview({model:'test-local',prompt,boundsLimit,fetcher:async()=>({
  ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:raw}}]})
 })});
 assert.equal(replay.scene.geometrySha256,live.scene.geometrySha256);
 assert.equal(replay.scene.sourceSha256,live.scene.sourceSha256);
 assert.equal(replay.responseSha256,createHash('sha256').update(raw).digest('hex'));
 assert.equal(replay.mode,'offline-replay');
 assert.equal(replay.modelPostCount,0);
 assert.equal(replay.worldWrites,0);
 assert.equal(replay.scene.worldContacts,0);
 assert.equal(replay.reviewOnly,true);
 assert.throws(()=>replayGenericReviewResponse(raw,{finishReason:'stop',boundsLimit:{...boundsLimit,width:31}}),/B143_BOUNDS_LIMIT_EXCEEDED/);
 assert.throws(()=>replayGenericReviewResponse(raw,{finishReason:'stop',previousDesign:{...design,id:'other-ring'}}),/REVISION_ID_CHANGED/);
 for(const finishReason of ['length','content_filter',undefined])
  assert.throws(()=>replayGenericReviewResponse(raw,{finishReason}),/REPLAY_NOT_COMPLETE/);
});

test('Array bounds and an extra volume field stay rejected, with raw evidence and no retry',async()=>{
 const {generateGenericReview,replayGenericReviewResponse}=await import('../source/ai/v46-generic-review.mjs');
 for(const bounds of [[32,16,32],{...design.bounds,volume:16384}]){
  const raw=JSON.stringify({design:{...design,bounds},explanation:'Synthetic fixture.',assumptions:[]});
  let dispatches=0,captured=null;
  await assert.rejects(generateGenericReview({model:'test-local',prompt,fetcher:async()=>{
   dispatches++;
   return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:raw}}]})};
  },onRawModelResponse:value=>{captured=value;}}),/B143_BOUNDS_FIELDS/);
  assert.equal(dispatches,1);
  assert.equal(captured,raw);
  assert.throws(()=>replayGenericReviewResponse(raw,{finishReason:'stop'}),/B143_BOUNDS_FIELDS/);
 }
});

test('generic model response with a null choice fails with a stable content error',async()=>{
 const {generateGenericReview}=await import('../source/ai/v46-generic-review.mjs');
 await assert.rejects(generateGenericReview({model:'test-local',prompt,fetcher:async()=>({
  ok:true,json:async()=>({choices:[null]})
 })}),/B198G_LOCAL_INVALID_MODEL_CONTENT/);
});

test('generic authoring and offline replay agree on invalid or ambiguous authored JSON',async()=>{
 const {generateGenericReview,replayGenericReviewResponse}=await import('../source/ai/v46-generic-review.mjs');
 const boundsLimit={width:40,height:20,depth:50};
 const body=JSON.stringify({design,explanation:'Ring geometry.',assumptions:[]});
 for(const content of [body.slice(0,-1),body.slice(0,-1)+',"explanation":"Other annotation"}']){
  let posts=0,captures=0;
  const fetcher=async()=>{
   posts++;
   return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content}}]})};
  };
  await assert.rejects(generateGenericReview({model:'test-local',prompt,boundsLimit,fetcher,
   onRawModelResponse:value=>{assert.equal(value,content);captures++;}}),/B198A_MODEL_RESPONSE_NOT_JSON/);
  assert.equal(posts,1);
  assert.equal(captures,1);
  assert.throws(()=>replayGenericReviewResponse(content,{finishReason:'stop',boundsLimit}),/B198A_MODEL_RESPONSE_NOT_JSON/);
 }
});

test('scoped preparation pins the exact box and rejects impossible scopes before transport',async()=>{
 const {prepareGenericReviewRequest,generateGenericReview,runGenericReviewUnderOwner}=await import('../source/ai/v46-generic-review.mjs');
 const editBox={min:[1,2,3],max:[4,5,6]},options={model:'test-local',prompt,previousDesign:design,editBox};
 const prepared=await prepareGenericReviewRequest(options);
 const other={min:[1,2,3],max:[5,5,6]};
 assert.deepEqual(prepared.editBox,editBox);
 assert.notEqual(prepared.requestSha256,(await prepareGenericReviewRequest({...options,editBox:other})).requestSha256);
 assert.notEqual(prepared.requestSha256,(await prepareGenericReviewRequest({...options,editBox:null})).requestSha256);
 let posts=0,approvals=0;
 const fetcher=async()=>{posts++;throw Error('unexpected transport');};
 await assert.rejects(generateGenericReview({...options,previousDesign:null,fetcher}),/REPLAY_EDIT_BOX/);
 await assert.rejects(generateGenericReview({...options,editBox:{min:[0,0,0],max:[32,0,0]},fetcher}),/REPLAY_EDIT_BOX/);
 await assert.rejects(generateGenericReview({...options,boundsLimit:{width:24,height:16,depth:32},fetcher}),/REPLAY_EDIT_BOX/);
 await assert.rejects(runGenericReviewUnderOwner({...options,editBox:other},{request:prepared,projectLease:{assertHeld:async()=>true},
  verifyExactRequestApproval:async()=>{approvals++;return true;},fetcher}),/EXACT_REQUEST_MISMATCH/);
 await assert.rejects(runGenericReviewUnderOwner({...options,endpoint:'http://127.0.0.1:11435/v1/chat/completions'},
  {request:prepared,projectLease:{assertHeld:async()=>true},verifyExactRequestApproval:async()=>{approvals++;return true;},fetcher}),/EXACT_REQUEST_MISMATCH/);
 assert.equal(posts,0);
 assert.equal(approvals,0);
});
