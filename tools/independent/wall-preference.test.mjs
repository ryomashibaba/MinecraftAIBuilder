import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {allocateWallInserts} from './candidate/wall-preference.mjs';
import {deriveWallInserts} from './candidate/wall-insert.mjs';
import {check} from './candidate/review.mjs';
import {lowerOrderedNetwork} from './candidate/ordered-network.mjs';
import {resolveConnectionGraph} from './candidate/connection-graph.mjs';
const bounds={width:32,height:20,depth:32};
const doc={design:{bounds,rooms:[[[6,3,6],[12,7,12],'stone','stone','wood']]}};
const network={doors:[[0,'-z',4,3]]};
test('window preference shifts only along original wall',()=>{
 const a=[[0,'-z',40,3,1,2,'glass']];
 assert.throws(()=>deriveWallInserts(doc,a,network),/WALL_INSERT_OVERLAP/);
 const r=allocateWallInserts(doc,a,network);
 assert.equal(r.report.moved,1);assert.equal(r.inserts[0][1],'-z');
 assert.deepEqual(r.inserts[0].slice(3),a[0].slice(3));
 assert.deepEqual(r.ops,deriveWallInserts(doc,r.inserts,network));
});
test('identical opening with matching optional relief is combined',()=>{
 const a=[0,'+z',50,2,2,2,'glass'],b=[...a,[1,'wood','top']];
 const r=allocateWallInserts(doc,[a,b],network);
 assert.equal(r.report.distinct,1);assert.deepEqual(r.inserts,[b]);
 assert.deepEqual(r.ops,deriveWallInserts(doc,[b],network));
});
test('valid exact opening unchanged; contradictions and impossible widths rejected',()=>{
 const a=[0,'+z',50,2,2,2,'glass'];
 assert.deepEqual(allocateWallInserts(doc,[a],network).ops,deriveWallInserts(doc,[a],network));
 assert.throws(()=>allocateWallInserts(doc,[a,[...a.slice(0,6),'metal']],network),/WALL_PREFERENCE_CONFLICTING_FILL/);
 assert.throws(()=>allocateWallInserts(doc,[[...a,[1,'wood','top']],[...a,[2,'wood','top']]],network),/WALL_PREFERENCE_CONFLICTING_RELIEF/);
 assert.throws(()=>allocateWallInserts(doc,[[0,'-z',50,10,1,2,'glass']],network),/WALL_INSERT_OVERLAP/);
});
test('original stays rejected; opt-in diagnostic cannot be called genuine success',()=>{
 const p=new URL('../chat_dynamic_port_20261206/library-genuine-candidate/qwen4-original-response.json',import.meta.url);
 const raw=fs.readFileSync(p),sha=b=>createHash('sha256').update(b).digest('hex');
 assert.equal(sha(raw),'088288f01eb76bd4e0e2dcb533d843e53592ab9729bc4ae091537de9b883f99f');
 assert.throws(()=>check(raw,sha(raw),'Original'),/WALL_INSERT_OVERLAP/);
 const d=JSON.parse(JSON.parse(raw).choices[0].message.content);
 d.network.facadePlacement='preferred';
 const it=resolveConnectionGraph(d.design.rooms,lowerOrderedNetwork(d.network,d.design.rooms,d.design.bounds),d.design.bounds,{enforceShell:true});
 assert.throws(()=>allocateWallInserts(d,d.facade,it),/WALL_INSERT_OVERLAP/); console.log(JSON.stringify({diagnostic:'opt-in copy still rejected; no feasible wall allocation',error:'WALL_INSERT_OVERLAP'}));
 const b=Buffer.from(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(d)}}]}));
 try{const out=check(b,sha(b),'DIAGNOSTIC_COPY_ONLY');console.log(JSON.stringify({diagnostic:'reinterpreted copy',report:out.report}))}catch(e){console.log(JSON.stringify({diagnostic:'reinterpreted copy still rejected',error:e.message}))}
});
