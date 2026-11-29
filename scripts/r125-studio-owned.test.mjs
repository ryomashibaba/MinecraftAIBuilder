import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {prepareR125StudioNewRequest,summarizeR125StudioRun,runR125ArchitecturePlanOwned,runR125ResourceCalibrationOwned} from './r125-local-architecture-plan-owned.mjs';
import {SCHEMA,validateArchitecturePlan,compileArchitecturePlan} from '../source/ai/r125-architecture-plan.mjs';
import {verifyCompiled} from '../source/ai/b143-building-dsl.mjs';
const input={model:'qwen3:14b',prompt:'自然光が入る小さな交流施設を作ってください。',headSha:'a'.repeat(40)};
test('arbitrary brief prepares the real owned adapter without network and changes request hash',async()=>{
 let wire;
 const a=await prepareR125StudioNewRequest(input,{onWireBody:body=>{wire=body;}}),b=await prepareR125StudioNewRequest({...input,prompt:'町の小さな図書館を作ってください。'});
 assert.equal(a.modelPostCount,0);assert.equal(a.headSha,input.headSha);
 assert.equal(createHash('sha256').update(wire).digest('hex'),a.requestSha256);
 assert.equal(JSON.parse(wire).model,input.model);assert.equal(JSON.parse(wire).response_format.type,'json_schema');assert.equal('wireBody' in a,false);
 assert.notEqual(a.requestSha256,b.requestSha256);assert.notEqual(a.briefSha256,b.briefSha256);
 await assert.rejects(prepareR125StudioNewRequest({...input,model:'unapproved'}));
});
test('owned Studio wire exposes optional full-block facade detail without review-only overlays',async()=>{
 let wire;
 const request=await prepareR125StudioNewRequest(input,{onWireBody:body=>{wire=JSON.parse(body);}});
 assert.equal(request.modelPostCount,0);
 for(const v of wire.response_format.json_schema.schema.anyOf){
  assert.deepEqual(v.properties.windowRelief.enum,['hoods','surrounds']);
  assert.deepEqual(v.properties.wallRelief.enum,['pilasters','framed-bays']);
  assert.ok(!v.required.includes('windowRelief')&&!v.required.includes('wallRelief'));
  assert.ok(!Object.hasOwn(v.properties,'blockPalette')&&!Object.hasOwn(v.properties,'roofSurface'));
 }
 assert.match(wire.messages[0].content,/FULL-BLOCK FACADE DETAIL/);
 assert.equal(wire.max_tokens,4096);
});
test('owned author can select exact gable and shed rise; SOURCE carries it through real B143',async()=>{
 let wire;
 await prepareR125StudioNewRequest(input,{onWireBody:body=>{wire=JSON.parse(body);}});
 const spatial=wire.response_format.json_schema.schema.anyOf.find(v=>v.properties.levels.items.properties.rootSpace);
 const level=spatial.properties.levels.items.properties;
 for(const volume of [level.rootSpace.properties.volume,level.attachedSpaces.items.properties.volume]){
  const explicit=volume.anyOf.find(v=>v.required.includes('roofRise'));
  assert.deepEqual(explicit.properties.roofForm.enum,['gable','shed']);
  assert.equal(explicit.properties.roofRise.minimum,2);
  assert.equal(explicit.properties.roofRise.maximum,4);
  assert.ok(volume.anyOf.filter(v=>v!==explicit).every(v=>!Object.hasOwn(v.properties,'roofRise')));
 }
 const plan={schema:SCHEMA,id:'roof-rise-study',title:'Two independent volumes',brief:'A public hall connected to a small reading room.',
  footprint:{width:32,depth:24},materials:{floor:'wood',wall:'concrete',roof:'stone'},
  levels:[{layoutMode:'spatial-tree',spaces:[
   {id:'public-hall',purpose:'Public hall',access:'public',volume:{width:12,depth:12,roofY:8}},
   {id:'reading-room',purpose:'Reading room',access:'public',volume:{width:10,depth:10,roofY:6,attach:{to:'public-hall',side:'east',shift:0}}}
  ]}]};
 const original=structuredClone(plan);
 const old=compileArchitecturePlan(plan);
 assert.deepEqual(plan,original);
 for(const roofForm of ['gable','shed'])for(const roofAxis of ['x','z']){
  const hashes=new Set();
  for(const roofRise of [2,4]){
   const candidate=structuredClone(plan);
   Object.assign(candidate.levels[0].spaces[0].volume,{roofForm,roofAxis,roofRise});
   const before=structuredClone(candidate);
   assert.equal(validateArchitecturePlan(candidate),true);
   const result=compileArchitecturePlan(candidate);
   assert.deepEqual(candidate,before);
   assert.equal(verifyCompiled(result.design,result.compiled),true);
   const skins=result.design.elements.filter(e=>e.id.startsWith('space-0-'+roofForm+'-skin-'));
   assert.ok(skins.length);
   assert.equal(Math.max(...skins.map(e=>e.origin[1])),8+roofRise);
   assert.equal(Math.max(...result.compiled.primitives.map(v=>v[1])),8+roofRise);
   assert.equal(result.worldWrites,0);
   assert.deepEqual(result.compiled.BuildPlan.operations,[]);
   hashes.add(result.geometrySha256);
  }
  assert.equal(hashes.size,2);
 }
 assert.equal(compileArchitecturePlan(plan).geometrySha256,old.geometrySha256);
 for(const volume of [{roofRise:4},{roofForm:'hip',roofAxis:'x',roofRise:4},{roofForm:'gable',roofAxis:'x',width:6,roofRise:4},{roofForm:'shed',roofAxis:'x',roofRise:5}]){
  const invalid=structuredClone(plan);
  Object.assign(invalid.levels[0].spaces[0].volume,volume);
  assert.throws(()=>validateArchitecturePlan(invalid),/SPATIAL_ROOM_VOLUME/);
 }
});
test('owned Studio wire omits speculative observation but retains explicit work-view requests',async()=>{
 const wireFor=async prompt=>{
  let wire;const req=await prepareR125StudioNewRequest({...input,prompt},{onWireBody:body=>{wire=body;}});
  assert.equal(req.modelPostCount,0);
  assert.equal(createHash('sha256').update(wire).digest('hex'),req.requestSha256);
  return JSON.parse(wire);
 };
 for(const prompt of ['海を眺める窓と生活空間、灯台の操作室がある灯台守の家を設計してください。','自然光と展示室のある小さな博物館を設計してください。']){
  const wire=await wireFor(prompt);
  for(const v of wire.response_format.json_schema.schema.anyOf){
   assert.equal(Object.hasOwn(v.properties,'observationLink'),false);
   assert.equal(v.required.includes('observationLink'),false);
   assert.equal(v.additionalProperties,false);
  }
  const brief=JSON.parse(wire.messages[1].content);
  assert.equal(brief.architecturalRequest,prompt);
  assert.match(brief.observationRelationRule,/Omit observationLink/);
 }
 const wire=await wireFor('来館者が職員の組立作業をガラス越しに見学できる工房を設計してください。');
 assert.ok(wire.response_format.json_schema.schema.anyOf.every(v=>Object.hasOwn(v.properties,'observationLink')&&v.required.includes('observationLink')));
 assert.match(JSON.parse(wire.messages[1].content).observationRelationRule,/REQUIRED BY THIS BRIEF/);
});
test('owned conventional court authoring envelope preserves feasible entry spans without changing other variants',async()=>{
 let wire;
 await prepareR125StudioNewRequest(input,{onWireBody:body=>{wire=JSON.parse(body);}});
 const variants=wire.response_format.json_schema.schema.anyOf;
 const court=variants.find(v=>v.required.includes('entry')&&v.required.includes('expression'));
 assert.ok(court);
 assert.equal(court.properties.footprint.properties.width.minimum,20);
 assert.equal(court.properties.footprint.properties.depth.minimum,20);
 const level=court.properties.levels.items;
 assert.equal(level.properties.spaces.maxItems,3);
 assert.equal(level.anyOf.length,2);
 for(const shape of level.anyOf){
  assert.deepEqual(shape.properties.splitPercent.enum,[40,45,50,55,60]);
  if(shape.properties.secondarySplitPercent)assert.deepEqual(shape.properties.secondarySplitPercent.enum,[45,50,55]);
 }
 // Exhaustive rectangular dimension check against the actual compiler's
 // envelope/partition formulas. Not a claim that fixtures or routes pass.
 for(let w=20;w<=32;w++)for(let d=20;d<=32;d++)for(const pct of level.properties.splitPercent.enum){
  const x=Math.max(5,Math.min(w-6,Math.round(1+(w-3)*pct/100)));
  const z=Math.max(5,Math.min(d-6,Math.round(1+(d-3)*pct/100)));
  assert.ok(x-2>=6&&w-3-x>=6&&z-1>=6);
  for(const secondary of [45,50,55]){
   const k=Math.floor(1+(d-3)*secondary/100);
   assert.ok(k-1>=6);
  }
 }
 const ordinary=variants.filter(v=>v!==court);
 assert.ok(ordinary.every(v=>v.properties.footprint.properties.width.minimum===16));
 assert.ok(ordinary.some(v=>v.properties.levels.maxItems===2));
 assert.ok(ordinary.some(v=>v.properties.entry?.properties.shelterDepth.enum.includes(1)));
 assert.match(wire.messages[0].content,/CONVENTIONAL RECESSED ENTRY/);
});
test('request mismatch and missing existing cross-project lease are pre-POST HOLD',async()=>{
 const request=await prepareR125StudioNewRequest(input);let stopped=0,posts=0;
 const controller={headSha:input.headSha,servicePid:123,checkResourceSafety(){throw Error('must not sample')},async stop(){stopped++;return {ownerStopConfirmed:true,monitorStopConfirmed:true}}};
 const args={model:input.model,prompt:input.prompt,outDir:'unused'};
 for(const [studioRequest,projectLease] of [[request,null],[{...request,requestSha256:'b'.repeat(64)},{assertHeld:async()=>true}]]){
  const r=await runR125ArchitecturePlanOwned(args,{controller,studioRequest,projectLease,fetcher:async()=>{posts++;throw Error('no POST')}});
  assert.equal(r.status,'HOLD');assert.equal(r.modelPostCount,0);
 }
 assert.equal(posts,0);assert.equal(stopped,2);
});
test('Studio never imports a mere SOURCE report or unsettled process',async()=>{
 const req=await prepareR125StudioNewRequest(input),r={model:req.model,requestSha256:req.briefSha256,sourceVerified:true,sourceSha256:'c'.repeat(64),geometrySha256:'d'.repeat(64),modelPostCount:1,unloadConfirmed:true,ownedServiceStopConfirmed:true,monitorStopConfirmed:true,loadedModelObserved:true};
 assert.equal(summarizeR125StudioRun(req,r,'private/run',true).status,'SOURCE_READY_REVIEW_ONLY');
 for(const bad of [{unloadConfirmed:false},{monitorStopConfirmed:false},{loadedModelObserved:false},{requestSha256:'e'.repeat(64)},{modelPostCount:0}]){
  const receipt=summarizeR125StudioRun(req,{...r,...bad},'private/run',true);
  assert.equal(receipt.status,'HOLD');assert.equal(receipt.runPath,null);
 }
 assert.equal(summarizeR125StudioRun(req,r,'private/run',false).status,'HOLD');
 assert.equal(summarizeR125StudioRun(req,{reason:'MONITOR_INTERRUPTED'},'private/run',true).status,'INTERRUPTED');
});

/** Real adapter + runner + B143 compiler; only HTTP and resource/lease
 * providers are injected. No model, network, world or Windows process. */
for(const startupFailure of [null,'TIMEOUT','CONNECTION_RESET','WRONG_FORMAT','WRONG_RUNTIME'])test('Studio owned path produces a real SOURCE receipt (startup failure='+startupFailure+')', {timeout:15000}, async()=>{
 const prompt='未知の用途に対応し、入口・屋内動線・採光を持つ独創的な店舗を設計してください。';
 const request=await prepareR125StudioNewRequest({...input,prompt});
 const original=fs.readFileSync(new URL('../evidence/r125-real-l-corner-20261101/MODEL_RESPONSE_ORIGINAL.txt',import.meta.url),'utf8');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-studio-owned-')),outDir=path.join(root,'run');
 const digest='bdbd181c33f2ed1b31c972991882db3cf4d192569092138a7d29e973cd9debe8';
 const hash=x=>createHash('sha256').update(x).digest('hex');
 let seq=0,posts=0,approval=0,stops=0,tagsCalls=0,loaded=false,loadedObservedResolve;
 const loadedObserved=new Promise(resolve=>{loadedObservedResolve=resolve;});
 const controller={headSha:request.headSha,port:11435,servicePid:5001,supervisorPid:5000,
  monitorPid:4999,monitorId:'a'.repeat(32),killOnCloseJob:true,configuredContextLength:16384,
  ollamaExecutableSha256:'d'.repeat(64),
  configuredParallelRequests:1,configuredMaxLoadedModels:1,configuredKeepAliveSeconds:0,
  cloudDisabled:true,configuredFlashAttention:false,configuredKvCacheType:'f16',
  configuredGpuOverheadBytes:0,configuredScheduleSpread:false,configuredMaxQueue:1,
  async checkResourceSafety(){
   const now=Date.now();return {independentMonitorActive:true,ownedServiceInKillOnCloseJob:true,
    ownedServicePort:11435,ownedServicePid:5001,supervisorPid:5000,monitorPid:4999,
    monitorId:'a'.repeat(32),monitorHeartbeatEpochMs:now,monitorSequence:++seq,
    observedResourcesMiB:{ramFree:13000,commitHeadroom:23000,gpuFree:15000,gpuTotal:16384}};
  },
  async stop(){stops++;return {ownerStopConfirmed:true,monitorStopConfirmed:true}}
 };
 const probe=async({sensor,architectureRequestSha256,wireBody,mode})=>{
  assert.equal(hash(wireBody),request.requestSha256);assert.equal(mode,'new');
  return {...sensor,status:'SAFE_FOR_ONE_REQUEST',
  resourceSafetyCertified:true,inferenceMemoryPeakCalibrated:true,model:input.model,modelDigest:digest,
  contextLength:16384,maxOutputTokens:4096,calibrationProofSha256:'f'.repeat(64),
  calibrationResponseFormat:startupFailure==='WRONG_FORMAT'?'json_object':'json_schema',
  calibrationOllamaExecutableSha256:startupFailure==='WRONG_RUNTIME'?'e'.repeat(64):controller.ollamaExecutableSha256,
  architectureRequestSha256,headSha:request.headSha,resourceCalibrationId:'injected-test-only',
  measuredAtEpochMs:Date.now(),sharedServiceIdle:true};};
 const fetcher=async(url,init)=>{
  if(init.method==='POST'){
   assert.equal(url,request.endpoint);assert.equal(hash(init.body),request.requestSha256);assert.equal(JSON.parse(init.body).response_format.type,'json_schema');posts++;loaded=true;
   return {ok:true,status:200,async text(){
    let timer;try{await Promise.race([loadedObserved,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('TEST_MONITOR_NOT_OBSERVED')),4000)})]);}
    finally{clearTimeout(timer);}
    // Monitor may still be finishing the sample when the HTTP body settles.
    loaded=false;
    return JSON.stringify({choices:[{message:{content:original},finish_reason:'stop'}]});
   }};
  }
  assert.equal(init.method,'GET');
  if(url.endsWith('/api/tags')){
   tagsCalls++;
   if(startupFailure&&tagsCalls===1){const error=Error('startup transport');if(startupFailure==='TIMEOUT')error.name='TimeoutError';else error.cause={code:'ECONNRESET'};throw error;}
   return {ok:true,json:async()=>({models:[{
    name:input.model,digest,size:9276198565,details:{quantization_level:'Q4_K_M'}}]})};
  }
  if(url==='http://127.0.0.1:11435/api/ps'&&loaded)return {ok:true,json:async()=>{
   loadedObservedResolve();return {models:[{name:input.model,digest,context_length:16384,
    size:9276198565,size_vram:9276198565}]};
  }};
  assert.ok(['http://127.0.0.1:11435/api/ps','http://127.0.0.1:11434/api/ps'].includes(url));
  return {ok:true,json:async()=>({models:[]})};
 };
 try{
  const result=await runR125ArchitecturePlanOwned({model:input.model,prompt,outDir},{
   controller,studioRequest:request,projectLease:{assertHeld:async()=>true},
   calibratedResourceProbe:probe,exactRequestApprovalVerifier:async x=>{
    approval++;return hash(x.wireBody)===request.requestSha256&&x.mode==='new'&&x.modelDigest===digest&&
     x.responseFormat==='json_schema'&&x.ollamaExecutableSha256===controller.ollamaExecutableSha256&&
     x.requestSha256===request.requestSha256&&x.headSha===request.headSha&&
     x.briefSha256===request.briefSha256&&x.outDir===outDir;
   },fetcher});
  if(['WRONG_FORMAT','WRONG_RUNTIME'].includes(startupFailure)){
   assert.equal(result.status,'HOLD');assert.equal(result.modelPostCount,0);
   assert.equal(posts,0);assert.equal(approval,0);assert.equal(stops,1);
   assert.equal(fs.existsSync(outDir),false);return;
  }
  assert.equal(posts,1);assert.equal(approval,1);assert.equal(stops,1);
  assert.equal(tagsCalls,startupFailure?2:1);assert.ok(seq>=(startupFailure?4:3));
  assert.equal(result.sourceVerified,true,JSON.stringify(result));
  const saved=JSON.parse(fs.readFileSync(path.join(outDir,'RUN_REPORT.json'),'utf8'));
  const receipt=summarizeR125StudioRun(request,result,outDir,true);
  assert.equal(receipt.status,'SOURCE_READY_REVIEW_ONLY');
  assert.equal(saved.requestedGenerationSettings.responseFormat,'json_schema');
  assert.equal(receipt.sourceSha256,saved.sourceSha256);assert.equal(receipt.geometrySha256,saved.geometrySha256);
  assert.equal(fs.readFileSync(path.join(outDir,'MODEL_RESPONSE_ORIGINAL.txt'),'utf8'),original);
  assert.ok(fs.existsSync(path.join(outDir,'B143_SOURCE_REVIEW_ONLY.json')));
  assert.deepEqual(receipt.BuildPlan.operations,[]);assert.deepEqual(receipt.gates,Array(9).fill('BLOCKED'));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

// A calibration using the existing cross-project lease must stop before HTTP
// if its ownership is lost. No real controller or model is invoked.
test('calibration project lease loss fails closed before any HTTP',async()=>{
 let posts=0,stops=0;
 const controller={headSha:input.headSha,configuredContextLength:16384,
  configuredParallelRequests:1,configuredMaxLoadedModels:1,configuredKeepAliveSeconds:0,
  cloudDisabled:true,configuredFlashAttention:false,configuredKvCacheType:'f16',
  configuredGpuOverheadBytes:0,configuredScheduleSpread:false,configuredMaxQueue:1,
  ollamaExecutableSha256:'a'.repeat(64),async checkResourceSafety(){throw Error('must not sample');},
  async stop(){stops++;return {ownerStopConfirmed:true,monitorStopConfirmed:true};}};
 for(const assertHeld of [async()=>false,async()=>{throw Error('lost');}]){
  const r=await runR125ResourceCalibrationOwned({},{controller,projectLease:{assertHeld},
   fetcher:async()=>{posts++;throw Error('must not fetch');}});
  assert.equal(r.reason,'PROJECT_LEASE_LOST');assert.equal(r.status,'HOLD');
  assert.equal(r.modelPostCount,0);assert.equal(r.resourceSafetyCertified,false);
 }
 assert.equal(posts,0);assert.equal(stops,2);
});
