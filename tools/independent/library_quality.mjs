import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const [root,fixed,out]=process.argv.slice(2);
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(sha(fs.readFileSync(fixed)),'477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d');
process.env.Q4_FIXED_B143=fixed;
const {reviewLandformDraft}=await import(pathToFileURL(path.join(root,'site-massing-2314/review-landform.mjs')));
const {assessGeometry}=await import(pathToFileURL(path.join(root,'graph-aperture-2214/route-review.mjs')));
const {compileDesign,verifyCompiled}=await import(pathToFileURL(fixed));
const B=(m,o,s)=>['box','+',m,o,s];
const R=(m,a,origin,stations)=>['joined-profile','+',m,a,origin,stations];
const base={
 network:{from:'road',to:'garden',width:3,material:'stone',envelope:[[10,0,0],[22,18,31]],spaces:[{id:'road',at:[15,3,1]},{id:'entry',room:0},{id:'reading',room:1},{id:'garden',at:[15,3,30]}],links:[{from:'road',to:'entry',portal:['-z',50,3]},{from:'entry',to:'reading',portal:['+z',50,5]},{from:'reading',to:'garden',portal:['+z',50,3]}]},
 landforms:[['z',0,'stone',[[0,5,22,4],[9,4,24,4],[20,2,28,3],[31,3,26,3]]],['z',0,'stone',[[0,0,5,3],[12,0,6,2],[22,0,4,2],[31,0,5,1]]]],
 design:{bounds:{width:32,height:20,depth:32},rooms:[[[8,3,4],[16,6,10],'wood','concrete','wood'],[[4,3,13],[24,10,14],'wood','concrete','wood']],
 form:[R('metal','x',[7,8,3],[[0,0,0,12,1],[8,0,1,12,1],[17,0,0,12,1]]),R('metal','x',[3,12,12],[[0,0,0,16,1],[12,0,0,16,1],[25,0,0,16,1]])],
 ops:[B('stone',[8,2,4],[16,1,10]),B('stone',[4,2,13],[24,1,14]),B('wood',[6,3,27],[20,1,3]),B('stone',[11,3,0],[10,1,4])]},
 facade:[[0,'-x',50,6,2,2,'glass'],[0,'+x',50,6,2,2,'glass'],[1,'-x',50,10,2,5,'glass'],[1,'+x',50,10,2,5,'glass'],[1,'+z',0,6,2,5,'glass'],[1,'+z',100,6,2,5,'glass']],
 trim:[],details:[[1,[1,0,2],[1,3,6],'wood'],[1,[19,0,2],[1,3,6],'wood'],[1,[4,0,7],[3,1,2],'wood'],[1,[14,0,7],[3,1,2],'wood']],
 assumptions:['Hand-authored hypothetical hillside library; no model response.'],explanation:'A low entrance leads into a taller daylit reading hall with bookshelves and garden access.'};
const variants={baseline:base,canopy:structuredClone(base)};
const c=variants.canopy;
c.design.form[1]=R('metal','x',[3,12,12],[[0,0,0,16,1],[8,0,3,16,1],[16,0,3,16,1],[25,0,0,16,1]]);
// Support the elevated exterior canopy via the existing ceiling and roof shoulders.
c.design.ops.push(B('concrete',[4,12,13],[24,1,14]));
c.design.ops.push(B('concrete',[4,13,13],[1,2,14]),B('concrete',[27,13,13],[1,2,14]));
c.facade.push([1,'-z',0,3,5,3,'glass'],[1,'-z',100,3,5,3,'glass']);
c.explanation='A sheltered entrance opens into a tall civic reading room. A rising roof marks the public hall, while broad glazing frames the garden.';
const a=variants.civic=structuredClone(base);
a.design.rooms[1][1][1]=11;
a.design.form=[
 R('metal','x',[7,8,1],[[0,0,0,14,1],[8,0,1,14,1],[17,0,0,14,1]]),
 R('metal','x',[3,13,12],[[0,0,0,16,1],[7,-1,2,18,1],[15,0,3,16,1],[25,1,0,15,1]])
];
a.design.ops.push(B('wood',[8,3,1],[1,5,1]),B('wood',[23,3,1],[1,5,1]));
a.design.ops.push(B('stone',[4,12,13],[24,2,14]));
a.facade=[
 [0,'-x',50,6,2,2,'glass'],[0,'+x',50,6,2,2,'glass'],
 [0,'-z',0,4,2,2,'glass'],[0,'-z',100,4,2,2,'glass'],
 [1,'-x',0,4,2,5,'glass'],[1,'-x',100,4,2,5,'glass'],
 [1,'+x',0,4,2,5,'glass'],[1,'+x',100,4,2,5,'glass'],
 [1,'-x',50,10,8,2,'glass'],[1,'+x',50,10,8,2,'glass'],
 [1,'+z',0,7,2,6,'glass'],[1,'+z',100,7,2,6,'glass']
];
a.trim=[
 B('wood',[3,4,13],[1,7,1]),B('wood',[3,4,19],[1,7,1]),B('wood',[3,4,26],[1,7,1]),
 B('wood',[28,4,13],[1,7,1]),B('wood',[28,4,19],[1,7,1]),B('wood',[28,4,26],[1,7,1]),
 B('wood',[7,4,29],[4,1,1]),B('wood',[21,4,29],[4,1,1]),
 B('stone',[6,3,30],[4,1,1]),B('stone',[22,3,30],[4,1,1])
];
a.details=[[1,[1,0,1],[1,3,5],'wood'],[1,[19,0,1],[1,3,5],'wood'],[1,[4,0,7],[3,1,2],'wood'],[1,[14,0,7],[3,1,2],'wood'],[1,[4,1,7],[1,1,2],'glow'],[1,[14,1,7],[1,1,2],'glow']];
a.explanation='A sheltered street portico and low entrance lead to a taller civic reading hall. Deep vertical timber fins, side clerestories and garden glazing distinguish light and privacy. The garden terrace extends the reading experience.';
for(const [name,doc] of Object.entries(variants)){
 try{
  const raw=Buffer.from(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(doc)}}]}));
  const {source,report}=reviewLandformDraft(raw,sha(raw),'Offline library design comparison');
  const scene=compileDesign(source);
  assert.equal(verifyCompiled(source,scene),true);
  assert.equal(scene.worldContacts,0);assert.deepEqual(scene.BuildPlan.operations,[]);
  const route=assessGeometry(scene.primitives,report.route.landmarks.slice(0,6),source.bounds);
  assert.equal(route.floating,0);assert.equal(route.route,'connected-markers');
  const dir=path.join(out,name);fs.mkdirSync(dir);
  for(const [f,v] of [['authored.json',doc],['source.json',source],['voxels.json',scene.primitives],['report.json',{name,...route,...report}]])fs.writeFileSync(path.join(dir,f),JSON.stringify(v,null,2),{flag:'wx'});
  console.log(JSON.stringify({name,...route,...report}));
 }catch(e){console.log(JSON.stringify({name,error:String(e),stack:e.stack?.split('\n').slice(0,4)}))}
}
