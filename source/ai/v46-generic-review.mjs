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
 model,endpoint,prompt,boundsLimit,previousDesign=null,editBox=null,
 fetcher,signal,timeoutMs,maxOutputTokens,reasoningEffort,onRawModelResponse
}={}){
 if(typeof fetcher!=='function')throw Error('V46_GENERIC_TRANSPORT_REQUIRED');
 if(signal?.aborted)throw Error('V46_GENERIC_CANCELLED');
 const scope=editBox===null?null:scopedEditContext(previousDesign,editBox,boundsLimit);
 if(scope)previousDesign=scope.previousDesign;
 else if(previousDesign!==null){
  // Unscoped revisions use the same original for dispatch and response
  // validation, even if a caller mutates its own object during the request.
  previousDesign=structuredClone(previousDesign);
  compileDesign(previousDesign);
 }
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
  previousDesign,attempt:1,maxAttempts:1,...(scope?{editBox:scope.editBox}:{})
 });
 if(signal?.aborted)throw Error('V46_GENERIC_CANCELLED');
 const result=compileGenericProposal(proposal,previousDesign);
 return scope?{...result,editBox:scope.editBox,
  revisionDelta:verifyScopedGeometry(scope,result.design,result.scene)}:result;
}

function compileGenericProposal(proposal,previousDesign){
 if(previousDesign!==null&&proposal.design.id!==previousDesign.id)
  throw Error('V46_GENERIC_REVISION_ID_CHANGED');
 const scene=compileDesign(proposal.design);
 return {...proposal,scene};
}

function validEditBox(box){
 const maxCoord=[127,95,127];
 const point=p=>Array.isArray(p)&&p.length===3&&
  maxCoord.every((max,i)=>Number.isSafeInteger(p[i])&&p[i]>=0&&p[i]<=max);
 return box&&typeof box==='object'&&Object.keys(box).length===2&&
  Object.hasOwn(box,'min')&&Object.hasOwn(box,'max')&&point(box.min)&&
  point(box.max)&&maxCoord.every((_,i)=>box.min[i]<=box.max[i]);
}

const orderedAxes=['width','height','depth'];
function scopedEditContext(previousDesign,editBox,boundsLimit){
 if(!previousDesign||!validEditBox(editBox))throw Error('V46_GENERIC_REPLAY_EDIT_BOX');
 const snapshot=structuredClone(previousDesign);
 const previous=compileDesign(snapshot);
 // JSON and the owned request SHA represent both signed zeros as 0.
 // Keep the same canonical integers in memory and in the persisted report.
 const canonicalPoint=p=>p.map(value=>value===0?0:value);
 const box={min:canonicalPoint(editBox.min),max:canonicalPoint(editBox.max)};
 const cap=effectiveB143Bounds(boundsLimit);
 if(orderedAxes.some((key,i)=>box.max[i]>=snapshot.bounds[key]||snapshot.bounds[key]>cap[key]))
  throw Error('V46_GENERIC_REPLAY_EDIT_BOX');
 return {previousDesign:snapshot,previous,editBox:box};
}

function verifyScopedGeometry(scope,design,scene){
 if(design.id!==scope.previousDesign.id)throw Error('V46_GENERIC_REVISION_ID_CHANGED');
 if(orderedAxes.some(key=>design.bounds[key]!==scope.previousDesign.bounds[key]))
  throw Error('V46_GENERIC_REVISION_BOUNDS_CHANGED');
 const delta=revisionVoxelDelta(scope.previous,scene,scope.editBox);
 if(delta.outsideChanges>0)throw Error('V46_GENERIC_REVISION_OUTSIDE_EDIT_BOX');
 return delta;
}

// Revalidate persisted review artifacts against the original source and box.
export function inspectScopedGenericRevision(previousDesign,design,editBox){
 return verifyScopedGeometry(scopedEditContext(previousDesign,editBox),design,compileDesign(design));
}

// The pinned B143 compiler emits unique cells in Y, Z, X order. Merge the
// two sorted streams without copying cells, and compare material, not just
// total volume or geometry hashes (which also bind source metadata).
function revisionVoxelDelta(previous,scene,box){
 const old=previous.primitives,next=scene.primitives;
 const counts={added:0,removed:0,replaced:0,unchanged:0};
 let outsideChanges=0,i=0,j=0;
 const change=(kind,cell)=>{
  counts[kind]++;
  if(box&&box.min.some((min,axis)=>cell[axis]<min||cell[axis]>box.max[axis]))outsideChanges++;
 };
 while(i<old.length||j<next.length){
  const a=old[i],b=next[j];
  const cmp=!a?1:!b?-1:a[1]-b[1]||a[2]-b[2]||a[0]-b[0];
  if(cmp<0){change('removed',a);i++;}
  else if(cmp>0){change('added',b);j++;}
  else{
   if(a[3]===b[3])counts.unchanged++;
   else change('replaced',b);
   i++;j++;
  }
 }
 return {previousSourceSha256:previous.sourceSha256,counts,
  sourceChanged:previous.sourceSha256!==scene.sourceSha256,
  voxelChanged:counts.added+counts.removed+counts.replaced>0,
  scopeChecked:box!==null,outsideChanges:box?outsideChanges:null};
}


/**
 * Inspect exact, complete model text without a new inference. Useful for
 * diagnosing saved responses. Not a Studio receipt or provenance proof.
 * No caller transport, approvals, files, model or world access.
 */
export function replayGenericReviewResponse(raw,{finishReason,boundsLimit,previousDesign=null,editBox=null}={}){
 if(typeof raw!=='string'||raw.length<10||raw.length>60000)
  throw Error('V46_GENERIC_REPLAY_CONTENT');
 if(finishReason!=='stop')throw Error('V46_GENERIC_REPLAY_NOT_COMPLETE');
 // Replay must use the same original/cap checks as the owned request.
 // Keep the outside-delta available for offline HOLD diagnostics.
 const scope=editBox===null?null:scopedEditContext(previousDesign,editBox,boundsLimit);
 if(scope)previousDesign=scope.previousDesign;
 const previous=scope?.previous??(previousDesign===null?null:compileDesign(previousDesign));
 const proposal=readGenericB143Proposal(raw,effectiveB143Bounds(boundsLimit));
 const result=compileGenericProposal(proposal,previousDesign);
 if(scope&&orderedAxes.some(key=>result.design.bounds[key]!==scope.previousDesign.bounds[key]))
  throw Error('V46_GENERIC_REVISION_BOUNDS_CHANGED');
 const revisionDelta=previous?revisionVoxelDelta(previous,result.scene,scope?.editBox??null):null;
 return {...result,...(revisionDelta?{revisionDelta}:{}),mode:'offline-replay',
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
  ...(input.editBox?{editBox:input.editBox}:{}),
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
  if(dispatched||request.endpoint!==url||init.method!=='POST'||init.redirect!=='error'||
     createHash('sha256').update(String(init.body??'')).digest('hex')!==request.requestSha256)
   throw Error('V46_GENERIC_EXACT_REQUEST_MISMATCH');
  if(signal?.aborted||await projectLease.assertHeld()!==true)
   throw Error('V46_GENERIC_OWNER_CANCELLED_OR_LEASE_LOST');
  const allowed=await verifyExactRequestApproval({requestSha256:request.requestSha256,
   model:request.model,endpoint:url,maxPosts:1,automaticRetries:0,
   purpose:'GENERIC_B143_REVIEW',mode:request.mode,
   effectiveBoundsLimit:request.effectiveBoundsLimit,
   ...(request.editBox?{editBox:request.editBox}:{})});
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
