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
 assert.equal(branches.length,15);
 const select=(s,m)=>branches.find(v=>v.properties.shape.enum[0]===s&&v.properties.mode.enum[0]===m);
 for(const v of branches){
  assert.equal(v.additionalProperties,false);
  assert.equal(v.required.includes('material'),v.properties.mode.enum[0]==='add');
  if(v.properties.mode.enum[0]==='cut')assert(!Object.hasOwn(v.properties,'material'));
 }
 assert.deepEqual(select('staircase','add').properties.axis.enum,['x','z']);
 assert.deepEqual(select('cylinder','add').properties.axis.enum,['x','y','z']);
 assert.equal(select('staircase','cut'),undefined);
 assert.equal(schema.properties.design.properties.bounds.properties.height.maximum,24);
 const wide=branches.find(v=>v.properties.shape.enum[0]==='beam'&&v.properties.mode.enum[0]==='add'&&v.properties.thickness.enum[0]===2);
 assert.deepEqual(wide?.properties.start.prefixItems.map(v=>[v.minimum,v.maximum]),[[2,37],[2,21],[2,37]]);
});
