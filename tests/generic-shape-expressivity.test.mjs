import test from 'node:test';
import assert from 'node:assert/strict';
import {compileDesign, verifyCompiled, SCHEMA, MATERIALS} from '../source/ai/b143-building-dsl.mjs';

// Hand-authored geometry fixtures, not model responses or quality benchmarks.
const design=(id,elements)=>({schema:SCHEMA,id,title:id,brief:'Offline expressivity fixture',bounds:{width:40,height:24,depth:40},elements,designOnly:true});
const add=(id,shape,material,fields)=>({id,shape,mode:'add',material,...fields});
const cut=(id,shape,fields)=>({id,shape,mode:'cut',...fields});
function sceneOf(d){
 const scene=compileDesign(d);
 assert.ok(verifyCompiled(d,scene));
 assert.equal(scene.worldContacts,0);
 assert.equal(scene.stats.constructionApproved,false);
 assert.deepEqual(scene.BuildPlan.operations,[]);
 const map=new Map(scene.primitives.map(p=>[p.slice(0,3).join(','),MATERIALS[p[3]]]));
 return {scene,at:(x,y,z)=>map.get([x,y,z].join(','))};
}
test('architecture: roof, interior, open doorway and repeated columns',()=>{
 const d=design('courtyard-pavilion',[
  add('hall','box','stone',{origin:[7,1,7],size:[25,12,25],shell:1}),
  cut('entrance','box',{origin:[17,2,7],size:[5,7,2]}),
  add('column','cylinder','metal',{origin:[10,2,11],axis:'y',radius:1,length:9,repeat:{count:3,offset:[8,0,0]}}),
  add('roof','ellipsoid','accent',{center:[19,13,19],radii:[12,3,12]})
 ]);
 const {scene,at}=sceneOf(d);
 assert.equal(at(19,5,7),undefined);
 assert.equal(at(19,5,19),undefined);
 assert.equal(at(10,5,11),'metal');
 assert.equal(at(26,5,11),'metal');
 assert.equal(at(19,16,19),'accent');
 console.log('architecture',scene.stats.voxels);
});
test('terrain: layered rock, excavated pool, contrasting bottom and uneven islands',()=>{
 const d=design('basin-terrain',[
  add('land','ellipsoid','stone',{center:[20,6,20],radii:[17,6,16]}),
  add('ridge','ellipsoid','stone',{center:[7,7,16],radii:[5,7,9]}),
  cut('basin','ellipsoid',{center:[20,10,20],radii:[8,6,7]}),
  add('pool','ellipsoid','glass',{center:[20,5,20],radii:[6,1,5]}),
  add('pebbles','ellipsoid','accent',{center:[28,10,14],radii:[2,2,2],repeat:{count:3,offset:[2,-1,3]}})
 ]);
 const {scene,at}=sceneOf(d);
 assert.equal(at(20,10,20),undefined);
 assert.equal(at(20,5,20),'glass');
 assert.equal(at(7,14,16),'stone');
 console.log('terrain',scene.stats.voxels);
});
test('science fiction: open ring, diagonal struts and accent insets',()=>{
 const d=design('orbital-gate',[
  add('ring','torus','metal',{center:[20,12,20],axis:'z',majorRadius:8,tubeRadius:2}),
  add('strut-a','beam','stone',{start:[10,1,12],end:[15,7,20],thickness:1}),
  add('strut-b','beam','stone',{start:[30,1,12],end:[25,7,20],thickness:1}),
  add('inlay','torus','glow',{center:[20,12,20],axis:'z',majorRadius:8,tubeRadius:1})
 ]);
 const {scene,at}=sceneOf(d);
 assert.equal(at(20,12,20),undefined);
 assert.equal(at(28,12,20),'glow');
 assert.equal(at(29,12,21),'metal');
 console.log('science fiction',scene.stats.voxels);
});
test('free sculpture: animal-like body, raised head, diagonal tail and legs',()=>{
 const d=design('creature-sculpture',[
  add('body','ellipsoid','accent',{center:[18,10,19],radii:[7,5,10]}),
  add('head','ellipsoid','accent',{center:[18,16,10],radii:[5,4,5]}),
  add('leg-a','cylinder','stone',{origin:[14,1,14],axis:'y',radius:2,length:8,repeat:{count:2,offset:[8,0,0]}}),
  add('leg-b','cylinder','stone',{origin:[14,1,24],axis:'y',radius:2,length:8,repeat:{count:2,offset:[8,0,0]}}),
  add('tail','beam','accent',{start:[18,11,26],end:[23,17,35],thickness:2}),
  add('eye','box','glow',{origin:[14,17,7],size:[1,1,1],repeat:{count:2,offset:[8,0,0]}})
 ]);
 const {scene,at}=sceneOf(d);
 assert.equal(at(18,16,10),'accent');
 assert.equal(at(22,1,24),'stone');
 assert.equal(at(23,17,35),'accent');
 assert.equal(at(14,17,7),'glow');
 console.log('sculpture',scene.stats.voxels);
});
test('composite: terrain, accessible stairs and raised shelter',()=>{
 const d=design('hill-observatory',[
  add('hill','ellipsoid','stone',{center:[19,5,23],radii:[15,5,13]}),
  add('stairs','staircase','wood',{origin:[17,0,5],axis:'z',direction:1,width:5,steps:10,treadDepth:1}),
  add('deck','box','wood',{origin:[12,10,15],size:[16,1,14]}),
  add('shelter','box','concrete',{origin:[13,11,16],size:[14,8,12],shell:1}),
  cut('opening','box',{origin:[17,12,16],size:[5,5,1]})
 ]);
 const {scene,at}=sceneOf(d);
 assert.equal(at(17,9,14),'wood');
 assert.equal(at(19,14,16),undefined);
 assert.equal(at(19,14,22),undefined);
 console.log('composite',scene.stats.voxels);
});
test('full primitive domains and translated endpoints must fit; no silent clipping',()=>{
 for(const element of [
  add('beam','beam','stone',{start:[0,1,1],end:[5,5,5],thickness:1}),
  add('ring','torus','stone',{center:[6,10,20],axis:'y',majorRadius:8,tubeRadius:2}),
  add('repeat','box','wood',{origin:[30,1,1],size:[2,2,2],repeat:{count:3,offset:[5,0,0]}})
 ])assert.throws(()=>compileDesign(design('invalid-domain',[element])),/OUTSIDE_LOCAL_BOUNDS/);
});

test('open cylinder shell and separately authored end caps have distinct geometry',()=>{
 const tube=add('tube','cylinder','metal',{origin:[20,8,10],axis:'z',radius:4,length:10,shell:1});
 const open=sceneOf(design('open-tube',[tube]));
 assert.equal(open.at(20,8,10),undefined);
 assert.equal(open.at(20,8,19),undefined);
 assert.equal(open.at(24,8,10),'metal');
 const capped=sceneOf(design('capped-tube',[tube,
  add('cap-a','cylinder','stone',{origin:[20,8,10],axis:'z',radius:4,length:1}),
  add('cap-b','cylinder','stone',{origin:[20,8,19],axis:'z',radius:4,length:1})
 ]));
 assert.equal(capped.at(20,8,10),'stone');
 assert.equal(capped.at(20,8,19),'stone');
 assert.equal(capped.at(20,8,15),undefined);
});
test('negative staircase extends across positive lateral axis and fills below treads',()=>{
 const {at}=sceneOf(design('negative-flight',[
  add('flight','staircase','wood',{origin:[20,2,10],axis:'x',direction:-1,width:3,steps:4,treadDepth:2})
 ]));
 assert.equal(at(20,2,10),'wood');
 assert.equal(at(13,5,12),'wood');
 assert.equal(at(13,2,12),'wood');
 assert.equal(at(13,6,12),undefined);
 assert.equal(at(13,2,13),undefined);
 assert.equal(at(12,2,12),undefined);
});
