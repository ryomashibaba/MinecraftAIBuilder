import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectOwnedStructuredCandidate as inspect} from './r125-studio-structured-preflight.mjs';

const prompt='この文章は非公開の試験用。湖畔の自然観察センターを設計する。';
const boundsLimit={width:40,height:24,depth:40};
const runtimeSha256='a'.repeat(64);
const modelDigest='bdbd181c33f2ed1b31c972991882db3cf4d192569092138a7d29e973cd9debe8';
const current={ramFree:16000,commitHeadroom:46000,gpuFree:15987,gpuTotal:16384};
const sample={runtimeSha256,modelDigest,contextLength:16384,maxOutputTokens:4096,
 responseFormat:'json_schema',kvCacheType:'f16',flashAttention:false,parallel:1,maxLoadedModels:1,
 evidenceSha256:'b'.repeat(64),start:current,minimum:{ramFree:13000,commitHeadroom:36000,gpuFree:4000,gpuTotal:16384},
 placement:{sizeBytes:12949368339,sizeVramBytes:12949368339}};
const args={prompt,boundsLimit,runtimeSha256,current};
test('old approval request or an unrelated grammar cannot stand in for rendered structured tokens',async()=>{
 const prepared=await inspect({...args,history:sample});
 assert.equal(prepared.status,'HOLD');
 assert.equal(prepared.historySchemaScope,'SCHEMA_DIGEST_MISSING');
 assert.notEqual(prepared.requestSha256,prepared.referenceRequestSha256);
 const source={runtimeSha256,modelDigest,inputUpperBound:1800};
 const checks=[
  {...source,requestSha256:prepared.referenceRequestSha256,responseSchemaSha256:prepared.responseSchemaSha256},
  {...source,requestSha256:prepared.requestSha256,responseSchemaSha256:'e'.repeat(64)},
  {...source,requestSha256:prepared.requestSha256}
 ];
 for(const tokenObservation of checks){
  const result=await inspect({...args,history:sample,tokenObservation});
  assert.equal(result.status,'HOLD');
  assert.equal(result.reason,'EXACT_STRUCTURED_TOKEN_OBSERVATION_REQUIRED');
  assert.equal('requiredMiB' in result,false);
  assert.equal(result.dispatchAllowed,false);
 }
});
test('same protocol is estimated but never calibrated, and the receipt omits private request text',async()=>{
 const prepared=await inspect({...args,history:sample});
 const tokenObservation={runtimeSha256,modelDigest,inputUpperBound:1800,
  requestSha256:prepared.requestSha256,responseSchemaSha256:prepared.responseSchemaSha256};
 for(const [digest,scope] of [[undefined,'SCHEMA_DIGEST_MISSING'],['c'.repeat(64),'DIFFERENT_SCHEMA'],
     [prepared.responseSchemaSha256,'SAME_SCHEMA_DIGEST_ONLY']]){
  const receipt=await inspect({...args,history:{...sample,responseSchemaSha256:digest},tokenObservation});
  assert.equal(receipt.historySchemaScope,scope);
  assert.equal(receipt.historicalProtocolScope,'SAME_FORMAT');
  assert.equal(receipt.status,'ESTIMATE_ONLY');
  assert.equal(receipt.inferenceMemoryPeakCalibrated,false);
  assert.equal(receipt.resourceSafetyCertified,false);
  assert.equal(receipt.dispatchAllowed,false);
  assert.equal(receipt.modelPostCount,0);
  assert.ok(!JSON.stringify(receipt).includes(prompt)&&!('body' in receipt));
 }
 const lower=await inspect({...args,history:sample,tokenObservation,current:{...current,gpuFree:12000}});
 assert.equal(lower.status,'HOLD');
 assert.equal(lower.reason,'ESTIMATED_BUDGET_INSUFFICIENT');
 const newSize=await inspect({...args,boundsLimit:{...boundsLimit,depth:41},history:sample,tokenObservation});
 assert.equal(newSize.reason,'EXACT_STRUCTURED_TOKEN_OBSERVATION_REQUIRED');
});
