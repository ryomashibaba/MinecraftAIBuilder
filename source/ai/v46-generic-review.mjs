import {createHash} from 'node:crypto';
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


/**
 * Prepare exactly the same request as generateGenericReview, without model I/O.
 * The owner can use the digest to bind a user action to the request it dispatches.
 * This is not an approval or a reservation and never grants access to a model.
 */
export async function prepareGenericReviewRequest(options={}, {onWireBody=null}={}){
 if(onWireBody!==null&&typeof onWireBody!=='function')
  throw Error('V46_GENERIC_WIRE_CALLBACK_INVALID');
 let captured=null;
 const stop=new Error('V46_GENERIC_PREPARE_CAPTURED');
 try{
  await generateGenericReview({
   ...options,fetcher:async(url,init)=>{
    if(captured!==null||init.method!=='POST'||init.redirect!=='error'||
       typeof init.body!=='string')throw Error('V46_GENERIC_PREPARE_BOUNDARY');
    captured={endpoint:url,body:init.body};
    throw stop;
   }
  });
  throw Error('V46_GENERIC_PREPARE_UNEXPECTED_SUCCESS');
 }catch(error){if(error!==stop||captured===null)throw error;}
 const payload=JSON.parse(captured.body);
 const input=JSON.parse(payload.messages[1].content);
 if(onWireBody)await onWireBody(captured.body);
 return {schema:'mab-generic-review-request-v1',mode:input.mode,
  model:payload.model,endpoint:captured.endpoint,
  effectiveBoundsLimit:input.effectiveBoundsLimit,
  maxOutputTokens:payload.max_tokens??null,
  requestSha256:createHash('sha256').update(captured.body).digest('hex'),
  modelPostCount:0};
}
