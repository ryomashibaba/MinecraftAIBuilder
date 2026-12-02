import {createHash} from 'node:crypto';
import {createB198GLocalModelAdapter,effectiveB143Bounds,readGenericB143Proposal} from './b198g-local-model-adapter.mjs';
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
 return compileGenericProposal(proposal,previousDesign);
}

function compileGenericProposal(proposal,previousDesign){
 if(previousDesign!==null&&proposal.design.id!==previousDesign.id)
  throw Error('V46_GENERIC_REVISION_ID_CHANGED');
 const scene=compileDesign(proposal.design);
 return {...proposal,scene};
}


/**
 * Inspect exact, complete model text without a new inference. Useful for
 * diagnosing saved responses. Not a Studio receipt or provenance proof.
 * No caller transport, approvals, files, model or world access.
 */
export function replayGenericReviewResponse(raw,{finishReason,boundsLimit,previousDesign=null}={}){
 if(typeof raw!=='string'||raw.length<10||raw.length>60000)
  throw Error('V46_GENERIC_REPLAY_CONTENT');
 if(finishReason!=='stop')throw Error('V46_GENERIC_REPLAY_NOT_COMPLETE');
 if(previousDesign!==null)compileDesign(previousDesign);
 const proposal=readGenericB143Proposal(raw,effectiveB143Bounds(boundsLimit));
 return {...compileGenericProposal(proposal,previousDesign),mode:'offline-replay',
  responseSha256:createHash('sha256').update(raw).digest('hex'),modelPostCount:0,
  worldWrites:0,reviewOnly:true};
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

/**
 * Adapter for the existing PRIVATE owned runner. Its fetcher must be the
 * runner's already-monitored single-POST transport; this function adds no
 * lock, resource policy, service lifecycle, or approval substitute.
 */
export async function runGenericReviewUnderOwner(options={}, {
 request,projectLease,verifyExactRequestApproval,fetcher,signal,onRawModelResponse
}={}){
 if(!request||typeof request.requestSha256!=='string'||
    typeof projectLease?.assertHeld!=='function'||
    typeof verifyExactRequestApproval!=='function'||typeof fetcher!=='function')
  throw Error('V46_GENERIC_EXISTING_OWNER_BINDINGS_REQUIRED');
 let dispatched=false;
 const checkedFetch=async(url,init)=>{
  if(dispatched||init.method!=='POST'||init.redirect!=='error'||
     createHash('sha256').update(String(init.body??'')).digest('hex')!==request.requestSha256)
   throw Error('V46_GENERIC_EXACT_REQUEST_MISMATCH');
  if(signal?.aborted||await projectLease.assertHeld()!==true)
   throw Error('V46_GENERIC_OWNER_CANCELLED_OR_LEASE_LOST');
  const allowed=await verifyExactRequestApproval({requestSha256:request.requestSha256,
   model:request.model,endpoint:url,maxPosts:1,automaticRetries:0,
   purpose:'GENERIC_B143_REVIEW',mode:request.mode,
   effectiveBoundsLimit:request.effectiveBoundsLimit});
  if(allowed!==true)throw Error('V46_GENERIC_EXACT_REQUEST_APPROVAL_REQUIRED');
  if(signal?.aborted||await projectLease.assertHeld()!==true)
   throw Error('V46_GENERIC_OWNER_CANCELLED_OR_LEASE_LOST');
  dispatched=true;
  const combined=signal?AbortSignal.any([signal,init.signal]):init.signal;
  return fetcher(url,{...init,signal:combined});
 };
 const result=await generateGenericReview({...options,fetcher:checkedFetch,signal,
  onRawModelResponse});
 if(!dispatched)throw Error('V46_GENERIC_OWNER_DISPATCH_MISSING');
 return {...result,requestSha256:request.requestSha256,modelPostCount:1,
  worldWrites:0,reviewOnly:true};
}
