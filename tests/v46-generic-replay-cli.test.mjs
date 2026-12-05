import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {compileDesign} from '../source/ai/b143-building-dsl.mjs';

const CLI=fileURLToPath(new URL('../scripts/v46-generic-replay.mjs',import.meta.url));
const design={schema:'minecraftaibuilder-b143-building-dsl-v1',id:'tide-pool',
 title:'SECRET_FIXTURE_TITLE',brief:'A small stone sculpture.',bounds:{width:8,height:8,depth:8},
 elements:[{id:'base',shape:'box',mode:'add',material:'stone',origin:[0,0,0],size:[8,1,8]}],designOnly:true};
const response=d=>JSON.stringify({design:d,explanation:'A stone sculpture.',assumptions:[]},null,2)+'\n';
const wire=(content,finish_reason)=>JSON.stringify({choices:[{message:{content},finish_reason}]})+'\r\n';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

function exercise(argv,{expectStatus,reason}){
 const proc=spawnSync(process.execPath,[CLI,...argv],{encoding:'utf8',timeout:5000});
 assert.equal(proc.error,undefined);
 assert.equal(proc.status,expectStatus,proc.stdout+proc.stderr);
 assert.equal(proc.stderr,'');
 assert.doesNotMatch(proc.stdout,/SECRET_FIXTURE_TITLE|tide-pool|secret-artifact-path/);
 const result=JSON.parse(proc.stdout);
 assert.equal(result.reviewOnly,true);
 assert.equal(result.worldContacts,0);
 assert.equal(result.worldWrites,0);
 assert.equal(result.modelPostCount,0);
 if(reason){assert.equal(result.status,'HOLD');assert.equal(result.reason,reason);}
 return result;
}
function withInput(contents,fn){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mab-offline-cli-'));
 const file=path.join(dir,'secret-artifact-path.json');
 fs.writeFileSync(file,contents);
 try{
  fn(file,dir);
  assert.deepEqual(fs.readFileSync(file),Buffer.from(contents));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
const args=(file,bounds='8,8,8')=>['--envelope',file,'--bounds',bounds];

test('raw replay keeps exact hashes and prior pins even on geometry HOLD',()=>{
 const prior=Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(JSON.stringify(design))]);
 const wrongShape={...design,elements:[...design.elements,{
  id:'invalid-flight',shape:'staircase',mode:'add',material:'wood',origin:[1,1,1],
  axis:'y',direction:1,width:2,steps:2,treadDepth:1}]};
 const raw=response(wrongShape),envelope=wire(raw,'stop');
 withInput(envelope,(file,dir)=>{
  const previous=path.join(dir,'previous.json');
  fs.writeFileSync(previous,prior);
  const replay=[...args(file),'--edit-box','0,0,0:7,7,7','--previous-source',previous,'--previous-source-sha256',sha(prior),
   '--envelope-sha256',sha(envelope).toUpperCase()];
  const held=exercise(replay,{expectStatus:2,reason:'B143_STAIRCASE_FIELDS'});
  assert.equal(held.envelopeSha256,sha(envelope));
  assert.equal(held.envelopePinMatched,true);
  assert.equal(held.responseSha256,sha(raw));
  assert.equal(held.previousSourceFileSha256,sha(prior));
  assert.equal(held.previousSourcePinMatched,true);
  for(const forbidden of ['sourceSha256','geometrySha256','revisionDelta'])
   assert.equal(Object.hasOwn(held,forbidden),false);
  assert.deepEqual(fs.readFileSync(previous),prior);
 });
});

test('raw envelope pin mismatch stops before decoding; malformed bytes are still identifiable',()=>{
 const invalid=Buffer.from([0xff,0x7b,0x7d]);
 withInput(invalid,file=>{
  const held=exercise([...args(file),'--envelope-sha256',sha(invalid)],{
   expectStatus:2,reason:'REPLAY_ENVELOPE_FILE'});
  assert.equal(held.envelopeSha256,sha(invalid));
  assert.equal(held.envelopePinMatched,true);
  assert.equal(Object.hasOwn(held,'responseSha256'),false);
  const wrong=exercise([...args(file),'--envelope-sha256','1'.repeat(64)],{
   expectStatus:2,reason:'REPLAY_ENVELOPE_SHA256_MISMATCH'});
  assert.equal(wrong.envelopeSha256,sha(invalid));
  assert.equal(wrong.envelopePinMatched,false);
  assert.equal(Object.hasOwn(wrong,'responseSha256'),false);
  exercise([...args(file),'--envelope-sha256','invalid'],{expectStatus:64,reason:'REPLAY_USAGE'});
 });
});

test('raw replay exposes exact rejected previous bytes without manufacturing SOURCE',()=>{
 const raw=response(design),envelope=wire(raw,'stop');
 withInput(envelope,(file,dir)=>{
  const previous=path.join(dir,'previous.json');
  const invalid='{"bounds":{},"bounds":{}}';
  fs.writeFileSync(previous,invalid);
  const replay=[...args(file),'--previous-source',previous,'--previous-source-sha256',sha(invalid)];
  const held=exercise(replay,{expectStatus:2,reason:'REPLAY_PREVIOUS_SOURCE_FILE'});
  assert.equal(held.previousSourceFileSha256,sha(invalid));
  assert.equal(held.previousSourcePinMatched,true);
  assert.equal(held.responseSha256,sha(raw));
  assert.equal(Object.hasOwn(held,'sourceSha256'),false);
 });
});

test('CLI replay reports exact digests and review-only geometry without writing outputs',()=>{
 const raw=response(design),envelope=wire(raw,'stop'),scene=compileDesign(design);
 withInput(envelope,(file,dir)=>{
  const r=exercise(args(file),{expectStatus:0});
  assert.equal(r.status,'REPLAY_VALID_REVIEW_ONLY');
  assert.equal(r.envelopeSha256,sha(envelope));assert.equal(r.responseSha256,sha(raw));
  assert.equal(r.geometrySha256,scene.geometrySha256);assert.equal(r.sourceSha256,scene.sourceSha256);
  assert.equal(r.voxels,64);
  assert.deepEqual(fs.readdirSync(dir),[path.basename(file)]);
 });
});

test('CLI replay preserves fixed B143 array-bounds rejection and never repeats inference',()=>{
 withInput(wire(response({...design,bounds:[8,8,8]}),'stop'),file=>{
  const r=exercise(args(file),{expectStatus:2,reason:'B143_BOUNDS_FIELDS'});
  assert.equal('sourceSha256' in r,false);
 });
});

test('CLI rejects a missing or non-stop provider finish reason',()=>{
 for(const reason of [undefined,'length','content_filter']){
  withInput(wire(response(design),reason),file=>exercise(args(file),{expectStatus:2,reason:'V46_GENERIC_REPLAY_NOT_COMPLETE'}));
 }
});

test('CLI refuses envelopes with ambiguous JSON object members',()=>{
 const raw=JSON.stringify(response(design));
 for(const metadata of ['{"label":"one","label":"two"}',String.raw`{"label":"one","l\u0061bel":"two"}`]){
  const envelope='{"choices":[{"message":{"content":'+raw+'},"finish_reason":"stop"}],"metadata":'+metadata+'}';
  withInput(envelope,file=>{
   const result=exercise(args(file),{expectStatus:2,reason:'REPLAY_ENVELOPE_FILE'});
   assert.equal('sourceSha256' in result,false);
  });
 }
});

test('CLI allows repeated member names in separate scopes and punctuation in strings',()=>{
 const envelope=JSON.stringify({choices:[{message:{content:response(design)},finish_reason:'stop'}],
  metadata:[{label:'Quote: "opening{" and [closing]',nested:{label:'same name'}},{label:'separate object'}]});
 withInput(envelope,file=>{
  const result=exercise(args(file),{expectStatus:0});
  assert.equal(result.voxels,64);
  assert.equal(result.envelopeSha256,sha(envelope));
 });
});

test('CLI requires explicit XYZ limits and enforces them without accepting an alternate SOURCE',()=>{
 withInput(wire(response({...design,bounds:{width:9,height:8,depth:8}}),'stop'),file=>{
  exercise(['--envelope',file],{expectStatus:64,reason:'REPLAY_USAGE'});
  exercise(args(file),{expectStatus:2,reason:'B198G_LOCAL_B143_BOUNDS_LIMIT_EXCEEDED'});
 });
});

test('CLI fails closed for oversized, malformed and ambiguous captures without exposing them',()=>{
 for(const [payload,reason] of [
  ['SECRET_FIXTURE_TITLE','REPLAY_ENVELOPE_FILE'],
  [Buffer.alloc(4*1024*1024+1),'REPLAY_ENVELOPE_FILE'],
  [JSON.stringify({choices:[{},{}]}),'REPLAY_ENVELOPE_SHAPE'],
  [Buffer.from([0xff,0x7b,0x7d]),'REPLAY_ENVELOPE_FILE']]){
  withInput(payload,file=>exercise(args(file),{expectStatus:2,reason}));
 }
});

test('CLI optional previous source enforces revision identity',()=>{
 withInput(wire(response(design),'stop'),(file,dir)=>{
  const previous=path.join(dir,'previous-only.json');
  fs.writeFileSync(previous,JSON.stringify({...design,id:'prior-sculpture'}));
  exercise([...args(file),'--previous-source',previous],{expectStatus:2,reason:'V46_GENERIC_REVISION_ID_CHANGED'});
 });
});

test('CLI compares actual occupied blocks, including replacement and cut, inside an inclusive edit box',()=>{
 const revised={...design,elements:[...design.elements,
  {id:'remove',shape:'box',mode:'cut',origin:[1,0,1],size:[1,1,1]},
  {id:'change',shape:'box',mode:'add',material:'glass',origin:[2,0,2],size:[1,1,1]},
  {id:'add',shape:'box',mode:'add',material:'wood',origin:[3,1,3],size:[1,1,1]}]};
 withInput(wire(response(revised),'stop'),(file,dir)=>{
  const previous=path.join(dir,'previous-only.json');
  fs.writeFileSync(previous,JSON.stringify(design));
  const base=[...args(file),'--previous-source',previous];
  const unconstrained=exercise(base,{expectStatus:0});
  assert.equal(unconstrained.revisionDelta.outsideChanges,null);
  assert.equal(unconstrained.revisionDelta.scopeChecked,false);
  const inScope=exercise([...base,'--edit-box','1,0,1:3,1,3'],{expectStatus:0});
  assert.equal(inScope.voxels,64);
  assert.deepEqual(inScope.revisionDelta,{previousSourceSha256:compileDesign(design).sourceSha256,
   counts:{added:1,removed:1,replaced:1,unchanged:62},sourceChanged:true,voxelChanged:true,
   scopeChecked:true,outsideChanges:0});
  const held=exercise([...base,'--edit-box','2,0,2:2,0,2'],{
   expectStatus:2,reason:'V46_GENERIC_REPLAY_OUTSIDE_EDIT_BOX'});
  assert.equal(held.revisionDelta.outsideChanges,2);
  assert.equal('sourceSha256' in held,false);
  assert.equal('geometrySha256' in held,false);
  assert.deepEqual(fs.readdirSync(dir).sort(),[path.basename(file),path.basename(previous)].sort());
 });
});

test('CLI requires scoped replay to keep original dimensions and physically legal box',()=>{
 const grown={...design,bounds:{...design.bounds,width:9}};
 withInput(wire(response(grown),'stop'),(file,dir)=>{
  const previous=path.join(dir,'previous-only.json');
  fs.writeFileSync(previous,JSON.stringify(design));
  const base=[...args(file),'--previous-source',previous];
  const bounds=base.indexOf('--bounds');
  assert.notEqual(bounds,-1);
  base[bounds+1]='12,12,12';
  const held=exercise([...base,'--edit-box','1,0,1:3,1,3'],{expectStatus:2,reason:'V46_GENERIC_REVISION_BOUNDS_CHANGED'});
  assert.equal('sourceSha256' in held,false);
  exercise([...base,'--edit-box','2,0,2:8,1,3'],{expectStatus:2,reason:'V46_GENERIC_REPLAY_EDIT_BOX'});
 });
});

test('CLI distinguishes a metadata-only revision from changed voxel geometry',()=>{
 const metadataOnly={...design,title:'Another title'};
 assert.notEqual(compileDesign(metadataOnly).geometrySha256,compileDesign(design).geometrySha256);
 withInput(wire(response(metadataOnly),'stop'),(file,dir)=>{
  const previous=path.join(dir,'previous.json');
  fs.writeFileSync(previous,JSON.stringify(design));
  const r=exercise([...args(file),'--previous-source',previous,'--edit-box','7,7,7:7,7,7'],
   {expectStatus:0});
  assert.equal(r.revisionDelta.sourceChanged,true);
  assert.equal(r.revisionDelta.voxelChanged,false);
  assert.deepEqual(r.revisionDelta.counts,{added:0,removed:0,replaced:0,unchanged:64});
  assert.equal(r.revisionDelta.outsideChanges,0);
 });
});

test('CLI edit box is explicit and never implies an omitted previous source or malformed coordinates',()=>{
 withInput(wire(response(design),'stop'),(file,dir)=>{
  const previous=path.join(dir,'previous.json');
  fs.writeFileSync(previous,JSON.stringify(design));
  exercise([...args(file),'--edit-box','0,0,0:1,1,1'],{expectStatus:64,reason:'REPLAY_USAGE'});
  const base=[...args(file),'--previous-source',previous];
  for(const box of ['0,0:1,1,1','0, 0,0:1,1,1','-1,0,0:1,1,1'])
   exercise([...base,'--edit-box',box],{expectStatus:64,reason:'REPLAY_USAGE'});
  for(const box of ['1,0,0:0,1,1','0,0,0:128,1,1','0,0,0:1,96,1'])
   exercise([...base,'--edit-box',box],{expectStatus:2,reason:'V46_GENERIC_REPLAY_EDIT_BOX'});
 });
});

test('CLI pins exact previous SOURCE bytes, separately from the B143 canonical hash',()=>{
 withInput(wire(response(design),'stop'),(file,dir)=>{
  const previous=path.join(dir,'previous.json'),raw=JSON.stringify(design,null,2)+'\n';
  fs.writeFileSync(previous,raw);
  const base=[...args(file),'--previous-source',previous];
  const pinned=[...base,'--previous-source-sha256',sha(raw).toUpperCase(),'--edit-box','0,0,0:7,7,7'];
  const good=exercise(pinned,{expectStatus:0});
  assert.equal(good.previousSourceFileSha256,sha(raw));
  assert.equal(good.previousSourcePinMatched,true);
  assert.equal(good.revisionDelta.previousSourceSha256,compileDesign(design).sourceSha256);
  fs.writeFileSync(previous,raw+'\n');
  const hold=exercise(pinned,{expectStatus:2,reason:'REPLAY_PREVIOUS_SOURCE_SHA256_MISMATCH'});
  assert.equal(hold.previousSourceFileSha256,sha(raw+'\n'));
  assert.equal(hold.previousSourcePinMatched,false);
  assert.equal('revisionDelta' in hold,false);
  assert.equal('sourceSha256' in hold,false);
  const unpinned=exercise(base,{expectStatus:0});
  assert.equal(unpinned.previousSourcePinMatched,null);
  assert.equal(unpinned.revisionDelta.previousSourceSha256,good.revisionDelta.previousSourceSha256);
  exercise([...args(file),'--previous-source-sha256',sha(raw)],{expectStatus:64,reason:'REPLAY_USAGE'});
  exercise([...base,'--previous-source-sha256','x'.repeat(64)],{expectStatus:64,reason:'REPLAY_USAGE'});
 });
});


test('CLI rejects an ambiguous previous SOURCE even when its bytes match the supplied pin',()=>{
 withInput(wire(response(design),'stop'),(file,dir)=>{
  const previous=path.join(dir,'previous-only.json');
  const raw='{"id":"ambiguous-id",'+JSON.stringify(design).slice(1);
  fs.writeFileSync(previous,raw);
  const hash=createHash('sha256').update(raw).digest('hex');
  const held=exercise([...args(file),'--previous-source',previous,'--previous-source-sha256',hash],
    {expectStatus:2,reason:'REPLAY_PREVIOUS_SOURCE_FILE'});
  assert.equal('sourceSha256' in held,false);
 });
});

test('settled replay requires both independent pins and refuses raw-mode overrides',()=>{
 const dir='secret-artifact-path',pin='a'.repeat(64);
 const complete=['--settled-run',dir,'--receipt-sha256',pin,'--request-sha256',pin];
 for(const invalid of [complete.slice(0,4),complete.slice(0,2),
  complete.map(val=>val===pin?'bad':val),
  [...complete,'--bounds','8,8,8'],
  [...complete,'--envelope','secret-artifact-path.json'],
  [...complete,'--receipt-sha256',pin]]){
  exercise(invalid,{expectStatus:64,reason:'REPLAY_USAGE'});
 }
});

test('settled replay proves exact pinned predecessor across create, scoped edit, and reverse edit',async()=>{
 const {emitStudioRunHandoff,reviewStudioRunForHandoff,summarizeR125StudioRun}=
  await import('../scripts/r125-local-architecture-plan-owned.mjs');
 const {replayGenericReviewResponse}=await import('../source/ai/v46-generic-review.mjs');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mab-offline-lineage-'));
 const clean=()=>fs.rmSync(dir,{recursive:true,force:true});
 const editBox={min:[0,0,0],max:[2,2,2]};
 const revised={...design,elements:[...design.elements,
  {id:'accent',shape:'box',mode:'add',material:'glass',origin:[1,1,1],size:[1,1,1]}]};
 const capture=(name,next,previous=null,scoped=true)=>{
  const folder=path.join(dir,'secret-artifact-path-'+name);fs.mkdirSync(folder);
  const model='qwen3:14b',brief='synthetic offline '+name,requestSha256=sha('independently approved '+name);
  const boundsLimit={width:8,height:8,depth:8};
  const request={schema:'mab-generic-review-request-v1',mode:previous?'revision':'creation',outDir:folder,
   model,briefSha256:sha(brief),requestSha256,headSha:'a'.repeat(40),effectiveBoundsLimit:boundsLimit};
  const output=response(next),envelope=wire(output,'stop');
  const {scene,revisionDelta}=replayGenericReviewResponse(output,{finishReason:'stop',boundsLimit,
   previousDesign:previous,editBox:previous&&scoped?editBox:null});
  let additional={};
  if(previous){
   const before=compileDesign(previous);
   Object.assign(request,{...(scoped?{editBox}:{}),previousSourceSha256:before.sourceSha256,previousGeometrySha256:before.geometrySha256});
   additional={generationMode:'revision',...(scoped?{editBox,revisionDelta}:{}),
    previousSourceSha256:before.sourceSha256,previousGeometrySha256:before.geometrySha256};
  }
  const report={schema:'mab-generic-review-run-v1',status:'SOURCE_READY_REVIEW_ONLY',sourceVerified:true,model,
   requestSha256:request.briefSha256,dispatchedRequestSha256:requestSha256,
   sourceSha256:scene.sourceSha256,geometrySha256:scene.geometrySha256,voxels:scene.stats.voxels,
   worldContacts:0,worldWrites:0,constructionApproved:false,executionAllowed:false,
   artStatus:'NOT_REVIEWED',BuildPlan:{operations:[]},...additional};
  const usage={schema:'r125-bounded-response-usage-v1',requestSha256,responseSha256:sha(envelope),allow:true,finishReason:'stop'};
  const files={'RUN_REPORT.json':JSON.stringify(report),'REQUEST_ORIGINAL.txt':brief,
   'B143_SOURCE_REVIEW_ONLY.json':JSON.stringify(next),'MODEL_RESPONSE_ORIGINAL.txt':output,
   'BOUNDED_PROVIDER_RESPONSE_ORIGINAL.json':envelope,'BOUNDED_RESPONSE_USAGE.json':JSON.stringify(usage),
   ...(previous?{'PREVIOUS_SOURCE.json':JSON.stringify(previous)}:{})};
  for(const [file,body] of Object.entries(files))fs.writeFileSync(path.join(folder,file),body);
  const lifecycle={...report,resourceMode:'BOUNDED_REAL_REQUEST_TRIAL',modelPostCount:1,
   loadedModelObserved:true,unloadConfirmed:true,ownedServiceStopConfirmed:true,monitorStopConfirmed:true,
   boundedResponseUsageEvidence:usage};
  const settled=reviewStudioRunForHandoff(request,lifecycle,folder);
  const lines=[];
  const receipt=emitStudioRunHandoff(folder,{...summarizeR125StudioRun(request,settled,folder,true),
   resourceMode:lifecycle.resourceMode},true,line=>lines.push(JSON.parse(line)));
  assert.equal(receipt.status,'SOURCE_READY_REVIEW_ONLY',JSON.stringify(receipt));
  assert.equal(lines.length,2);
  const pin=lines[0];
  return {folder,pin,scene,opts:(prefix='')=>['--'+prefix+'settled-run',folder,
   '--'+prefix+'receipt-sha256',pin.receiptSha256,'--'+prefix+'request-sha256',pin.requestSha256]};
 };
 try{
  const base=capture('base',design),edit=capture('edit',revised,design);
  const undo=capture('undo',design,revised);
  const unrelated=capture('unrelated',{...design,title:'SECRET_FIXTURE_TITLE changed title'});
  assert.deepEqual(unrelated.scene.primitives,base.scene.primitives);
  assert.notEqual(unrelated.scene.sourceSha256,base.scene.sourceSha256);
  const lineage=(current,prior)=>[...current.opts(),...prior.opts('prior-')];
  const ownerCapture=path.join(dir,'capture-from-owner.json');
  const priorOwnerCapture=path.join(dir,'capture-from-prior-owner.json');
  fs.writeFileSync(ownerCapture,JSON.stringify(edit.pin));
  fs.writeFileSync(priorOwnerCapture,JSON.stringify(base.pin));
  const separate=['--settled-run',edit.folder,'--owner-pin',ownerCapture,
    '--request-sha256',edit.pin.requestSha256,'--prior-settled-run',base.folder,
    '--prior-owner-pin',priorOwnerCapture,'--prior-request-sha256',base.pin.requestSha256];
  const outputFromPin=path.join(dir,'source-by-owner-pin.json');
  const viaPins=exercise([...separate,'--output-source',outputFromPin],{expectStatus:0});
  assert.equal(viaPins.geometrySha256,edit.scene.geometrySha256);
  assert.equal(viaPins.verifiedPrior.receiptSha256,base.pin.receiptSha256);
  assert.equal(viaPins.outputSourceFileSha256,sha(fs.readFileSync(outputFromPin)));
  const nearby=path.join(edit.folder,'untrusted-capture.json');
  fs.writeFileSync(nearby,JSON.stringify(edit.pin));
  const newSource=path.join(dir,'must-stay-absent.json');
  for(const [file,expected,reason] of [
    [nearby,edit.pin.requestSha256,'REPLAY_OWNER_PIN_FILE'],
    [priorOwnerCapture,edit.pin.requestSha256,'REPLAY_OWNER_PIN_MISMATCH'],
    [ownerCapture,'9'.repeat(64),'REPLAY_OWNER_PIN_MISMATCH']
  ]){
   const x=separate.map((value,i)=>i===3?file:i===5?expected:value);
   exercise([...x,'--output-source',newSource],{expectStatus:2,reason});
   assert.equal(fs.existsSync(newSource),false);
  }
  exercise([...separate,'--receipt-sha256',edit.pin.receiptSha256],{expectStatus:64,reason:'REPLAY_USAGE'});
  const one=exercise(lineage(edit,base),{expectStatus:0});
  assert.equal(one.verifiedPrior.receiptSha256,base.pin.receiptSha256);
  assert.equal(one.previousSourceSha256,base.scene.sourceSha256);
  assert.equal(one.sourceSha256,edit.scene.sourceSha256);
  assert.equal(one.revisionDelta.counts.added,1);

  const exported=path.join(dir,'standalone-review.json');
  const put=(argv,file=exported)=>[...argv,'--output-source',file];
  const wrong=exercise(put(lineage(edit,unrelated)),{expectStatus:2,reason:'REPLAY_SETTLED_LINEAGE_MISMATCH'});
  assert.equal(Object.hasOwn(wrong,'sourceExported'),false);
  assert.equal(fs.existsSync(exported),false);
  const original=fs.readFileSync(path.join(edit.folder,'B143_SOURCE_REVIEW_ONLY.json'));
  const copied=exercise(put(lineage(edit,base)),{expectStatus:0});
  const bytes=fs.readFileSync(exported);
  assert.equal(copied.sourceExported,true);
  assert.equal(copied.outputSourceFileSha256,sha(bytes));
  const review=compileDesign(JSON.parse(bytes));
  assert.equal(review.sourceSha256,edit.scene.sourceSha256);
  assert.equal(review.geometrySha256,edit.scene.geometrySha256);
  assert.deepEqual(fs.readFileSync(path.join(edit.folder,'B143_SOURCE_REVIEW_ONLY.json')),original);
  exercise(put(lineage(edit,base)),{expectStatus:2,reason:'REPLAY_OUTPUT_SOURCE_FILE'});
  assert.deepEqual(fs.readFileSync(exported),bytes);
  exercise(put(base.opts(),path.join(dir,'bounded_owned_result.json')),{expectStatus:64,reason:'REPLAY_USAGE'});
  exercise(put(base.opts(),path.join(dir,'note:review.json')),{expectStatus:64,reason:'REPLAY_USAGE'});
  const standalone=path.join(dir,'base-review.json');
  assert.equal(exercise(put(base.opts(),standalone),{expectStatus:0}).sourceExported,true);
  assert.equal(compileDesign(JSON.parse(fs.readFileSync(standalone))).sourceSha256,base.scene.sourceSha256);

  const back=exercise(lineage(undo,edit),{expectStatus:0});
  assert.equal(back.verifiedPrior.sourceSha256,edit.scene.sourceSha256);
  assert.equal(back.sourceSha256,base.scene.sourceSha256);
  assert.equal(back.revisionDelta.counts.removed,1);
  // Exact design linkage is not chronology. Any independently pinned
  // restoration of the identical canonical SOURCE verifies the same base.
  const restoredBase=exercise(lineage(edit,undo),{expectStatus:0});
  assert.equal(restoredBase.verifiedPrior.receiptSha256,undo.pin.receiptSha256);
  for(const wrongPrior of [unrelated,edit]){
   const held=exercise(lineage(edit,wrongPrior),{expectStatus:2,reason:'REPLAY_SETTLED_LINEAGE_MISMATCH'});
   assert.equal(Object.hasOwn(held,'sourceSha256'),false);
   assert.equal(Object.hasOwn(held,'verifiedPrior'),false);
  }
  exercise(lineage(base,edit),{expectStatus:2,reason:'REPLAY_SETTLED_LINEAGE_NOT_REVISION'});
  // A valid unscoped run can be replayed and linked, but must never invent
  // a claim that the saved records had a verified edit scope.
  const unscoped=capture('unscoped',revised,design,false);
  const plain=exercise(lineage(unscoped,base),{expectStatus:0});
  assert.equal(plain.revisionDelta.scopeChecked,false);
  assert.equal(plain.revisionDelta.outsideChanges,null);
  assert.equal(plain.revisionDelta.counts.added,1);
  for(const fakeScope of [{editBox:null},{revisionDelta:plain.revisionDelta},{editBox:null,
   revisionDelta:{...plain.revisionDelta,scopeChecked:true,outsideChanges:0}}]){
   const altered=capture('malformed-'+Object.keys(fakeScope).join('-'),revised,design,false);
   const reportPath=path.join(altered.folder,'RUN_REPORT.json');
   const receiptPath=path.join(altered.folder,'BOUNDED_OWNED_RESULT.json');
   const reportText=JSON.stringify({...JSON.parse(fs.readFileSync(reportPath,'utf8')),...fakeScope});
   fs.writeFileSync(reportPath,reportText);
   const receipt={...JSON.parse(fs.readFileSync(receiptPath,'utf8')),...fakeScope};
   receipt.boundedReplayEvidence.artifacts['RUN_REPORT.json']=sha(reportText);
   const receiptText=JSON.stringify(receipt);
   fs.writeFileSync(receiptPath,receiptText);
   // This pin represents an independent capture of a malformed producer
   // result, not an attempt to pass a changed file under the original pin.
   const argv=lineage(altered,base);
   argv[3]=sha(receiptText);
   const held=exercise(argv,{expectStatus:2,reason:'REPLAY_SETTLED_ARTIFACT_MISMATCH'});
   assert.equal(Object.hasOwn(held,'verifiedPrior'),false);
   assert.equal(Object.hasOwn(held,'revisionDelta'),false);
  }
  exercise([...edit.opts(),'--prior-settled-run',base.folder],{expectStatus:64,reason:'REPLAY_USAGE'});
  const wrongPin=lineage(edit,base);wrongPin[9]='0'.repeat(64);
  const pinHold=exercise(wrongPin,{expectStatus:2,reason:'REPLAY_SETTLED_RECEIPT_SHA256_MISMATCH'});
  assert.deepEqual(pinHold.diagnostic,{run:'prior',stage:'receipt-pin',artifact:'BOUNDED_OWNED_RESULT.json'});
  const approvalMismatch=[...edit.opts()];approvalMismatch[5]='0'.repeat(64);
  const approvalHold=exercise(approvalMismatch,{expectStatus:2,reason:'REPLAY_SETTLED_REQUEST_SHA256_MISMATCH'});
  assert.deepEqual(approvalHold.diagnostic,{run:'current',stage:'request-pin'});
  // Verify that a failed prior-artifact check withholds current-run success.
  fs.appendFileSync(path.join(base.folder,'RUN_REPORT.json'),' ');
  const priorHold=exercise(lineage(edit,base),{expectStatus:2,reason:'REPLAY_SETTLED_ARTIFACT_MISMATCH'});
  assert.deepEqual(priorHold.diagnostic,{run:'prior',stage:'artifact-pin',artifact:'RUN_REPORT.json'});
  assert.equal(Object.hasOwn(priorHold,'sourceSha256'),false);
  fs.unlinkSync(path.join(edit.folder,'MODEL_RESPONSE_ORIGINAL.txt'));
  const bodyHold=exercise(edit.opts(),{expectStatus:2,reason:'REPLAY_SETTLED_ARTIFACT_MISMATCH'});
  assert.deepEqual(bodyHold.diagnostic,{run:'current',stage:'artifact-file',artifact:'MODEL_RESPONSE_ORIGINAL.txt'});
 }finally{clean();}
});

test('Windows UTF-8 BOM does not lose a scoped raw replay or change byte pins',()=>{
 const stamp=Buffer.from([0xef,0xbb,0xbf]);
 const priorBody=Buffer.from(JSON.stringify(design));
 const priorBytes=Buffer.concat([stamp,priorBody]);
 const revised={...design,elements:[...design.elements,
  {id:'accent',shape:'box',mode:'add',material:'glass',origin:[0,0,0],size:[1,1,1]}]};
 const raw=response(revised),envBytes=Buffer.concat([stamp,Buffer.from(wire(raw,'stop'))]);
 withInput(envBytes,(file,dir)=>{
  const prior=path.join(dir,'previous.json');
  fs.writeFileSync(prior,priorBytes);
  const flags=[...args(file),'--previous-source',prior,'--edit-box','0,0,0:0,0,0'];
  const r=exercise([...flags,'--previous-source-sha256',sha(priorBytes)],{expectStatus:0});
  assert.equal(r.envelopeSha256,sha(envBytes));
  assert.equal(r.previousSourceFileSha256,sha(priorBytes));
  assert.equal(r.previousSourcePinMatched,true);
  assert.equal(r.responseSha256,sha(raw));
  assert.equal(r.sourceSha256,compileDesign(revised).sourceSha256);
  assert.equal(r.revisionDelta.counts.replaced,1);
  assert.equal(r.revisionDelta.outsideChanges,0);
  exercise([...flags,'--previous-source-sha256',sha(priorBody)],{expectStatus:2,reason:'REPLAY_PREVIOUS_SOURCE_SHA256_MISMATCH'});
  assert.deepEqual(fs.readFileSync(prior),priorBytes);
 });
 withInput(Buffer.concat([stamp,stamp,Buffer.from(wire(raw,'stop'))]),
  file=>exercise(args(file),{expectStatus:2,reason:'REPLAY_ENVELOPE_FILE'}));
 withInput(Buffer.concat([stamp,Buffer.from(wire('\ufeff'+raw,'stop'))]),
  file=>exercise(args(file),{expectStatus:2,reason:'B198A_MODEL_RESPONSE_NOT_JSON'}));
});

test('a pinned Japanese scoped replay exports only standalone review SOURCE with exact compiled identity',()=>{
 const base={...design,title:'入江の見晴台'};
 const revised={...base,elements:[...base.elements,{id:'cap',shape:'box',mode:'add',
  material:'glass',origin:[1,1,1],size:[1,1,1]}]};
 const envelope=wire(response(revised),'stop');
 withInput(envelope,(file,dir)=>{
  const original=JSON.stringify(base);
  const prior=path.join(dir,'original.json'),output=path.join(dir,'未承認案.json');
  fs.writeFileSync(prior,original);
  const argv=[...args(file),'--edit-box','1,1,1:1,1,1','--previous-source',prior,
   '--previous-source-sha256',sha(original),'--envelope-sha256',sha(envelope),'--output-source',output];
  const result=exercise(argv,{expectStatus:0});
  assert.equal(result.sourceExported,true);
  assert.equal(result.revisionDelta.counts.added,1);
  const exported=fs.readFileSync(output,'utf8');
  assert.equal(result.outputSourceFileSha256,sha(exported));
  const source=JSON.parse(exported);
  assert.deepEqual(source,revised);
  const verified=compileDesign(source);
  assert.equal(result.sourceSha256,verified.sourceSha256);
  assert.equal(result.geometrySha256,verified.geometrySha256);
  assert.deepEqual(fs.readdirSync(dir).sort(),[path.basename(file),path.basename(prior),path.basename(output)].sort());
  exercise(argv,{expectStatus:2,reason:'REPLAY_OUTPUT_SOURCE_FILE'});
  assert.equal(fs.readFileSync(output,'utf8'),exported);
  assert.equal(fs.readFileSync(prior,'utf8'),original);
 });
});

test('a raw export cannot bypass required pins, full completion or scoped voxel checks',()=>{
 for(const [finish,wrongPin,expected,code] of [
  ['stop',true,'REPLAY_ENVELOPE_SHA256_MISMATCH',2],
  ['length',false,'V46_GENERIC_REPLAY_NOT_COMPLETE',2],
  ['stop',false,'V46_GENERIC_REPLAY_OUTSIDE_EDIT_BOX',2],
 ]){
  const revised={...design,elements:[{...design.elements[0],material:'wood'}]};
  const envelope=wire(response(revised),finish);
  withInput(envelope,(file,dir)=>{
   const original=JSON.stringify(design);
   const prior=path.join(dir,'original.json'),output=path.join(dir,'review.json');
   fs.writeFileSync(prior,original);
   const argv=[...args(file),'--previous-source',prior,'--edit-box','1,1,1:1,1,1','--output-source',output];
   const envelopePin=['--envelope-sha256',wrongPin?'1'.repeat(64):sha(envelope)];
   exercise([...argv,...envelopePin],{expectStatus:64,reason:'REPLAY_USAGE'});
   exercise([...argv,...envelopePin,'--previous-source-sha256',sha(original)],{expectStatus:code,reason:expected});
   assert.equal(fs.existsSync(output),false);
   assert.equal(fs.readdirSync(dir).length,2);
  });
 }
});


test('standalone SOURCE is never written under the Studio owned receipt name',()=>{
 const envelope=wire(response(design),'stop');
 withInput(envelope,(file,dir)=>{
  for(const name of ['BOUNDED_OWNED_RESULT.json','bounded_owned_result.JSON']){
   const output=path.join(dir,name);
   exercise([...args(file),'--envelope-sha256',sha(envelope),'--output-source',output],
    {expectStatus:64,reason:'REPLAY_USAGE'});
   assert.equal(fs.existsSync(output),false);
  }
 });
});
