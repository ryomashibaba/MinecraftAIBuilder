import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
const [root,fixed,out,base]=process.argv.slice(2);
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(sha(fs.readFileSync(fixed)),'477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d');
process.env.Q4_FIXED_B143=fixed;
const latest=path.join(root,'MAB-0914-source-budget'),old=path.join(root,'connected-courtyards-0014');
const {check}=await import(pathToFileURL(path.join(latest,'review.mjs')));
const {check:before}=await import(pathToFileURL(path.join(old,'review.mjs')));
const {compactSourceBoxes}=await import(pathToFileURL(path.join(latest,'compact-source-boxes.mjs')));
const {compileDesign,verifyCompiled}=await import(pathToFileURL(fixed));
const fixtures=[
 ['library-baseline','chat_library_quality_20261205/baseline/authored.json'],
 ['library-canopy','chat_library_quality_20261205/canopy/authored.json'],
 ['library-civic','chat_library_quality_20261205/civic/authored.json'],
 ['valley-refined','chat_terrain_quality_20261205/refined/authored.json'],
 ['courtyard','chat_q4_mixed_20261206/courtyard-design.json'],
];
const results={compatibility:[],historical:[],compaction:[]};
function review(doc,brief,fn){const raw=Buffer.from(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(doc)}}]}));return fn(raw,sha(raw),brief)}
for(const [name,f] of fixtures){
 const doc=JSON.parse(fs.readFileSync(path.join(base,f)));
 const a=review(doc,'Independent morning comparison',before);
 try{const b=review(doc,'Independent morning comparison',check),as=compileDesign(a.source),bs=compileDesign(b.source);
  assert.deepEqual(bs.primitives,as.primitives);assert.equal(bs.geometrySha256,as.geometrySha256);
  const row={name,pass:true,voxels:bs.stats.voxels,oldParts:a.source.elements.length,newParts:b.source.elements.length,steps:b.report.route.steps,geometry:bs.geometrySha256};
  results.compatibility.push(row);console.log(JSON.stringify(row));
 }catch(e){const row={name,pass:false,error:String(e)};results.compatibility.push(row);console.log(JSON.stringify(row))}
}
for(const name of ['semantic-exit-2110','space-contract-2050','route-contract-generation-2040','erosion-valley-spatial-intent-low']){
 const dir=path.join(root,name),f=path.join(dir,'qwen4-original-response.json'),raw=fs.readFileSync(f),packet=JSON.parse(raw);
 const doc=JSON.parse(packet.choices[0].message.content);
 const manifest=JSON.parse(fs.readFileSync(path.join(dir,'qwen4-frozen-request-desktop.json')));
 const row={name,rawSha:sha(raw),finish:packet.choices[0].finish_reason,legacyRoute:'route' in doc,currentGraph:'network' in doc};
 // No translation of legacy route declarations into invented graph semantics.
 try{const brief=JSON.parse(manifest.body.messages[1].content).creative_request;
  const b=check(raw,sha(raw),brief);row.currentPass=true;row.report=b.report;
 }catch(e){row.currentPass=false;row.error=String(e)}
 results.historical.push(row);console.log(JSON.stringify(row));
}
for(const n of ['home-flat.json','home-graded.json','banks.json','before.json']){
 const a=JSON.parse(fs.readFileSync(path.join(latest,n))),as=compileDesign(a);
 const start=performance.now(),b={...a,elements:compactSourceBoxes(a.elements)},ms=performance.now()-start,bs=compileDesign(b);
 assert.deepEqual(bs.primitives,as.primitives);
 const row={name:n,before:a.elements.length,after:b.elements.length,voxels:bs.stats.voxels,ms:Math.round(ms*10)/10,geometry:bs.geometrySha256,previousGeometry:as.geometrySha256,geometryShaChanged:as.geometrySha256!==bs.geometrySha256};
 results.compaction.push(row);console.log(JSON.stringify(row));
}
let seed=217143;const rnd=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n};
const materials=['stone','wood','glass','concrete','accent'];
let reduced=0,totalBefore=0,totalAfter=0,maxMs=0;
for(let i=0;i<80;i++){
 const elements=[];let id=0;
 for(let k=0;k<5;k++){
  const mode=k===2?'cut':'add',material=materials[rnd(materials.length)];
  for(let j=0;j<18;j++){
   const o=[rnd(10),rnd(5),rnd(10)],size=[1+rnd(4),1+rnd(3),1+rnd(4)];
   elements.push({id:'part_'+id++,shape:'box',mode,origin:o,size,...(mode==='add'?{material}:{})});
  }
 }
 const a={id:'stress',title:'stress',brief:'Independent geometry union test',schema:'minecraftaibuilder-b143-building-dsl-v1',designOnly:true,bounds:{width:16,height:12,depth:16},elements};
 const start=performance.now(),b={...a,elements:compactSourceBoxes(elements)},ms=performance.now()-start;
 assert.ok(b.elements.length<=a.elements.length);
 assert.deepEqual(compileDesign(a).primitives,compileDesign(b).primitives,'RANDOM_CASE '+i);
 if(b.elements.length<a.elements.length)reduced++;
 totalBefore+=a.elements.length;totalAfter+=b.elements.length;maxMs=Math.max(maxMs,ms);
}
results.stress={cases:80,reduced,totalBefore,totalAfter,maxMs:Math.round(maxMs*10)/10};
console.log(JSON.stringify(results.stress));
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2),{flag:'wx'});
