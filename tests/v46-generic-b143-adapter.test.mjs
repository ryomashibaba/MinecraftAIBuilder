import test from 'node:test';
import assert from 'node:assert/strict';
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
 assert.match(messages[0].content,/terrain, object, sculpture/);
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


test('offline preparation captures the exact later generic dispatch bytes without network',async()=>{
 const {generateGenericReview,prepareGenericReviewRequest}=await import('../source/ai/v46-generic-review.mjs');
 const {createHash}=await import('node:crypto');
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
