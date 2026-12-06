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
const bounds={width:32,height:20,depth:32};
function doc(rise=1){
 const y=3+rise;
 return {network:{width:3,material:'stone',sequence:[[14,3,1],0,1,[14,y,29]]},
 design:{bounds,rooms:[[[10,3,6],[8,6,8],'wood','concrete','wood'],[[10,y,14],[12,6,10],'wood','concrete','wood']],form:[['profile','+','wood','z',['room-top',0,[0,-1,0]],[[0,0,0,8,1],[7,0,0,8,1]]],['profile','+','wood','z',['room-top',1,[0,-1,0]],[[0,0,0,12,1],[9,0,0,12,1]]]],ops:[['box','+','stone',[0,0,0],[32,3,32]]]},landforms:[],facade:[],details:[],assumptions:[],explanation:'Independent ordered route geometry test'};
}
const sha=b=>createHash('sha256').update(b).digest('hex');
function review(d,brief='Independent ordered route geometry test'){const raw=Buffer.from(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(d)}}]}));return check(raw,sha(raw),brief)}
function inspect(d,name){
 const r=review(d),scene=compileDesign(r.source),net=lowerOrderedNetwork(d.network,d.design.rooms,d.design.bounds),route=resolveConnectionGraph(d.design.rooms,net,d.design.bounds);
 assert.ok(verifyCompiled(r.source,scene));assert.equal(scene.worldContacts,0);
 assert.ok(r.report.rooms.every(q=>q.filled===0));
 const g=assessGeometry(scene.primitives,[route.reservation.path[0],route.reservation.path[Math.floor(route.reservation.path.length/2)],route.reservation.path.at(-1)],d.design.bounds);
 assert.equal(g.floating,0);assert.equal(g.route,'connected-markers');
 const cells=new Set(scene.primitives.map(p=>p.slice(0,3).join(',')));
 for(const p of route.reservation.columns.values()){assert.ok(cells.has(p.join(',')));for(let h=1;h<=3;h++)assert.ok(!cells.has([p[0],p[1]+h,p[2]].join(',')))}
 const row={name,voxels:scene.stats.voxels,parts:r.source.elements.length,steps:r.report.route.steps,crossings:r.report.verifiedCrossings,branches:r.report.verifiedBranches,geometry:scene.geometrySha256,floating:g.floating,net};
 console.log(JSON.stringify(row));
 if(name==='library-up'&&!fs.existsSync(new URL('ordered-source.json',import.meta.url)))fs.writeFileSync(new URL('ordered-source.json',import.meta.url),JSON.stringify(r.source,null,2),{flag:'wx'});
 return row;
}
test('direct aligned rooms, ascent descent and level',()=>{for(const [rise,name] of [[1,'library-up'],[-1,'library-down'],[0,'library-level']])assert.equal(inspect(doc(rise),name).crossings,4)});
test('room indices and anchors reverse without a second endpoint declaration',()=>{
 const d=doc();d.network.sequence.reverse();assert.equal(inspect(d,'reverse').crossings,4);
});
test('branch preserves one connection to side room',()=>{
 const d=doc(0);d.design.rooms.push([[1,3,6],[10,6,8],'wood','stone','wood']);
 d.network.branches=[[1,2]];
 const r=inspect(d,'branch');assert.equal(r.crossings,4);assert.equal(r.branches,1);
 const blocked=structuredClone(d);blocked.details=[[0,[0,0,1],[1,3,5],'wood']];assert.throws(()=>review(blocked),/DETAIL_BLOCKS_OR_OVERWRITES|ORDERED_BRANCH_BLOCKED|ORDERED_BRANCH_UNREACHABLE/);
 const high=structuredClone(d);high.design.rooms[2][0][1]++;assert.throws(()=>review(high),/ORDERED_BRANCH_LEVEL_ROOM/);
});
test('outdoor-only route and no named nodes',()=>{
 const d=doc();d.design.rooms=[];d.design.form=[['profile','+','stone','z',[2,3,2],[[0,0,0,4,1],[8,0,0,4,2]]]];
 d.network.sequence=[[14,2,1],[14,2,10],[14,3,29]];
 assert.equal(inspect(d,'terrain').crossings,0);
});
test('courtyard remains outdoor, not an extra room',()=>{
 const d=doc(0);d.design.rooms[1][0][2]=20;d.design.rooms[1][1][2]=7;
 d.design.form[1][5][1][0]=6;
 d.network.sequence=[[14,3,1],0,[14,3,17],1,[14,3,30]];
 assert.equal(inspect(d,'courtyard').crossings,4);
});
test('reject contradictory, unsupported, ambiguous and missing declarations',()=>{
 for(const [name,mut,err] of [
 ['legacy mix',d=>d.network.from='road',/ORDERED_FIELDS/],
 ['indoor terminus',d=>d.network.sequence[0]=0,/ORDERED_OUTDOOR_TERMINI/],
 ['duplicate room',d=>d.network.sequence.splice(2,0,0),/ORDERED_ROOM/],
 ['missing room',d=>d.network.sequence.splice(2,1),/ORDERED_UNCONNECTED_ROOM/],
 ['outside',d=>d.network.sequence[0]=[32,3,1],/ORDERED_POINT_BOUNDS/],
 ['gap',d=>d.design.rooms[1][0][2]++,/ORDERED_NO_FEASIBLE_FACE/],
 ['steep',d=>d.design.rooms[1][0][1]+=2,/ORDERED_NO_FEASIBLE_FACE/],
 ['ambiguous',d=>d.network.sequence[0]=[8,3,4],/ORDERED_AMBIGUOUS_FACE/],
 ]){const d=doc();mut(d);assert.throws(()=>review(d),err,name)}
});
test('legacy raw failed response must remain failed and unchanged',()=>{
 const f=path.join(process.env.USERPROFILE,'Desktop/mab_output/chat_adjacent_spaces_20261206/library-genuine-candidate/qwen4-original-response.json');
 const raw=fs.readFileSync(f);
 assert.equal(sha(raw),'d1db22ff65f71986853c955f45ccd56343f45afc344f4dd3cd450f7fcb49ca6c');
 assert.throws(()=>check(raw,sha(raw),'Unmodified original'),/GRAPH_TERMINI/);
});
