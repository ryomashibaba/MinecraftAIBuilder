import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {lowerOrderedNetwork} from './candidate/ordered-network.mjs';
import {resolveConnectionGraph} from './candidate/connection-graph.mjs';
import {check} from './candidate/review.mjs';
import {assessGeometry} from './candidate/route-review.mjs';
const {compileDesign,verifyCompiled}=await import(pathToFileURL(process.env.Q4_FIXED_B143));
const {resolveConnectionGraph:before}=await import('../chat_dynamic_port_20261206/candidate/connection-graph.mjs');
const sha=b=>createHash('sha256').update(b).digest('hex');
const raw=fs.readFileSync(path.join(process.env.USERPROFILE,'Desktop/mab_output/chat_dynamic_port_20261206/library-genuine-candidate/qwen4-original-response.json'));
assert.equal(sha(raw),'088288f01eb76bd4e0e2dcb533d843e53592ab9729bc4ae091537de9b883f99f');
const original=JSON.parse(JSON.parse(raw).choices[0].message.content);
const bounds=original.design.bounds;
function resolve(d,fn=resolveConnectionGraph){return fn(d.design.rooms,lowerOrderedNetwork(d.network,d.design.rooms,d.design.bounds),d.design.bounds,{enforceShell:true})}
function verifyRoute(d){
 const r=resolve(d),rooms=d.design.rooms;
 const openings=new Set();
 for(const [i,face,offset,w] of r.doors){
  const [o,s]=rooms[i],a=face[1]==='x'?0:2,c=2-a;
  for(let n=offset;n<offset+w;n++)for(let h=1;h<=3;h++){
   const p=[...o];p[a]+=face[0]==='+'?s[a]-1:0;p[c]+=n;p[1]+=h;openings.add(p.join(','));
  }
 }
 for(const [k,p] of r.reservation.air)for(const [o,s] of rooms)
  if(p.every((v,i)=>v>=o[i]&&v<o[i]+s[i])&&p.some((v,i)=>v===o[i]||v===o[i]+s[i]-1))assert.ok(openings.has(k),k);
 assert.ok(r.reservation.path.every((p,i,a)=>!i||(Math.abs(p[0]-a[i-1][0])+Math.abs(p[2]-a[i-1][2])===1&&Math.abs(p[1]-a[i-1][1])<=1)));
 return r;
}
test('unmodified genuine network now resolves with strict wall protection',()=>{
 assert.throws(()=>resolve(original,before),/GRAPH_COURTYARD_UNDECLARED_SHELL_CUT/);
 const r=verifyRoute(original);
 console.log(JSON.stringify({case:'original exact network',steps:r.reservation.path.length-1,crossings:r.portals.length,stations:r.route.stations,doors:r.doors}));
 assert.equal(r.portals.length,4);
 assert.throws(()=>check(raw,sha(raw),'Original genuine response, no changes'),/WALL_INSERT_OVERLAP/);
});
function fixture(){
 // Independent test design uses the original spatial sequence and room
 // dimensions; form and windows are deliberately authored for this test.
 const d=structuredClone(original);
 d.design.form=[];d.design.ops=[['box','+','stone',[0,0,0],[32,4,32]]];
 d.landforms=[];d.facade=[];d.details=[];d.lightwells=[];d.surfaces=[
 ['z',['room-top',0,[0,-1,0]],8,1,'wood',[[0,0],[3,2],[7,0]],'joined'],
 ['z',['room-top',1,[0,-1,0]],10,1,'wood',[[0,0],[5,3],[11,0]],'joined']];
 delete d.banked;delete d.trim;
 d.assumptions=['Hand-authored test fixture; not a genuine AI response.'];d.explanation='Two connected rooms and a raised outdoor landing.';
 return d;
}
function compileFixture(d,label){
 const r=verifyRoute(d),b=Buffer.from(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(d)}}]}));
 const out=check(b,sha(b),'Hand-authored approach fixture'),scene=compileDesign(out.source);
 assert.ok(verifyCompiled(out.source,scene));assert.equal(scene.worldContacts,0);
 assert.equal(out.report.verifiedCrossings,4);assert.ok(out.report.rooms.every(q=>q.filled===0));
 const solid=new Set(scene.primitives.map(p=>p.slice(0,3).join(',')));
 for(const p of r.reservation.columns.values()){assert.ok(solid.has(p.join(',')));for(let h=1;h<=3;h++)assert.ok(!solid.has([p[0],p[1]+h,p[2]].join(',')))}
 const g=assessGeometry(scene.primitives,[r.reservation.path[0],r.reservation.path[Math.floor(r.reservation.path.length/2)],r.reservation.path.at(-1)],d.design.bounds);
 assert.equal(g.floating,0);assert.equal(g.route,'connected-markers');
 console.log(JSON.stringify({case:label,voxels:scene.stats.voxels,steps:out.report.route.steps,crossings:out.report.verifiedCrossings,geometry:scene.geometrySha256,floating:g.floating}));
 if(label==='offset-exit'&&!fs.existsSync(new URL('approach-source.json',import.meta.url)))fs.writeFileSync(new URL('approach-source.json',import.meta.url),JSON.stringify(out.source,null,2),{flag:'wx'});
}
test('finished geometry has full three-wide supported corridor and protected shell',()=>compileFixture(fixture(),'offset-exit'));
test('preferred glazing survives full compilation with the route preserved',()=>{
 const d=fixture();d.network.facadePlacement='preferred';d.facade=[[0,'-z',50,1,1,2,'glass'],[1,'+x',50,3,2,2,'glass']];
 compileFixture(d,'preferred-glazing');
 const b=Buffer.from(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(d)}}]}));
 const out=check(b,sha(b),'Hand-authored preferred glazing');assert.equal(out.report.facadeAllocation.moved,1);
 assert.ok(compileDesign(out.source).primitives.some(p=>p[3]===3));
});
test('reversed traversal and orthogonal rotation',()=>{
 const d=fixture();d.network.sequence.reverse();compileFixture(d,'reverse');
 const q=fixture(),swap=([x,y,z])=>[z,y,x];
 q.network.sequence=q.network.sequence.map(v=>Array.isArray(v)?swap(v):v);
 q.design.rooms=q.design.rooms.map(([o,s,...m])=>[swap(o),swap(s),...m]);
 q.surfaces=q.surfaces.map(([axis,[k,i,p],...rest])=>['x',[k,i,swap(p)],...rest]);
 compileFixture(q,'rotated');
});
test('valid old path unchanged, impossible grade stays rejected',()=>{
 const d=fixture();d.network.sequence[3]=[14,6,30];
 const a=resolve(d,before),b=resolve(d);assert.deepEqual(a.route,b.route);assert.deepEqual(a.reservation.path,b.reservation.path);
 const q=fixture();q.design.rooms[1][0][1]=7;assert.throws(()=>resolve(q),/ORDERED_NO_FEASIBLE_FACE/);
});
