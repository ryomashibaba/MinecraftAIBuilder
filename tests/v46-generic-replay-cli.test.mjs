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
