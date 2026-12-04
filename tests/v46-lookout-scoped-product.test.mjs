import test from 'node:test';
import assert from 'node:assert/strict';
import {generateGenericReview,replayGenericReviewResponse} from '../source/ai/v46-generic-review.mjs';

test('json_object accepts a hollow lookout and only its scoped doorway revision',async()=>{
 const tower={
  schema:'minecraftaibuilder-b143-building-dsl-v1',id:'round-lookout',title:'Waterside lookout',
  brief:'An open lower entrance and walkable upper deck.',bounds:{width:24,height:18,depth:24},designOnly:true,
  elements:[
   {id:'body',shape:'cylinder',mode:'add',material:'stone',origin:[10,1,10],axis:'y',radius:5,length:10,shell:1},
   {id:'deck',shape:'cylinder',mode:'add',material:'wood',origin:[10,8,10],axis:'y',radius:5,length:1},
   {id:'door',shape:'box',mode:'cut',origin:[9,1,5],size:[3,4,2]},
   {id:'stairs',shape:'staircase',mode:'add',material:'wood',origin:[8,1,8],axis:'z',direction:1,width:2,steps:7,treadDepth:1}
  ]
 };
 const editBox={min:[8,1,5],max:[12,5,6]},modified=structuredClone(tower);
 modified.elements[2]={...modified.elements[2],origin:[8,1,5],size:[5,5,2]};
 const envelope=d=>JSON.stringify({design:d,explanation:'Review-only tower geometry.',assumptions:[]});
 let calls=0;
 const make=(source,extra={})=>generateGenericReview({
  model:'test-local',prompt:'Design a waterside lookout with a hollow tower.',boundsLimit:tower.bounds,...extra,
  fetcher:async(_,init)=>{
   calls++;
   const body=JSON.parse(init.body),wire=JSON.parse(body.messages[1].content);
   assert.deepEqual(body.response_format,{type:'json_object'});
   assert.deepEqual(wire.effectiveBoundsLimit,tower.bounds);
   if(extra.editBox)assert.deepEqual(wire.editBox,editBox);
   return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:envelope(source)}}]})};
  }
 });
 const old=await make(tower),next=await make(modified,{previousDesign:tower,editBox});
 const has=(r,x,y,z)=>r.scene.primitives.some(([a,b,c])=>a===x&&b===y&&c===z);
 assert.deepEqual([has(old,10,5,10),has(old,10,3,5),has(old,10,8,10),has(old,8,7,14),
  has(old,10,5,5),has(next,10,5,5)],[false,false,true,true,true,false]);
 assert.equal(next.revisionDelta.outsideChanges,0);
 assert.ok(next.revisionDelta.counts.removed>0);
 assert.equal(next.revisionDelta.counts.added,0);
 assert.equal(next.scene.worldContacts,0);
 const replay=replayGenericReviewResponse(envelope(modified),{finishReason:'stop',boundsLimit:tower.bounds,previousDesign:tower,editBox});
 assert.equal(replay.scene.sourceSha256,next.scene.sourceSha256);
 assert.equal(replay.scene.geometrySha256,next.scene.geometrySha256);
 assert.deepEqual(replay.revisionDelta,next.revisionDelta);
 const denied=structuredClone(modified);
 denied.elements[0].material='concrete';
 await assert.rejects(make(denied,{previousDesign:tower,editBox}),/REVISION_OUTSIDE_EDIT_BOX/);
 assert.equal(calls,3);
});
