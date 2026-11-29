import {createB198GLocalModelAdapter} from './b198g-local-model-adapter.mjs';
import {compileDesign} from './b143-building-dsl.mjs';

/**
 * Single generic generation -> validated B143 review scene.
 * Transport is explicitly supplied by the caller. The production owner must
 * provide its authorized, exclusive, monitored transport; no default POST,
 * fallback, automatic retries, model loading, file or world writes here.
 * A fixture transport is supported for offline tests, never proof of inference.
 */
export async function generateGenericReview({
 model,endpoint,prompt,boundsLimit,previousDesign=null,
 fetcher,signal,timeoutMs,maxOutputTokens,reasoningEffort,onRawModelResponse
}={}){
 if(typeof fetcher!=='function')throw Error('V46_GENERIC_TRANSPORT_REQUIRED');
 if(signal?.aborted)throw Error('V46_GENERIC_CANCELLED');
 let dispatched=false;
 const transport=async(url,init)=>{
  if(dispatched)throw Error('V46_GENERIC_SECOND_REQUEST');
  if(signal?.aborted)throw Error('V46_GENERIC_CANCELLED');
  dispatched=true;
  const combined=signal?AbortSignal.any([signal,init.signal]):init.signal;
  return fetcher(url,{...init,signal:combined});
 };
 const generate=createB198GLocalModelAdapter({
  model,endpoint,fetcher:transport,timeoutMs,maxOutputTokens,
  reasoningEffort,onRawModelResponse,designMode:'generic'
 });
 const proposal=await generate({
  mode:previousDesign===null?'creation':'revision',prompt,boundsLimit,
  previousDesign,attempt:1,maxAttempts:1
 });
 if(signal?.aborted)throw Error('V46_GENERIC_CANCELLED');
 if(previousDesign!==null&&proposal.design.id!==previousDesign.id)
  throw Error('V46_GENERIC_REVISION_ID_CHANGED');
 const scene=compileDesign(proposal.design);
 return {...proposal,scene};
}
