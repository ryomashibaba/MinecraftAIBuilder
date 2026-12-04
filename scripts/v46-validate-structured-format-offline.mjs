// Offline cross-check with the llama.cpp schema converter and character
// validator supplied by the caller. No server, tokenizer or model is loaded.
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {SCHEMA,compileDesign} from '../source/ai/b143-building-dsl.mjs';
import {genericB143ResponseSchema} from '../source/ai/v46-generic-structured-format-candidate.mjs';

const [converter,validator]=process.argv.slice(2);
if(!converter||!validator)throw Error('Usage: node v46-validate-structured-format-offline.mjs CONVERTER GBNF_VALIDATOR');
const bounds={width:40,height:24,depth:40};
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

const directory=fs.mkdtempSync(path.join(os.tmpdir(),'mab-b143-grammar-'));
const grammarFile=path.join(directory,'format.gbnf');
const fixtureFile=path.join(directory,'fixture.json');
const invoke=(binary,args,input)=>spawnSync(binary,args,{input,encoding:'utf8',timeout:15000,maxBuffer:1024*1024});
try {
 const compiled=invoke(converter,[],JSON.stringify(genericB143ResponseSchema(bounds)));
 assert.equal(compiled.status,0,compiled.stderr);
 assert.match(compiled.stdout,/^root\s*::=/m);
 fs.writeFileSync(grammarFile,compiled.stdout);
 const checks=[
   ['legal',source,true],['cutMaterial',cutMaterial,false],['stairY',stairY,false],
   ['requestedHeight',high,false],['groundBeamBoundary',beam,false],['dynamicBeamBoundary',smaller,true]
 ];
 for(const [name,fixture,expected] of checks){
  fs.writeFileSync(fixtureFile,JSON.stringify(fixture));
  const validated=invoke(validator,[grammarFile,fixtureFile]);
  assert.equal(validated.status,0,name);
  // The upstream utility exits zero for both valid and invalid documents.
  assert.match(validated.stdout,expected?/^Input string is valid according to the grammar\./m:
   /^Input string is invalid according to the grammar\./m,name);
 }
 console.log(JSON.stringify({grammarBytes:Buffer.byteLength(compiled.stdout),
  grammarAccepted:['legal','dynamicBeamBoundary'],grammarRejected:['cutMaterial','stairY','requestedHeight','groundBeamBoundary'],
  fixedCompilerRejectedBoundaryBeam:true,modelPosts:0}));
}finally{
 for(const file of [grammarFile,fixtureFile])if(fs.existsSync(file))fs.unlinkSync(file);
 fs.rmdirSync(directory);
}
