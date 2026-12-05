import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const [root,fixed,out]=process.argv.slice(2);
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(sha(fs.readFileSync(fixed)),'477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d');
process.env.Q4_FIXED_B143=fixed;
const {reviewLandformDraft}=await import(pathToFileURL(path.join(root,'site-massing-2314/review-landform.mjs')));
const {assessGeometry}=await import(pathToFileURL(path.join(root,'graph-aperture-2214/route-review.mjs')));
const {compileDesign,verifyCompiled}=await import(pathToFileURL(fixed));
const doc=JSON.parse(fs.readFileSync(path.join(out,'eroded/authored.json')));
const P=(mat,stations)=>['profile','+',mat,'z',[0,0,0],stations];
const [floor,left,right]=doc.design.form;
const [cut,...rest]=doc.design.ops;
doc.design.ops=[...rest.slice(0,2),floor,
 P('stone',[[0,1,2,10,3],[9,1,3,11,4],[20,2,3,9,4],[31,1,4,12,5]]),
 P('stone',[[0,24,1,7,3],[12,24,2,7,3],[23,25,3,7,4],[31,24,4,8,4]]),cut];
doc.design.form=[left,right,
 P('concrete',[[0,3,5,7,1],[9,2,8,8,1],[20,3,7,6,1],[31,2,10,9,1]]),
 P('concrete',[[0,27,3,4,1],[12,26,5,5,1],[23,26,7,5,1],[31,25,8,6,1]])];
doc.explanation='Unequal terraced shoulders and a narrow visible sediment band flank the existing walking route.';
doc.assumptions=['Offline hand-authored comparison; no model output.'];
const raw=Buffer.from(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(doc)}}]}));
const {source,report}=reviewLandformDraft(raw,sha(raw),'Offline erosion valley comparison');
const scene=compileDesign(source);
assert.equal(verifyCompiled(source,scene),true);
assert.equal(scene.worldContacts,0);
assert.deepEqual(scene.BuildPlan.operations,[]);
const check=assessGeometry(scene.primitives,report.route.landmarks,source.bounds);
assert.equal(check.floating,0);
assert.equal(check.route,'connected-markers');
const heights=new Map(), grid=new Map();
for(const [x,y,z,m] of scene.primitives){const k=x+','+z;heights.set(k,Math.max(heights.get(k)??-1,y));grid.set([x,y,z].join(','),m)}
let cliff=0,adj=0;
for(const [k,h] of heights){const [x,z]=k.split(',').map(Number);for(const n of [[x+1,z],[x,z+1]]){const nh=heights.get(n.join(','));if(nh!==undefined){adj++;if(Math.abs(nh-h)>=3)cliff++}}}
const materials={};for(const [x,y,z,m] of scene.primitives){if([[1,0,0],[-1,0,0],[0,1,0],[0,0,1],[0,0,-1]].some(([a,b,c])=>!grid.has([x+a,y+b,z+c].join(','))))materials[m]=(materials[m]??0)+1;}
const dir=path.join(out,'refined');fs.mkdirSync(dir);
for(const [file,value] of [['authored.json',doc],['source.json',source],['voxels.json',scene.primitives],['report.json',{name:'refined',geometry:scene.geometrySha256,voxels:scene.stats.voxels,cliffEdges:cliff,adjacentEdges:adj,exposedMaterials:materials,...check,...report}]])
fs.writeFileSync(path.join(dir,file),JSON.stringify(value,null,2),{flag:'wx'});
console.log(JSON.stringify({name:'refined',voxels:scene.stats.voxels,cliff,adj,materials,geometry:scene.geometrySha256,...check,steps:report.route.steps}));
