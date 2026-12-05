import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const [root,fixed,input,out]=process.argv.slice(2);
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(sha(fs.readFileSync(fixed)),'477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d');
process.env.Q4_FIXED_B143=fixed;
const {reviewLandformDraft}=await import(pathToFileURL(path.join(root,'site-massing-2314/review-landform.mjs')));
const {assessGeometry}=await import(pathToFileURL(path.join(root,'graph-aperture-2214/route-review.mjs')));
const {compileDesign,verifyCompiled}=await import(pathToFileURL(fixed));
const original=JSON.parse(fs.readFileSync(input));
const P=(mat,stations)=>['profile','+',mat,'z',[0,0,0],stations];
const variants={baseline:original,terraced:structuredClone(original),eroded:structuredClone(original)};
const t=variants.terraced;
t.landforms=[
 original.landforms[0],
 ['z',0,'stone',[[0,0,13,4],[8,0,14,6],[19,0,12,6],[31,2,13,7]]],
 ['z',0,'stone',[[0,23,8,3],[12,23,9,4],[23,24,8,6],[31,24,8,7]]]
];
t.design.form=[...original.design.form,
 P('stone',[[0,2,3,8,4],[8,1,5,10,5],[19,2,5,7,5],[31,4,6,9,7]]),
 P('stone',[[0,27,2,4,3],[12,26,3,5,4],[23,26,5,5,5],[31,25,6,6,5]])];
t.design.ops=[...original.design.ops,
 P('concrete',[[0,2,5,8,1],[8,1,8,10,1],[19,2,8,7,1],[31,4,10,9,1]]),
 P('concrete',[[0,27,3,4,1],[12,26,5,5,1],[23,26,7,5,1],[31,25,8,6,1]])];
// Keep explicit slope shoulders but vary the ridgelines and add local gullies.
const e=variants.eroded=structuredClone(t);
e.landforms[1]=['z',0,'stone',[[0,1,12,4],[9,0,14,6],[20,2,10,6],[31,0,15,7]]];
e.design.form[1]=P('stone',[[0,3,3,7,4],[9,2,5,8,6],[20,3,5,6,4],[31,2,6,9,7]]);
e.design.ops[3]=P('concrete',[[0,3,5,7,1],[9,2,8,8,1],[20,3,7,6,1],[31,2,10,9,1]]);
// Material bands precede main form in this compiler; use exposed side shelves.
for(const [name,doc] of Object.entries(variants)){
 try{
  const raw=Buffer.from(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(doc)}}]}));
  const {source,report}=reviewLandformDraft(raw,sha(raw),'Offline erosion valley comparison');
  const scene=compileDesign(source);
  assert.equal(verifyCompiled(source,scene),true);
  assert.equal(scene.worldContacts,0);
  assert.deepEqual(scene.BuildPlan.operations,[]);
  const check=assessGeometry(scene.primitives,report.route.landmarks,source.bounds);
  assert.equal(check.floating,0);
  assert.equal(check.route,'connected-markers');
  const heights=new Map();
  for(const [x,y,z] of scene.primitives){const k=x+','+z;heights.set(k,Math.max(heights.get(k)??-1,y))}
  let cliff=0,adj=0;
  for(const [k,h] of heights){const [x,z]=k.split(',').map(Number);for(const n of [[x+1,z],[x,z+1]]){const nh=heights.get(n.join(','));if(nh!==undefined){adj++;if(Math.abs(nh-h)>=3)cliff++}}}
  const dir=path.join(out,name);fs.mkdirSync(dir);
  for(const [file,value] of [['authored.json',doc],['source.json',source],['voxels.json',scene.primitives],['report.json',{name,geometry:scene.geometrySha256,voxels:scene.stats.voxels,shapes:source.elements.length,cliffEdges:cliff,adjacentEdges:adj,...check,...report}]])
   fs.writeFileSync(path.join(dir,file),JSON.stringify(value,null,2),{flag:'wx'});
  console.log(JSON.stringify({name,voxels:scene.stats.voxels,cliff,adj,geometry:scene.geometrySha256,...check,steps:report.route.steps}));
 }catch(err){console.log(JSON.stringify({name,error:String(err)}));if(name==='baseline')throw err}
}
