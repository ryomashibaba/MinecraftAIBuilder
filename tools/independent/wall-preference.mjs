import assert from 'node:assert/strict';
import {deriveWallInserts} from './wall-insert.mjs';
// A percentage is a preferred position on its specified wall, not authority
// to overwrite another opening. Preserve room, face, width, sill, height,
// material and relief. Identical opening requests denote the same aperture.
export function allocateWallInserts(doc,inserts,network){
 assert.ok(Array.isArray(inserts)&&inserts.length<=12,'WALL_INSERT_LIST');
 const rooms=doc.design.rooms,unique=[],byShape=new Map();
 for(const a of inserts){
  assert.ok(Array.isArray(a)&&a.length>=6&&a.length<=8,'WALL_INSERT_TUPLE');
  const [i,face,pct,w,sill,height,fill,hood]=a;
  assert.ok(Number.isSafeInteger(i)&&rooms[i]&&['-x','+x','-z','+z'].includes(face)&&Number.isSafeInteger(pct)&&pct>=0&&pct<=100,'WALL_INSERT_ANCHOR');
  const s=rooms[i][1],c=face[1]==='x'?2:0;
  assert.ok(Number.isSafeInteger(w)&&w>=1&&w<=s[c]-2&&Number.isSafeInteger(sill)&&sill>=1&&sill<=s[1]-2&&Number.isSafeInteger(height)&&height>=1&&height<=s[1]-1-sill,'WALL_INSERT_FITS');
  const k=JSON.stringify(a.slice(0,6));
  if(byShape.has(k)){
   const b=byShape.get(k);
   assert.equal(fill??null,b[6]??null,'WALL_PREFERENCE_CONFLICTING_FILL');
   if(hood!==undefined&&b[7]!==undefined)assert.deepEqual(hood,b[7],'WALL_PREFERENCE_CONFLICTING_RELIEF');
   if(hood!==undefined&&b[7]===undefined){b[6]=fill??null;b[7]=hood;}
  }else{const b=structuredClone(a);unique.push(b);byShape.set(k,b);}
 }
 // Stable order, exact positions first, bounded backtracking. Every candidate
 // is checked by the original wall/door/relief compiler, including collisions.
 const options=unique.map(a=>{
  const [i,face,pct,w]=a,span=rooms[i][1][face[1]==='x'?2:0]-2-w;
  const desired=Math.round(span*pct/100);
  return Array.from({length:span+1},(_,n)=>n).sort((x,y)=>Math.abs(x-desired)-Math.abs(y-desired)||x-y).map(n=>{
   const b=structuredClone(a);b[2]=n===desired?pct:Math.round(100*n/span);
   assert.equal(Math.round(span*b[2]/100),n,'WALL_PREFERENCE_PRECISION');
   return b;
  });
 });
 const recoverable=new Set(['WALL_INSERT_OVERLAP','WALL_RELIEF_BLOCKS_OPENING','WALL_RELIEF_REACHES_ANOTHER_ROOM','WALL_RELIEF_OUTSIDE_SITE']);
 let attempts=0,last;
 function search(i,chosen){
  if(i===options.length)return {inserts:chosen,ops:deriveWallInserts(doc,chosen,network)};
  for(const a of options[i]){
   if(++attempts>512)throw Error('WALL_PREFERENCE_SEARCH_BUDGET');
   const b=[...chosen,a];
   try{deriveWallInserts(doc,b,network);}catch(e){if(!recoverable.has(e.message))throw e;last=e;continue;}
   const out=search(i+1,b);if(out)return out;
  }
 }
 const result=search(0,[]);
 if(!result)throw last??Error('WALL_PREFERENCE_NO_PLACEMENT');
 const moved=result.inserts.filter((a,i)=>a[2]!==unique[i][2]).length;
 return {...result,report:{requested:inserts.length,distinct:unique.length,moved,attempts}};
}
