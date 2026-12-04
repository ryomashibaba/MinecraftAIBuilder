import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {prepareGenericReviewRequest,runGenericReviewUnderOwner} from '../source/ai/v46-generic-review.mjs';
import {genericB143ResponseSchema,prepareGenericStructuredFormatCandidate} from '../source/ai/v46-generic-structured-format-candidate.mjs';

const options={model:'qwen3:14b',prompt:'Design a lakeside observation centre.',boundsLimit:{width:40,height:24,depth:40},maxOutputTokens:4096};
const digest=body=>createHash('sha256').update(body).digest('hex');
test('offline constrained form binds new bytes while the operational request remains unchanged',async()=>{
 let original;
 const base=await prepareGenericReviewRequest(options,{onWireBody:b=>{original=b;}});
 let attempts=0;
 const candidate=await prepareGenericStructuredFormatCandidate({...options,fetcher:()=>{attempts++;throw Error('UNEXPECTED_IO');}});
 const before=JSON.parse(original), after=JSON.parse(candidate.body);
 assert.equal(candidate.referenceRequestSha256,base.requestSha256);
 assert.equal(digest(original),base.requestSha256);
 assert.equal(digest(candidate.body),candidate.requestSha256);
 assert.notEqual(candidate.requestSha256,base.requestSha256);
 assert.deepEqual({...after,response_format:before.response_format},before);
 assert.equal(after.response_format.type,'json_schema');
 assert.equal(candidate.dispatchAllowed,false);
 assert.equal(attempts,0);
 assert.equal(candidate.modelPostCount,0);
});
test('structured candidate SHA cannot pass the current owner and makes zero transport calls',async()=>{
 const candidate=await prepareGenericStructuredFormatCandidate(options);
 const base=await prepareGenericReviewRequest(options);
 let called=0;
 await assert.rejects(runGenericReviewUnderOwner(options,{
  request:{...base,requestSha256:candidate.requestSha256},
  projectLease:{assertHeld:()=>true},verifyExactRequestApproval:()=>true,
  fetcher:()=>{called++;throw Error('UNEXPECTED_IO');}
 }),/V46_GENERIC_EXACT_REQUEST_MISMATCH/);
 assert.equal(called,0);
});
test('shape, material and beam thickness rules reflect declared request limits',()=>{
 const schema=genericB143ResponseSchema(options.boundsLimit);
 const branches=schema.properties.design.properties.elements.items.anyOf;
 const stairs=branches.filter(v=>v.properties.shape.enum[0]==='staircase');
 assert.equal(stairs.length,12);
 assert.equal(branches.length-stairs.length,22);
 const depth3=stairs.find(v=>v.properties.axis.enum[0]==='z'&&
  v.properties.direction.enum[0]===1&&v.properties.treadDepth.enum[0]===3);
 assert.equal(depth3?.properties.origin.prefixItems[2].maximum,34);
 assert.equal(depth3?.properties.steps.maximum,13);
 const select=(s,m)=>branches.find(v=>v.properties.shape.enum[0]===s&&v.properties.mode.enum[0]===m);
 for(const v of branches){
  assert.equal(v.additionalProperties,false);
  assert.equal(v.required.includes('material'),v.properties.mode.enum[0]==='add');
  if(v.properties.mode.enum[0]==='cut')assert(!Object.hasOwn(v.properties,'material'));
 }
 const selectedAxes=shape=>branches.filter(v=>v.properties.shape.enum[0]===shape&&
  v.properties.mode.enum[0]==='add').flatMap(v=>v.properties.axis.enum);
 assert.deepEqual([...new Set(selectedAxes('staircase'))],['x','z']);
 assert.deepEqual(selectedAxes('cylinder'),['x','y','z']);
 assert.equal(select('staircase','cut'),undefined);
 assert.equal(schema.properties.design.properties.bounds.properties.height.maximum,24);
 const wide=branches.find(v=>v.properties.shape.enum[0]==='beam'&&v.properties.mode.enum[0]==='add'&&v.properties.thickness.enum[0]===2);
 assert.deepEqual(wide?.properties.start.prefixItems.map(v=>[v.minimum,v.maximum]),[[2,37],[2,21],[2,37]]);
});

test('minimum and asymmetric envelopes retain only possible axis variants',()=>{
 const forms=cap=>genericB143ResponseSchema(cap).properties.design.properties.elements.items.anyOf;
 const torusAxes=cap=>forms(cap).filter(v=>v.properties.shape.enum[0]==='torus'&&v.properties.mode.enum[0]==='add')
  .flatMap(v=>v.properties.axis.enum);
 assert.deepEqual(torusAxes({width:8,height:8,depth:8}),[]);
 assert.deepEqual(torusAxes({width:8,height:9,depth:9}),['x']);
 assert.deepEqual(torusAxes({width:9,height:8,depth:9}),['y']);
 assert.deepEqual(torusAxes({width:9,height:9,depth:8}),['z']);
 for(const v of forms({width:8,height:8,depth:8})){
  for(const field of Object.values(v.properties)){
   if(field.prefixItems)for(const coordinate of field.prefixItems)
    assert.ok(coordinate.minimum<=coordinate.maximum);
  }
 }
});

const originalDesign={
 schema:'minecraftaibuilder-b143-building-dsl-v1',id:'old-building',title:'旧案',brief:'試験の元案',
 bounds:{width:12,height:10,depth:14},designOnly:true,elements:[
  {id:'floor',shape:'box',mode:'add',material:'stone',origin:[0,0,0],size:[7,1,7]}
 ]
};
test('scope-aware wire grammar locks reviewed identity and envelope without changing the live preparation',async()=>{
 const editBox={min:[1,1,1],max:[2,2,2]};
 const opts={...options,previousDesign:structuredClone(originalDesign),editBox};
 let live;
 const reference=await prepareGenericReviewRequest(opts,{onWireBody:x=>{live=x}});
 const draft=await prepareGenericStructuredFormatCandidate(opts);
 const body=JSON.parse(draft.body);
 const schema=body.response_format.json_schema.schema.properties.design.properties;
 assert.deepEqual(schema.id.enum,['old-building']);
 assert.deepEqual(schema.bounds.properties,{
  width:{type:'integer',minimum:12,maximum:12},height:{type:'integer',minimum:10,maximum:10},
  depth:{type:'integer',minimum:14,maximum:14}
 });
 const box=schema.elements.items.anyOf.find(x=>x.properties.shape.enum[0]==='box');
 assert.deepEqual(box.properties.origin.prefixItems.map(x=>x.maximum),[11,9,13]);
 assert.equal(draft.referenceRequestSha256,reference.requestSha256);
 assert.deepEqual(body.messages,JSON.parse(live).messages);
 assert.equal(JSON.parse(live).response_format.type,'json_object');
 assert.equal(draft.dispatchAllowed,false);
 assert.equal(draft.modelPostCount,0);
 let posted=0;
 await assert.rejects(runGenericReviewUnderOwner(opts,{
  request:{...reference,requestSha256:draft.requestSha256},
  projectLease:{assertHeld:()=>true},verifyExactRequestApproval:()=>true,
  fetcher:()=>{posted++;throw Error('UNEXPECTED_IO')}
 }),/V46_GENERIC_EXACT_REQUEST_MISMATCH/);
 assert.equal(posted,0);
});
test('unscoped revisions may still enlarge the envelope but cannot rename the original',async()=>{
 const draft=await prepareGenericStructuredFormatCandidate({...options,previousDesign:originalDesign});
 const design=JSON.parse(draft.body).response_format.json_schema.schema.properties.design.properties;
 assert.deepEqual(design.id.enum,['old-building']);
 assert.deepEqual(design.bounds.properties.width,{type:'integer',minimum:8,maximum:40});
 const next=await prepareGenericStructuredFormatCandidate({...options,previousDesign:{...originalDesign,id:'next-building'}});
 assert.notEqual(next.requestSha256,draft.requestSha256);
 assert.notEqual(next.referenceRequestSha256,draft.referenceRequestSha256);
});
