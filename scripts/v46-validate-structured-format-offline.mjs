// Offline cross-check with the llama.cpp schema converter and character
// validator supplied by the caller. No server, tokenizer or model is loaded.
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {SCHEMA,compileDesign} from '../source/ai/b143-building-dsl.mjs';
import {replayGenericReviewResponse,inspectScopedGenericRevision} from '../source/ai/v46-generic-review.mjs';
import {prepareGenericStructuredFormatCandidate} from '../source/ai/v46-generic-structured-format-candidate.mjs';

const [converter,validator,thinkingWrapper]=process.argv.slice(2);
if(!converter||!validator)throw Error('Usage: node v46-validate-structured-format-offline.mjs CONVERTER GBNF_VALIDATOR [OLLAMA_THINKING_WRAPPER]');
const bounds={width:40,height:24,depth:40};
const prepareSchema=async (cap,revision={})=>{
 const draft=await prepareGenericStructuredFormatCandidate({model:'qwen3:14b',
  prompt:'試験用の湖畔施設。案に入る実寸を検証する。',boundsLimit:cap,
  endpoint:'http://127.0.0.1:11435/v1/chat/completions',maxOutputTokens:4096,...revision});
 assert.equal(draft.dispatchAllowed,false);
 assert.equal(draft.modelPostCount,0);
 const payload=JSON.parse(draft.body);
 assert.equal(payload.response_format.type,'json_schema');
 return payload.response_format.json_schema.schema;
};
const source={design:{schema:SCHEMA,id:'format-fixture',title:'湖畔の試験',brief:'Synthetic Japanese fixture.',
 bounds,elements:[
  {id:'floor',shape:'box',mode:'add',material:'wood',origin:[0,0,0],size:[16,1,16]},
  {id:'cut',shape:'box',mode:'cut',origin:[2,1,2],size:[2,3,1]},
  {id:'stairs',shape:'staircase',mode:'add',material:'wood',origin:[8,0,12],axis:'z',direction:1,width:4,steps:2,treadDepth:2}
 ],designOnly:true},explanation:'境界の検証用',assumptions:[]};
const clone=structuredClone;
const cutMaterial=clone(source),stairY=clone(source),high=clone(source),beam=clone(source),smaller=clone(source);
const {origin,size}=cutMaterial.design.elements[1];
cutMaterial.design.elements[1]={id:'cut',shape:'box',mode:'cut',material:'wood',origin,size};
stairY.design.elements[2].axis='y';
high.design.bounds.height=25;
beam.design.elements.push({id:'out',shape:'beam',mode:'add',material:'wood',start:[5,0,5],end:[5,5,10],thickness:2});
smaller.design.bounds.height=8;
smaller.design.elements.push({id:'out',shape:'beam',mode:'add',material:'wood',start:[5,5,5],end:[5,7,10],thickness:2});
assert(compileDesign(source.design).stats.voxels>0);
assert.throws(()=>compileDesign(cutMaterial.design),/B143_MATERIAL/);
assert.throws(()=>compileDesign(stairY.design),/B143_STAIRCASE_FIELDS/);
assert.throws(()=>compileDesign(beam.design),/B143_OUTSIDE_LOCAL_BOUNDS/);
assert.throws(()=>compileDesign(smaller.design),/B143_OUTSIDE_LOCAL_BOUNDS/);

// These tuples were accepted by the previous grammar even though no
// choice of design.bounds within the requested maximum can make them fit.
const impossible=[
 ['boxWidth',{shape:'box',origin:[0,0,0],size:[41,1,1]}],
 ['ellipsoidCenter',{shape:'ellipsoid',center:[5,0,5],radii:[1,1,1]}],
 ['ellipsoidRadius',{shape:'ellipsoid',center:[10,12,10],radii:[1,12,1]}],
 ['cylinderRadius',{shape:'cylinder',origin:[4,12,10],axis:'x',radius:12,length:1}],
 ['cylinderLength',{shape:'cylinder',origin:[10,0,10],axis:'y',radius:2,length:25}],
 ['torusCenter',{shape:'torus',center:[3,5,7],axis:'y',majorRadius:3,tubeRadius:1}],
 ['stairsTop',{shape:'staircase',origin:[7,23,7],axis:'z',direction:1,width:2,steps:2,treadDepth:1}],
 ['stairsBackwardEdge',{shape:'staircase',origin:[0,0,7],axis:'x',direction:-1,width:2,steps:2,treadDepth:1}]
].map(([name,shape])=>{
 const fixture=clone(source);
 fixture.design.elements.push({id:'invalid',shape:shape.shape,mode:'add',material:'wood',
  ...Object.fromEntries(Object.entries(shape).filter(([key])=>key!=='shape'))});
 assert.throws(()=>compileDesign(fixture.design),/B143_OUTSIDE_LOCAL_BOUNDS/,name);
 return [name,fixture,false];
});

// Every supported shape/mode combination gets an admissible fixture. This
// guards against a narrowing grammar silently losing a valid V11 feature.
const fixtureForms={
 box:{origin:[3,1,3],size:[6,6,6]},
 ellipsoid:{center:[9,7,9],radii:[3,3,3]},
 cylinder:{origin:[9,3,9],axis:'y',radius:3,length:5},
 torus:{center:[12,7,12],axis:'y',majorRadius:4,tubeRadius:1},
 staircase:{origin:[7,1,7],axis:'x',direction:-1,width:2,steps:2,treadDepth:2}
};
const compiledVariants=Object.entries(fixtureForms).flatMap(([shape,fields])=>
 (shape==='staircase'?['add']:['add','cut']).map(mode=>({shape,mode,fields})));
for(const thickness of [1,2,3]){
 for(const mode of ['add','cut'])compiledVariants.push({shape:'beam',mode,
  fields:{start:[6,6,6],end:[10,7,6],thickness}});
}
const allVariants=compiledVariants.map(({shape,mode,fields},i)=>{
 const fixture=clone(source);
 const extra=shape==='box'&&mode==='add'?{shell:1,repeat:{count:2,offset:[6,0,0]}}:{};
 fixture.design.elements.push({id:'fixture'+i,shape,mode,
  ...(mode==='add'?{material:'glass'}:{}),...fields,...extra});
 assert(compileDesign(fixture.design).stats.voxels>0,shape+':'+mode);
 return [shape+':'+mode+':'+i,fixture,true];
});
const repeatCases=[
 ['repeatZero',[0,0,0],2,false, [3,2,3]],
 ['repeatXTooFar',[40,0,0],2,false,[0,2,3]],
 ['repeatZNegativeTooFar',[0,0,-40],2,false,[1,2,39]],
 ['repeatCountTimesOffset',[0,6,0],5,false,[1,0,3]],
 ['repeatYTripleAtEdge',[0,11,0],3,true,[1,0,3]],
 ['repeatNegativeXAndZ',[-13,0,-13],4,true,[39,2,39]],
 ['repeatMaxCount',[1,0,0],32,true,[0,2,3]],
].map(([name,offset,count,expected,origin],i)=>{
 const fixture=clone(source);
 fixture.design.elements.push({id:'repeat'+i,shape:'box',mode:'add',material:'glass',
  origin,size:[1,1,1],repeat:{count,offset}});
 if(expected)assert(compileDesign(fixture.design).stats.voxels>0,name);
 else assert.throws(()=>compileDesign(fixture.design),/B143_(REPEAT_FIELDS|OUTSIDE_LOCAL_BOUNDS)/,name);
 return [name,fixture,expected];
});
// Exercise each new torus dependency against the unchanged compiler as
// well as the actual schema converter and input grammar validator below.
const torusCases=[
 ['legal-thick-ring',{center:[8,3,8]},true],
 ['legal-hollow-ring',{shell:2},true],
 ['collapsed-hole',{majorRadius:4},false,'TORUS_COORD'],
 ['transverse-center-below-tube-floor',{center:[7,6,12]},false,'OUTSIDE_LOCAL_BOUNDS'],
 ['axis-center-below-tube-floor',{center:[12,2,12]},false,'OUTSIDE_LOCAL_BOUNDS'],
 ['shell-fills-tube',{shell:3},false,'SHELL_TOO_THICK'],
 ['major-too-large-for-tube',{majorRadius:17,center:[19,6,19]},false,'OUTSIDE_LOCAL_BOUNDS'],
 ['legal-largest-major-for-tube',{majorRadius:16,center:[19,6,19]},true]
].map(([name,changes,expected,code])=>{
 const fixture=clone(source);
 fixture.design.elements.push({id:'ring',shape:'torus',mode:'add',material:'wood',
  center:[12,6,12],axis:'y',majorRadius:5,tubeRadius:3,...changes});
 if(expected)assert(compileDesign(fixture.design).stats.voxels>0,name);
 else assert.throws(()=>compileDesign(fixture.design),new RegExp('B143_'+code),name);
 return [name,fixture,expected];
});
const hollowCases=[
 ['box-hollow-boundary',{shape:'box',origin:[35,19,35],size:[5,5,5]},true],
 ['box-shell-filled',{shape:'box',origin:[35,19,35],size:[5,4,5]},false],
 ['ellipsoid-hollow-boundary',{shape:'ellipsoid',center:[3,20,36],radii:[3,3,3]},true],
 ['ellipsoid-shell-filled',{shape:'ellipsoid',center:[3,20,36],radii:[3,2,3]},false],
 ...['x','y','z'].flatMap(axis=>[
  ['cylinder-hollow-boundary-'+axis,{shape:'cylinder',origin:[3,3,3],axis,radius:3,length:4},true],
  ['cylinder-shell-filled-'+axis,{shape:'cylinder',origin:[3,3,3],axis,radius:2,length:4},false],
 ])
].map(([name,fields,expected])=>{
 const fixture=clone(source);
 fixture.design.elements.push({id:'shellProbe',shape:fields.shape,mode:'add',material:'glass',
  ...Object.fromEntries(Object.entries(fields).filter(([key])=>key!=='shape')),shell:2});
 if(expected)assert(compileDesign(fixture.design).stats.voxels>0,name);
 else assert.throws(()=>compileDesign(fixture.design),/B143_SHELL_TOO_THICK/,name);
 return [name,fixture,expected];
});
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'mab-b143-grammar-'));
const grammarFile=path.join(directory,'format.gbnf');
const fixtureFile=path.join(directory,'fixture.json');
const invoke=(binary,args,input)=>spawnSync(binary,args,{input,encoding:'utf8',timeout:15000,maxBuffer:1024*1024});
try {
 const makeGrammar=async (cap,revision)=>{
  const compiled=invoke(converter,[],JSON.stringify(await prepareSchema(cap,revision)));
  assert.equal(compiled.status,0,compiled.stderr);
  assert.match(compiled.stdout,/^root\s*::=/m);
  fs.writeFileSync(grammarFile,compiled.stdout);
  return Buffer.byteLength(compiled.stdout);
 };
 const grammarBytes=await makeGrammar(bounds);
 assert.ok(grammarBytes<=165000,`40×24×40 grammar grew to ${grammarBytes} bytes`);
 const checks=[
   ['legal',source,true],['cutMaterial',cutMaterial,false],['stairY',stairY,false],
   ['requestedHeight',high,false],['groundBeamBoundary',beam,false],['dynamicBeamBoundary',smaller,true],
   ...allVariants,...impossible,...repeatCases,...torusCases,...hollowCases
 ];
 const accepts=([name,fixture,expected])=>{
  fs.writeFileSync(fixtureFile,JSON.stringify(fixture));
  const validated=invoke(validator,[grammarFile,fixtureFile]);
  assert.equal(validated.status,0,name);
  // The upstream utility exits zero for both valid and invalid documents.
  assert.match(validated.stdout,expected?/^Input string is valid according to the grammar\./m:
   /^Input string is invalid according to the grammar\./m,name);
 };
 checks.forEach(accepts);
 // An optional caller-supplied wrapper is the upstream Ollama character
 // grammar function, not an Ollama server, parser or tokenizer. Exercise
 // the wrapper on real candidate grammar without making any HTTP requests.
 let thinkingFraming=null;
 if(thinkingWrapper){
  const plain=fs.readFileSync(grammarFile,'utf8');
  const close='</think>';
  const wrapped=invoke(thinkingWrapper,[close],plain);
  assert.equal(wrapped.status,0,wrapped.stderr);
  assert.match(wrapped.stdout,/^root\s*::=/m);
  fs.writeFileSync(grammarFile,wrapped.stdout);
  const json=JSON.stringify(source), reasoning='窓の配置と通路を別々に確認した。';
  const fixtures=[
   ['complete',reasoning+close+json,true],
   ['thought-only',reasoning,true],
   ['truncated-json',reasoning+close+json.slice(0,-1),false],
   ['illegal-cut-material',reasoning+close+JSON.stringify(cutMaterial),false],
   ['invalid-leading-whitespace',reasoning+close+'\n\n'+json,false],
  ];
  for(const [name,body,expected] of fixtures){
   fs.writeFileSync(fixtureFile,body);
   const checked=invoke(validator,[grammarFile,fixtureFile]);
   assert.equal(checked.status,0,name);
   assert.match(checked.stdout,expected?/^Input string is valid according to the grammar\./m:
    /^Input string is invalid according to the grammar\./m,name);
  }
  // A character-valid thought is not an accepted completed SOURCE answer.
  const args={boundsLimit:bounds};
  assert.equal(replayGenericReviewResponse(json,{...args,finishReason:'stop'}).reviewOnly,true);
  assert.throws(()=>replayGenericReviewResponse(reasoning,{...args,finishReason:'stop'}),/B198A_MODEL_RESPONSE_NOT_JSON/);
  assert.throws(()=>replayGenericReviewResponse(json,{...args,finishReason:'length'}),/V46_GENERIC_REPLAY_NOT_COMPLETE/);
  fs.writeFileSync(grammarFile,plain);
  thinkingFraming={bytes:Buffer.byteLength(wrapped.stdout),checked:fixtures.length,doesNotProveTokenizerOrRuntime:true};
 }

 // A minimum 8-cell envelope can still fit 8 translated copies of one
 // cell, but permits no nonzero placement when nine copies are requested.
 const minEnvelope={width:8,height:8,depth:8};
 const minimumStairChecks=[];
 for(const axis of ['x','z'])for(const direction of [1,-1])for(const treadDepth of [1,2,3]){
  const along=axis==='x'?0:2,across=along===0?2:0;
  const origin=[0,6,0];
  origin[along]=direction===1?8-2*treadDepth:2*treadDepth-1;
  origin[across]=6;
  const fixture=clone(source);
  fixture.design.bounds=minEnvelope;
  fixture.design.elements=[
   {id:'edgeStairs',shape:'staircase',mode:'add',material:'wood',
    origin,axis,direction,width:2,steps:2,treadDepth}
  ];
  const impossibleOrigin=clone(fixture);
  impossibleOrigin.design.elements[0].origin[along]+=direction;
  const maxFlight=clone(fixture);
  maxFlight.design.elements[0].origin[along]=direction===1?0:7;
  maxFlight.design.elements[0].origin[1]=0;
  maxFlight.design.elements[0].steps=Math.floor(8/treadDepth);
  const impossibleCount=clone(maxFlight);
  impossibleCount.design.elements[0].steps++;
  const prefix=axis+'-'+direction+'-'+treadDepth;
  for(const [label,row,expected] of [
   ['edge-origin',fixture,true],['one-past-edge',impossibleOrigin,false],
   ['max-flight',maxFlight,true],['one-step-over',impossibleCount,false]
  ]){
   if(expected)assert(compileDesign(row.design).stats.voxels>0,prefix+'-'+label);
   else assert.throws(()=>compileDesign(row.design),/B143_OUTSIDE_LOCAL_BOUNDS/,prefix+'-'+label);
   minimumStairChecks.push([prefix+'-'+label,row,expected]);
  }
 }
 const minRepeat=clone(source);
 minRepeat.design.bounds=minEnvelope;
 minRepeat.design.elements=[{
  id:'repeatprobe',shape:'box',mode:'add',material:'wood',origin:[0,0,0],
  size:[1,1,1],repeat:{count:8,offset:[0,0,1]}
 }];
 const tooMany=clone(minRepeat);
 tooMany.design.elements[0].repeat.count=9;
 assert.equal(compileDesign(minRepeat.design).stats.voxels,8);
 assert.throws(()=>compileDesign(tooMany.design),/B143_OUTSIDE_LOCAL_BOUNDS/);
 const minimumBytes=await makeGrammar(minEnvelope);
 assert.ok(minimumBytes<=74000,`8×8×8 grammar grew to ${minimumBytes} bytes`);
 minimumStairChecks.forEach(accepts);
 accepts(['minimum-legal-repeat',minRepeat,true]);
 accepts(['minimum-impossible-repeat-count',tooMany,false]);
 const beamRepeatChecks=[];
 for(const axis of [0,1,2])for(const sign of [1,-1])for(const beyond of [false,true]){
  const fixture=clone(source);
  fixture.design.bounds=minEnvelope;
  const start=[2,2,2],offset=[0,0,0];
  start[axis]=sign===1?1:6;
  const end=start.slice();end[(axis+1)%3]++;
  offset[axis]=sign*(beyond?6:5);
  fixture.design.elements=[{id:'beam',shape:'beam',mode:'add',material:'wood',
   start,end,thickness:1,repeat:{count:2,offset}}];
  if(beyond)assert.throws(()=>compileDesign(fixture.design),/B143_OUTSIDE_LOCAL_BOUNDS/);
  else assert(compileDesign(fixture.design).stats.voxels>0);
  beamRepeatChecks.push(['minimum-repeat-beam-'+axis+'-'+sign+'-'+beyond,fixture,!beyond]);
 }
 beamRepeatChecks.forEach(accepts);
 const additionalRepeatChecks=[];
 for(const [shape,n,fields] of [
  ['box',8,{origin:[0,1,1],size:[3,3,3],shell:1}],
  ['ellipsoid',8,{center:[1,2,2],radii:[1,1,1]}],
  ['torus',12,{center:[1,4,4],axis:'x',majorRadius:3,tubeRadius:1}]
 ]){
  const cap={width:n,height:n,depth:n};
  await makeGrammar(cap);
  for(const beyond of [false,true]){
   const fixture=clone(source);
   fixture.design.bounds=cap;
   fixture.design.elements=[{id:'probe',shape,mode:'add',material:'wood',...fields,
    repeat:{count:2,offset:[n-3+(beyond?1:0),0,0]}}];
   if(beyond)assert.throws(()=>compileDesign(fixture.design),/B143_OUTSIDE_LOCAL_BOUNDS/);
   else assert(compileDesign(fixture.design).stats.voxels>0);
   const check=[shape+'-min-repeat-'+beyond,fixture,!beyond];
   accepts(check);
   additionalRepeatChecks.push(check[0]);
  }
 }


 // With the minimum envelope no torus fits. Increasing the two transverse
 // dimensions by one enables a minimum ring on exactly one axis.
 const minimalFixtures=[];
 for(const [restricted,axis] of ['x','y','z'].entries()){
  const dimensions=[9,9,9]; dimensions[restricted]=8;
  const [width,height,depth]=dimensions;
  const candidate=clone(source);
  candidate.design.bounds={width,height,depth};
  candidate.design.elements=[
   {id:'floor',shape:'box',mode:'add',material:'stone',origin:[0,0,0],size:[width,1,depth]},
   {id:'ring',shape:'torus',mode:'add',material:'wood',center:[4,4,4],axis,majorRadius:3,tubeRadius:1}
  ];
  assert(compileDesign(candidate.design).stats.voxels>0);
  const wrongAxis=clone(candidate);
  wrongAxis.design.elements[1].axis=axis==='x'?'y':'x';
  assert.throws(()=>compileDesign(wrongAxis.design),/B143_OUTSIDE_LOCAL_BOUNDS/);
  await makeGrammar(candidate.design.bounds);
  accepts(['minimum-ring-'+axis,candidate,true]);
  accepts(['wrong-ring-axis-'+axis,wrongAxis,false]);
  minimalFixtures.push(axis);
 }
 // Also exercise the global requested maxima even though the selected
 // safe design is smaller and the fixed compiler still owns volume.
 const maximumBytes=await makeGrammar({width:128,height:96,depth:128});
 assert.ok(maximumBytes<=225000,`maximum-request grammar grew to ${maximumBytes} bytes`);
 accepts(['maximum-request',source,true]);
 const asymmetricCases=[];
 for(const limits of [{width:118,height:93,depth:127},{width:118,height:84,depth:127},
  {width:127,height:95,depth:117},{width:128,height:95,depth:117},
  // Cases found above the grammar budget even after first-pass ref shortening.
  {width:128,height:89,depth:121},{width:127,height:89,depth:121},
  {width:121,height:89,depth:127},{width:128,height:93,depth:121}]){
  const bytes=await makeGrammar(limits);
  assert.ok(bytes<=225000,`asymmetric-request grammar grew to ${bytes} bytes for ${JSON.stringify(limits)}`);
  const closeToLimit=clone(source);
  closeToLimit.design.bounds={width:117,height:82,depth:52};
  assert.ok(compileDesign(closeToLimit.design).stats.voxels>0);
  accepts(['asymmetric-near-volume-limit',closeToLimit,true]);
  accepts(['asymmetric-cuts-still-reject-material',cutMaterial,false]);
  accepts(['asymmetric-stairs-still-reject-vertical-axis',stairY,false]);
  asymmetricCases.push({...limits,bytes});
 }
 await makeGrammar({width:128,height:96,depth:128});
 const volumeCases=[];
 for(const [label,width,height,depth,expected] of [
  ['exact-volume-budget',125,80,50,true],['large-xz-squat',128,8,128,true],
  ['large-yz-narrow',8,96,128,true],['all-max-impossible',128,96,128,false],
  ['tall-wide-impossible',128,96,71,false],['deep-tall-impossible',96,96,95,false]
 ]){
  const fixture=clone(source);
  fixture.design.bounds={width,height,depth};
  fixture.design.elements=[{id:'floor',shape:'box',mode:'add',material:'stone',origin:[0,0,0],size:[8,1,8]}];
  if(expected)assert.ok(compileDesign(fixture.design).stats.voxels>0,label);
  else assert.throws(()=>compileDesign(fixture.design),/B143_BOUNDS/,label);
  const check=[label,fixture,expected];
  accepts(check);
  volumeCases.push(check[0]);
 }
 const cap={width:48,height:30,depth:44};
 const editBox={min:[2,1,1],max:[4,3,2]};
 const previousDesign=source.design;
 const scoped={previousDesign,editBox};
 const revised=clone(source);
 const lamp={id:'light',shape:'box',mode:'add',material:'glow',origin:[3,1,1],size:[1,1,1]};
 revised.design.elements.push(lamp);
 const renamed=clone(revised),resized=clone(revised),outside=clone(revised),outsideEnvelope=clone(revised);
 renamed.design.id='different-building';
 resized.design.bounds.width+=1;
 outside.design.elements.at(-1).origin=[5,1,1];
 outsideEnvelope.design.elements.at(-1).origin=[40,1,1];
 await makeGrammar(cap,scoped);
 accepts(['scoped-revision',revised,true]);
 accepts(['scoped-rename',renamed,false]);
 accepts(['scoped-resize',resized,false]);
 accepts(['scoped-outside-envelope',outsideEnvelope,false]);
 // The grammar does not encode B143 voxel deltas. It accepts this tuple,
 // but the unchanged revision verifier rejects the outside edit.
 accepts(['scoped-outside-edit-box',outside,true]);
 const replay=fixture=>replayGenericReviewResponse(JSON.stringify(fixture),{
  ...scoped,boundsLimit:cap,finishReason:'stop'
 });
 assert.equal(replay(revised).revisionDelta.counts.added,1);
 assert.equal(replay(outside).revisionDelta.outsideChanges,1);
 assert.throws(()=>inspectScopedGenericRevision(previousDesign,outside.design,editBox),/V46_GENERIC_REVISION_OUTSIDE_EDIT_BOX/);
 await makeGrammar(cap,{previousDesign});
 accepts(['plain-revision-can-resize',resized,true]);
 accepts(['plain-revision-cannot-rename',renamed,false]);
 accepts(['plain-revision-accepts-new-envelope',outsideEnvelope,true]); // exact selected bounds still B143
 console.log(JSON.stringify({grammarBytes,minimumBytes,maximumBytes,asymmetricCases,volumeCases,minimalRingAxesAccepted:minimalFixtures,
  grammarAccepted:['legal','dynamicBeamBoundary'],grammarRejected:['cutMaterial','stairY','requestedHeight','groundBeamBoundary'],
  legalShapeVariantsAccepted:allVariants.length,impossibleEnvelopeRejected:impossible.map(([name])=>name),
  fixedCompilerRejectedBoundaryBeam:true,repeatChecks:repeatCases.length+2,beamRepeatChecks:beamRepeatChecks.length,additionalRepeatChecks:additionalRepeatChecks.length,minimumStairChecks:minimumStairChecks.length,torusCases:torusCases.length,hollowCases:hollowCases.length,
  scopedRevision:{keptIdentityAndBounds:true,rejectedOutsideDelta:true},modelPosts:0,...(thinkingFraming?{thinkingFraming}:{})}));
}finally{
 for(const file of [grammarFile,fixtureFile])if(fs.existsSync(file))fs.unlinkSync(file);
 fs.rmdirSync(directory);
}
