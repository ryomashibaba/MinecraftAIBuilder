import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareGenericReviewRequest,runGenericReviewUnderOwner} from '../source/ai/v46-generic-review.mjs';

test('zero-boundary scope has identical wire, runtime and persisted coordinates',async()=>{
 const previousDesign={
  schema:'minecraftaibuilder-b143-building-dsl-v1',id:'edge-zero',title:'Shed',
  brief:'Zero-edge fixture.',bounds:{width:8,height:8,depth:8},
  elements:[{id:'floor',shape:'box',mode:'add',material:'stone',origin:[0,0,0],size:[1,1,1]}],
  designOnly:true
 };
 const next=structuredClone(previousDesign);
 next.elements[0].material='wood';
 const editBox={min:[-0,-0,-0],max:[-0,-0,-0]};
 const positive={min:[0,0,0],max:[0,0,0]};
 const opts={model:'test-local',prompt:'Change stone edge floor to wood.',
  boundsLimit:previousDesign.bounds,previousDesign,editBox};
 const request=await prepareGenericReviewRequest(opts);
 assert.equal(request.requestSha256,(await prepareGenericReviewRequest({...opts,editBox:positive})).requestSha256);
 let calls=0;
 const result=await runGenericReviewUnderOwner(opts,{
  request,projectLease:{assertHeld:()=>true},verifyExactRequestApproval:()=>true,
  fetcher:async(_,init)=>{
   calls++;
   assert.deepEqual(JSON.parse(JSON.parse(init.body).messages[1].content).editBox,positive);
   const content=JSON.stringify({design:next,explanation:'Review only.',assumptions:[]});
   return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content}}]})};
  }
 });
 assert.deepEqual(result.editBox,request.editBox);
 assert.deepEqual(result.editBox,JSON.parse(JSON.stringify(result.editBox)));
 assert.equal(result.revisionDelta.counts.replaced,1);
 assert.equal(result.revisionDelta.outsideChanges,0);
 assert.equal(calls,1);
 assert.equal(Object.is(editBox.min[0],-0),true);
});
