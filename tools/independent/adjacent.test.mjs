import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';
import {check} from './candidate/review.mjs';
import {resolveConnectionGraph} from './candidate/connection-graph.mjs';
import {assessGeometry} from './candidate/route-review.mjs';
const {compileDesign,verifyCompiled}=await import(pathToFileURL(process.env.Q4_FIXED_B143));
const bounds={width:32,height:20,depth:32};
function doc(rise=1){
 const y=3+rise;
 return {network:{from:'road',to:'garden',width:3,material:'stone',envelope:[[0,0,0],[31,19,31]],spaces:[{id:'road',at:[14,3,1]},{id:'entry',room:0},{id:'reading',room:1},{id:'garden',at:[14,y,29]}],links:[{from:'road',to:'entry',portal:[50,3]},{from:'entry',to:'reading',portal:[50,3]},{from:'reading',to:'garden',portal:[29,3]}]},
 design:{bounds,rooms:[[[10,3,6],[8,6,8],'wood','concrete','wood'],[[10,y,14],[12,6,10],'wood','concrete','wood']],form:[['profile','+','wood','z',['room-top',0,[0,-1,0]],[[0,0,0,8,1],[7,0,0,8,1]]],['profile','+','wood','z',['room-top',1,[0,-1,0]],[[0,0,0,12,1],[9,0,0,12,1]]]],ops:[['box','+','stone',[0,0,0],[32,3,32]]]},landforms:[],facade:[],details:[],assumptions:[],explanation:'Independent adjacent-room geometry test'};
}
const sha=b=>createHash('sha256').update(b).digest('hex');
function review(d){const raw=Buffer.from(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(d)}}]}));return check(raw,sha(raw),'Independent adjacent-room geometry test')}
function rotate(d){
 const swap=([x,y,z])=>[z,y,x];
 const q=structuredClone(d);
 q.network.spaces.forEach(s=>{if(s.at)s.at=swap(s.at)});
 q.design.rooms=q.design.rooms.map(([o,s,...m])=>[swap(o),swap(s),...m]);
 q.design.form=q.design.form.map(([k,op,m,axis,[name,i,v],stations])=>[k,op,m,axis==='z'?'x':'z',[name,i,swap(v)],stations]);
 return q;
}
function validate(d,name){
 const r=review(d),scene=compileDesign(r.source),route=resolveConnectionGraph(d.design.rooms,d.network,bounds);
 assert.ok(verifyCompiled(r.source,scene));
 assert.equal(r.report.verifiedCrossings,4);
 assert.ok(r.report.rooms.every(q=>q.filled===0));
 assert.equal(scene.worldContacts,0);
 const a=assessGeometry(scene.primitives,[route.reservation.path[0],route.portals[1].threshold,route.portals[2].threshold,route.reservation.path.at(-1)],bounds);
 assert.equal(a.floating,0);assert.equal(a.route,'connected-markers');
 assert.equal(Math.abs(route.portals[1].threshold[1]-route.portals[2].threshold[1]),Math.abs(d.design.rooms[0][0][1]-d.design.rooms[1][0][1]));
 assert.equal(Math.abs(route.portals[1].threshold[0]-route.portals[2].threshold[0])+Math.abs(route.portals[1].threshold[2]-route.portals[2].threshold[2]),1);
 const cells=new Map(scene.primitives.map(p=>[p.slice(0,3).join(','),p[3]]));
 for(const p of route.reservation.columns.values()){assert.ok(cells.has(p.join(',')));for(let h=1;h<=3;h++)assert.ok(!cells.has([p[0],p[1]+h,p[2]].join(',')))}
 console.log(JSON.stringify({name,voxels:scene.stats.voxels,steps:r.report.route.steps,crossings:r.report.verifiedCrossings,thresholds:route.portals.slice(1,3).map(x=>x.threshold),floating:a.floating,geometry:scene.geometrySha256}));
 if(name==='up-z')fs.writeFileSync(new URL('adjacent-source.json',import.meta.url),JSON.stringify(r.source,null,2),{flag:'wx'});
}
test('adjacent room thresholds support 1-block ascent, descent, and level transition',()=>{validate(doc(1),'up-z');validate(doc(-1),'down-z');validate(doc(0),'level-z');});
test('orthogonal rotation and reverse traversal',()=>{
 validate(rotate(doc(1)),'up-x');
 const d=doc(1);[d.network.from,d.network.to]=[d.network.to,d.network.from];validate(d,'reverse-z');
});
test('do not silently move rooms, widen openings, bridge gaps or accept steep direct transitions',()=>{
 for(const [label,mut,err] of [
 ['steep',d=>d.design.rooms[1][0][1]+=2,/GRAPH_ADJACENT_GRADE_OR_HEADROOM/],
 ['gap',d=>d.design.rooms[1][0][2]++,/GRAPH_NO_APERTURE_FACE/],
 ['narrow',d=>d.network.links[1].portal=[50,1],/ITINERARY_PORTAL_TOO_NARROW/],
 ['wrong face',d=>d.network.links[1].portal=['-z',50,3],/GRAPH_ADJACENT_FACE/],
 ['no overlap',d=>d.design.rooms[1][0][0]=20,/GRAPH_NO_APERTURE_FACE/],
 ]){const d=doc();mut(d);assert.throws(()=>review(d),err,label)}
});
test('original genuine response stays rejected when exact width is insufficient',()=>{
 const f=path.join(process.env.USERPROFILE,'Desktop/mab_output/chat_q4_text_approval_20261206/library-genuine-candidate/qwen4-original-response.json');
 const raw=fs.readFileSync(f);
 assert.equal(sha(raw),'6b1c3c397b85a2d69299355c61cf65fa24754b95cc854776e79b56d9b439a3cf');
 assert.throws(()=>check(raw,sha(raw),'Original genuine library response'),/ITINERARY_PORTAL_TOO_NARROW/);
});
