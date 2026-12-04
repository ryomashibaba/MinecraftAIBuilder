import {createHash} from 'node:crypto';
import {prepareGenericStructuredFormatCandidate} from '../source/ai/v46-generic-structured-format-candidate.mjs';
import {estimateStudioResourceBudget} from './r125-studio-resource-budget.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const sha=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const ownerSettings={
 model:'qwen3:14b',endpoint:'http://127.0.0.1:11435/v1/chat/completions',maxOutputTokens:4096
};

/**
 * Offline bridge between prepared schema bytes and the existing budget estimator.
 * Rebuild the candidate rather than accepting an arbitrary caller-supplied body.
 * Historical samples and tokenizer measurements are explicitly not verified by
 * this code. The receipt contains no prompt, wire body, or approval token.
 */
export async function inspectOwnedStructuredCandidate({
 prompt,boundsLimit,previousDesign=null,editBox=null,runtimeSha256,tokenObservation,history,current
}={}){
 const draft=await prepareGenericStructuredFormatCandidate({
  prompt,boundsLimit,previousDesign,editBox,...ownerSettings
 });
 const format=JSON.parse(draft.body).response_format;
 const responseSchemaSha256=hash(JSON.stringify(format.json_schema.schema));
 // "Same response format" in the legacy estimator means the protocol type
 // (json_schema), not the constraint grammar. Do not treat an unrelated author
 // schema or r125 calibration payload as matching this schema.
 const historySchemaSha256=history?.responseSchemaSha256;
 const historySchemaScope=history?.responseFormat!=='json_schema'?'DIFFERENT_OR_UNKNOWN_FORMAT':
  !sha(historySchemaSha256)?'SCHEMA_DIGEST_MISSING':
  historySchemaSha256!==responseSchemaSha256?'DIFFERENT_SCHEMA':'SAME_SCHEMA_DIGEST_ONLY';
 const receipt={
  schema:'r125-studio-structured-offline-preflight-v1',
  requestSha256:draft.requestSha256,referenceRequestSha256:draft.referenceRequestSha256,
  responseSchemaSha256,historySchemaScope,dispatchAllowed:false,
  resourceSafetyCertified:false,inferenceMemoryPeakCalibrated:false,modelPostCount:0
 };
 const estimates=estimateStudioResourceBudget({wireBody:draft.body,requestSha256:draft.requestSha256,
  runtimeSha256,tokenObservation,history,current});
 // Never emit a numeric budget outcome when its tokenizer was not measured
 // against the exact schema as well as this wire digest. The schema digest is
 // also reported separately for binding the offline grammar conversion.
 if(estimates.reason==='INPUT_TOKEN_BOUND_UNKNOWN_OR_TOO_LARGE'||
    (estimates.requiredMiB&&tokenObservation?.responseSchemaSha256!==responseSchemaSha256))
  return {...receipt,status:'HOLD',reason:'EXACT_STRUCTURED_TOKEN_OBSERVATION_REQUIRED'};
 return {...receipt,status:estimates.status,reason:estimates.reason,
  ...(estimates.requiredMiB?
   {requiredMiB:estimates.requiredMiB,deficitMiB:estimates.deficitMiB}:{}),
  ...(estimates.responseFormatScope?{historicalProtocolScope:estimates.responseFormatScope}:{})};
}
