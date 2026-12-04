import test from 'node:test';
import assert from 'node:assert/strict';
import {compileDesign} from '../source/ai/b143-building-dsl.mjs';
import {readGenericB143Proposal} from '../source/ai/b198g-local-model-adapter.mjs';
import {replayGenericReviewResponse} from '../source/ai/v46-generic-review.mjs';
import {parseUnambiguousJson} from '../source/ai/v46-unambiguous-json.mjs';

const design={schema:'minecraftaibuilder-b143-building-dsl-v1',id:'unicode-tower',
 title:'湖畔',brief:'独立試験',bounds:{width:8,height:8,depth:8},designOnly:true,
 elements:[{id:'tower',shape:'box',mode:'add',material:'stone',origin:[0,0,0],size:[2,3,2]}]};
const proposal=(title,explanation='Review only.',assumptions=[])=>JSON.stringify({design:{...design,title},explanation,assumptions});
test('owned and offline paths hold unpaired Unicode before offering a Studio SOURCE',()=>{
 const raw=[
  proposal('湖畔'+String.fromCharCode(0xd800)),
  proposal('湖畔','Note '+String.fromCharCode(0xdfff)),
  proposal('湖畔','Review only.',[String.fromCharCode(0xd800)])
 ];
 for(const value of raw){
  assert.throws(()=>readGenericB143Proposal(value,design.bounds),/B198A_MODEL_RESPONSE_NOT_JSON/);
  assert.throws(()=>replayGenericReviewResponse(value,{finishReason:'stop',boundsLimit:design.bounds}),/B198A_MODEL_RESPONSE_NOT_JSON/);
 }
 assert.throws(()=>parseUnambiguousJson('{"\\ud800":1}'),/Unpaired Unicode surrogate/);
});
test('legal Japanese, direct or escaped supplementary glyphs, and literal backslashes survive',()=>{
 const normal=proposal('🗼湖畔');
 const escaped=normal.replace('🗼',String.raw`\ud83d\uddfc`);
 const get=text=>readGenericB143Proposal(text,design.bounds);
 assert.equal(get(normal).design.title,'🗼湖畔');
 assert.deepEqual(compileDesign(get(normal).design),compileDesign(get(escaped).design));
 const text=String.raw`literal \ud800 remains`;
 assert.equal(get(proposal('湖畔',text)).explanation,text);
 assert.throws(()=>parseUnambiguousJson('{"a":1,"\\u0061":2}'),/Duplicate JSON member/);
});
