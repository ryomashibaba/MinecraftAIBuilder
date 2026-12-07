import test from 'node:test';
import assert from 'node:assert/strict';
import {compileContourRibbon,RIBBON_SCHEMA} from '../source/ai/r125-contour-ribbon.mjs';
import {verifyCompiled} from '../source/ai/b143-building-dsl.mjs';

const bank=(width,rise,brow)=>({width,rise,brow});
const station=(at,center,bed,width,left,right)=>({at,center,bed,width,left,right});
export function contourFixture(kind='varying'){
 const first=station(0,10,1,5,bank(6,5,28),bank(5,3,67));
 const bend=station(17,14,3,6,bank(6,9,27),bank(6,5,68));
 const end=station(35,11,2,5,bank(7,5,29),bank(7,3,63));
 return {schema:RIBBON_SCHEMA,id:'contour-'+kind,title:kind==='varying'?'曲がる侵食谷':'直線断面の対照',
  brief:'固定B143への輪郭変換を比較する手作り見本。真正生成ではなく施工不可。',
  bounds:{width:36,height:16,depth:24},axis:'x',minWalkWidth:3,material:'stone',
  stations:kind==='varying'?[first,bend,end]:[first,{...first,at:35}]};
}
test('asymmetric, meandering banks retain a continuous three-block walk and exact fixed B143',()=>{
 const a=contourFixture(),snapshot=JSON.stringify(a);
 const result=compileContourRibbon(a),{sections,scene,design,heights}=result;
 assert.equal(JSON.stringify(a),snapshot);
 assert.equal(sections.length,36);
 assert.ok(verifyCompiled(design,scene));
 assert.equal(scene.worldContacts,0);
 assert.equal(scene.stats.constructionApproved,false);
 const pos=new Set(scene.primitives.map(x=>x.slice(0,3).join(',')));
 for(const [i,{lo,hi,bed}] of sections.entries()){
  if(i){
   const p=sections[i-1];
   assert.ok(Math.min(p.hi,hi)-Math.max(p.lo,lo)+1>=3);
   assert.ok(Math.abs(p.bed-bed)<=1);
  }
  for(let z=lo;z<=hi;z++){
   assert.ok(pos.has([i,bed,z].join(',')));
   assert.ok(!pos.has([i,bed+1,z].join(',')));
   assert.ok(!pos.has([i,bed+2,z].join(',')));
  }
 }
 const sample=i=>heights.filter((_,p)=>p%36===i);
 assert.equal(Math.max(...sample(0)),6);
 assert.equal(Math.max(...sample(17)),12);
 assert.ok(new Set(sections.map(s=>s.lo)).size>3);
 assert.ok(design.elements.length<=160);
});
test('an alternate axis transposes every material voxel, not the author input',()=>{
 const a=contourFixture(), p=compileContourRibbon(a);
 const q=compileContourRibbon({...a,axis:'z',bounds:{width:24,height:16,depth:36}});
 assert.deepEqual(q.scene.primitives.map(([x,y,z,m])=>[z,y,x,m].join(',')).sort(),
  p.scene.primitives.map(p=>p.slice(0,4).join(',')).sort());
});
test('fixed bounds and a non-walkable cut are held, never clipped or rerouted',()=>{
 const a=contourFixture();
 assert.throws(()=>compileContourRibbon({...a,bounds:{...a.bounds,depth:15}}),/SITE_EXTENT/);
 assert.throws(()=>compileContourRibbon({...a,stations:a.stations.slice(0,2)}),/ENDPOINTS/);
 assert.throws(()=>compileContourRibbon({...a,stations:[a.stations[0],{...a.stations[1],at:1},a.stations[2]]}),/WALK_CONTINUITY/);
 assert.throws(()=>compileContourRibbon({...a,stations:[a.stations[0],{...a.stations[1],left:undefined},a.stations[2]]}),/STATION/);
});
test('authored rock bands change supported materials without changing a single voxel position or path',()=>{
 const base=contourFixture();
 const a=compileContourRibbon(base);
 const spec={...base,strata:[{bottom:5,thickness:1,material:'concrete'}]};
 const b=compileContourRibbon(spec);
 assert.deepEqual(a.sections,b.sections);
 assert.deepEqual(a.scene.primitives.map(p=>p.slice(0,3)),b.scene.primitives.map(p=>p.slice(0,3)));
 assert.equal(b.scene.stats.layerCounts.concrete,b.scene.primitives.filter(p=>p[1]===5).length);
 assert.ok(b.scene.stats.layerCounts.concrete>0);
 assert.throws(()=>compileContourRibbon({...spec,strata:[{bottom:5,thickness:1,material:'andesite'}]}),/STRATA/);
 assert.throws(()=>compileContourRibbon({...spec,strata:[...spec.strata,...spec.strata]}),/STRATA/);
});
test('outer banks can feather back to site level without changing the authored valley interior',()=>{
 const a=contourFixture();
 const shifted={...a,bounds:{...a.bounds,depth:32},
  stations:a.stations.map(s=>({...s,center:s.center+3}))};
 const b=compileContourRibbon(shifted);
 const feathered={...shifted,stations:shifted.stations.map(s=>({...s,
  left:{...s.left,runout:2},right:{...s.right,runout:3}}))};
 const c=compileContourRibbon(feathered);
 assert.deepEqual(b.sections,c.sections);
 for(const [n,y] of b.heights.entries())if(y>=0)assert.equal(c.heights[n],y);
 assert.ok(c.scene.primitives.length>b.scene.primitives.length);
 for(const {at,bed} of c.sections){
  const col=c.heights.filter((_,i)=>i%36===at).filter(y=>y>=0);
  assert.equal(col[0],bed);
  assert.equal(col.at(-1),bed);
 }
});
