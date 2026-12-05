import {closeSync,constants,fstatSync,fsyncSync,linkSync,lstatSync,mkdtempSync,openSync,readSync,realpathSync,rmdirSync,unlinkSync,writeFileSync} from 'node:fs';
import {basename,dirname,extname,isAbsolute,join,relative,sep} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {parseUnambiguousJson} from '../source/ai/v46-unambiguous-json.mjs';
import {compileDesign} from '../source/ai/b143-building-dsl.mjs';
import {replayGenericReviewResponse} from '../source/ai/v46-generic-review.mjs';

const MAX_ENVELOPE_BYTES=4*1024*1024;
const OWNED_RECEIPT_NAME='BOUNDED_OWNED_RESULT.json';
const USAGE='Usage: node scripts/v46-generic-replay.mjs --envelope <saved-response.json> [--envelope-sha256 <exact-file-sha256>] --bounds <X,Y,Z> [--previous-source <B143.json> [--previous-source-sha256 <exact-file-sha256>] [--edit-box <minX,minY,minZ:maxX,maxY,maxZ>]] [--output-source <new-review-source.json>]';
const SETTLED_USAGE='       node scripts/v46-generic-replay.mjs --settled-run <folder> (--receipt-sha256 <trusted-file-sha256> | --owner-pin <separately-captured-pin.json>) --request-sha256 <expected-wire-sha256> [--output-source <new-review-source.json>]';
const LINEAGE_USAGE='       Append --prior-settled-run <folder> (--prior-receipt-sha256 <trusted-file-sha256> | --prior-owner-pin <separately-captured-pin.json>) --prior-request-sha256 <expected-wire-sha256> to verify that one independently pinned run produced the exact B143 base of this revision. It does not establish run order.';
const SETTLED_HELP='Preserve the owner CLI replay-pin JSON line separately at capture time. Use that file as --owner-pin, or enter receiptSha256 directly, and always supply the originally approved request SHA separately; a digest from the recovered bundle is not an independent pin. Input evidence is read-only. An optional new SOURCE is unapproved and never authorizes a model or world action.';
const RAW_PIN_HELP='Raw replay pins bind only local bytes, not approval or producer provenance. A rejected input can still have an exact byte SHA; no SOURCE approval is implied.';
const OUTPUT_HELP='--output-source exports only a validated, unapproved B143 design for standalone Studio review. Raw mode requires exact file pins. Settled mode requires independent receipt/request pins and verifies any supplied predecessor before export. It never replaces a file or creates an owned receipt.';
const SCOPE_HELP='Edit box endpoints are inclusive local block coordinates. Scope checks added, removed and replaced blocks only; it never approves or applies the revision.';

function validOutputSource(file){
 const name=basename(file);
 return extname(name).toLowerCase()==='.json'&&!name.includes(':')&&
  name.toLowerCase()!==OWNED_RECEIPT_NAME.toLowerCase();
}

function options(argv){
 const values=new Map();
 for(let i=0;i<argv.length;i+=2){
  const flag=argv[i],value=argv[i+1];
  if(!['--envelope','--envelope-sha256','--bounds','--previous-source','--previous-source-sha256','--edit-box','--output-source'].includes(flag)||
     !value||value.startsWith('--')||values.has(flag))throw Error('REPLAY_USAGE');
  values.set(flag,value);
 }
 const sizes=values.get('--bounds')?.split(',');
 if(!values.has('--envelope')||sizes?.length!==3||!sizes.every(n=>/^[1-9][0-9]{0,14}$/.test(n)))
  throw Error('REPLAY_USAGE');
 const [width,height,depth]=sizes.map(Number),previousSource=values.get('--previous-source');
 const envelopePin=values.get('--envelope-sha256');
 if(envelopePin!==undefined&&!PIN.test(envelopePin))throw Error('REPLAY_USAGE');
 const previousSourcePin=values.get('--previous-source-sha256');
 if(previousSourcePin!==undefined&&(!previousSource||!/^[a-fA-F0-9]{64}$/.test(previousSourcePin)))
  throw Error('REPLAY_USAGE');
 const outputSource=values.get('--output-source');
 // The Studio picker treats this basename as a sealed receipt, not SOURCE.
 if(outputSource!==undefined&&(!validOutputSource(outputSource)||
     !envelopePin||previousSource&&!previousSourcePin))
  throw Error('REPLAY_USAGE');
 const box=values.get('--edit-box');
 let editBox=null;
 if(box!==undefined){
  const points=box.split(':').map(p=>p.split(','));
  if(!previousSource||points.length!==2||points.some(p=>p.length!==3||
     !p.every(n=>/^(?:0|[1-9][0-9]{0,2})$/.test(n))))throw Error('REPLAY_USAGE');
  editBox={min:points[0].map(Number),max:points[1].map(Number)};
 }
 return {envelope:values.get('--envelope'),envelopePin:envelopePin?.toLowerCase(),previousSource,previousSourcePin:previousSourcePin?.toLowerCase(),boundsLimit:{width,height,depth},editBox,outputSource};
}

function readBytes(file,code,maxBytes=MAX_ENVELOPE_BYTES,regular=false){
 let fd;
 try{
  if(regular&&!lstatSync(file).isFile())throw Error();
  fd=openSync(file,constants.O_RDONLY|(constants.O_NONBLOCK??0)|(regular?(constants.O_NOFOLLOW??0):0));
  const stat=fstatSync(fd);
  if(!stat.isFile()||stat.size<1||stat.size>maxBytes)throw Error();
  const raw=Buffer.alloc(stat.size+1);
  let size=0;
  while(size<raw.length){
   const n=readSync(fd,raw,size,raw.length-size,null);
   if(!n)break;
   size+=n;
  }
  if(size!==stat.size)throw Error();
  const bytes=raw.subarray(0,size);
  return {bytes,sha256:createHash('sha256').update(bytes).digest('hex')};
 }catch{throw Error(code);}
 finally{if(fd!==undefined)closeSync(fd);}
}

function decode(bytes,code){
 try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}
 catch{throw Error(code);}
}
function readText(file,code,maxBytes,regular){
 const {bytes,sha256}=readBytes(file,code,maxBytes,regular);
 return {text:decode(bytes,code),sha256};
}
function parse(text,code){
 try{return parseUnambiguousJson(text);}catch{throw Error(code);}
}
function parseRawJson(bytes,code){
 const text=decode(bytes,code);
 // Windows exports may prefix raw JSON with a BOM. Hashes still cover every byte.
 return parse(text.charCodeAt(0)===0xfeff?text.slice(1):text,code);
}
// Publish the complete file to an unused name in one same-filesystem operation.
// Unlike rename, a link cannot replace an existing file (including a symlink).
function exportReviewSource(destination,design){
 let staging, file, created=false;
 try{
  const text=JSON.stringify(design,null,2)+'\n';
  staging=mkdtempSync(join(dirname(destination),'.mab-replay-'));
  file=join(staging,'source.json');
  const fd=openSync(file,'wx',0o600);
  created=true;
  try{writeFileSync(fd,text,'utf8');fsyncSync(fd);}finally{closeSync(fd);}
  linkSync(file,destination);
  return createHash('sha256').update(text,'utf8').digest('hex');
 }catch{throw Error('REPLAY_OUTPUT_SOURCE_FILE');}
 finally{
  if(created)try{unlinkSync(file);}catch{/* Never touch the destination. */}
  if(staging!==undefined)try{rmdirSync(staging);}catch{/* Preserve unexpected contents. */}
 }
}
const PIN=/^[a-f0-9]{64}$/i;
const SETTLED_ARTIFACTS={
 'RUN_REPORT.json':300000,'REQUEST_ORIGINAL.txt':1024*1024,
 'B143_SOURCE_REVIEW_ONLY.json':1024*1024,'MODEL_RESPONSE_ORIGINAL.txt':300000,
 'BOUNDED_PROVIDER_RESPONSE_ORIGINAL.json':MAX_ENVELOPE_BYTES,'BOUNDED_RESPONSE_USAGE.json':300000,
};
const SETTLED_FLAGS=['--settled-run','--receipt-sha256','--request-sha256','--owner-pin'];
const PRIOR_FLAGS=SETTLED_FLAGS.map(flag=>'--prior-'+flag.slice(2));

// Static labels only: output does not include paths, pins, prompts or content.
class SettledEvidenceError extends Error {
 constructor(code,run,stage,artifact){
  super(code);
  this.diagnostic={run,stage,...(artifact?{artifact}:{})};
 }
}

function verifySettledRun(dir,receiptPin,requestPin,run){
 const problem=(code,stage,artifact)=>new SettledEvidenceError(code,run,stage,artifact);
 const check=(stage,artifact,operation)=>{
  try{return operation();}catch(error){throw problem(error?.message,stage,artifact);}
 };
 const receiptError='REPLAY_SETTLED_RECEIPT_INVALID',artifactError='REPLAY_SETTLED_ARTIFACT_MISMATCH';
 try{if(!lstatSync(dir).isDirectory())throw Error();}catch{throw problem(receiptError,'run-directory');}
 const receiptName=OWNED_RECEIPT_NAME;
 const rec=check('receipt-file',receiptName,()=>readText(join(dir,receiptName),receiptError,300000,true));
 if(rec.sha256!==receiptPin.toLowerCase())throw problem('REPLAY_SETTLED_RECEIPT_SHA256_MISMATCH','receipt-pin',receiptName);
 const receipt=check('receipt-json',receiptName,()=>parse(rec.text,receiptError));
 if(receipt?.requestSha256!==requestPin.toLowerCase())throw problem('REPLAY_SETTLED_REQUEST_SHA256_MISMATCH','request-pin');
 const revision=receipt.mode==='generic-revision',evidence=receipt.boundedReplayEvidence;
 const ready=receipt.schema==='r125-studio-owned-result-v1'&&
  (revision||receipt.mode==='generic-review')&&receipt.status==='SOURCE_READY_REVIEW_ONLY'&&receipt.reason===null&&
  receipt.resourceMode==='BOUNDED_REAL_REQUEST_TRIAL'&&receipt.sourceVerified===true&&
  receipt.modelPostCount===1&&receipt.automaticRetries===0&&
  receipt.worldContacts===0&&receipt.worldWrites===0&&receipt.constructionApproved===false&&
  receipt.executionAllowed===false&&receipt.artStatus==='NOT_REVIEWED'&&
  isDeepStrictEqual(receipt.BuildPlan,{operations:[]})&&isDeepStrictEqual(receipt.gates,Array(9).fill('BLOCKED'))&&
  ['loadedModelObserved','unloadConfirmed','ownedServiceStopConfirmed','monitorStopConfirmed',
   'projectLockReleased'].every(key=>receipt[key]===true);
 const boxCaps=evidence?.effectiveBoundsLimit;
 if(!ready||evidence?.schema!=='mab-bounded-offline-replay-evidence-v1'||
    !boxCaps||Object.keys(boxCaps).length!==3||
    ![['width',128],['height',96],['depth',128]].every(([key,max])=>
     Number.isSafeInteger(boxCaps[key])&&boxCaps[key]>0&&boxCaps[key]<=max))
  throw problem(receiptError,'receipt-fields',receiptName);
 const limits={...SETTLED_ARTIFACTS,...(revision?{'PREVIOUS_SOURCE.json':1024*1024}:{})};
 if(!evidence.artifacts||Object.keys(evidence.artifacts).length!==Object.keys(limits).length||
    !Object.keys(limits).every(name=>Object.hasOwn(evidence.artifacts,name)&&
      typeof evidence.artifacts[name]==='string'&&PIN.test(evidence.artifacts[name])))
  throw problem(receiptError,'artifact-manifest',receiptName);
 const artifacts={};
 for(const [name,maxBytes] of Object.entries(limits)){
  const item=check('artifact-file',name,()=>readText(join(dir,name),artifactError,maxBytes,true));
  if(item.sha256!==evidence.artifacts[name])throw problem(artifactError,'artifact-pin',name);
  artifacts[name]=item;
 }
 const json=name=>check('artifact-json',name,()=>parse(artifacts[name].text,artifactError));
 const report=json('RUN_REPORT.json'),usage=json('BOUNDED_RESPONSE_USAGE.json');
 const envelope=json('BOUNDED_PROVIDER_RESPONSE_ORIGINAL.json'),choices=envelope?.choices;
 const {text:content,sha256:contentSha}=artifacts['MODEL_RESPONSE_ORIGINAL.txt'];
 const envelopeSha=artifacts['BOUNDED_PROVIDER_RESPONSE_ORIGINAL.json'].sha256;
 const reportFields={schema:'mab-generic-review-run-v1',status:receipt.status,
  sourceVerified:true,model:receipt.model,worldContacts:0,worldWrites:0,constructionApproved:false,
  executionAllowed:false,artStatus:'NOT_REVIEWED',BuildPlan:{operations:[]}};
 if(!report||!Object.entries(reportFields).every(([key,val])=>isDeepStrictEqual(report[key],val))||
    !usage||!Array.isArray(choices)||choices.length!==1||
    choices[0]?.message?.content!==content||report.dispatchedRequestSha256!==receipt.requestSha256||
    report.requestSha256!==receipt.briefSha256||artifacts['REQUEST_ORIGINAL.txt'].sha256!==receipt.briefSha256||
    usage.requestSha256!==receipt.requestSha256||usage.responseSha256!==envelopeSha||
    usage.schema!=='r125-bounded-response-usage-v1'||usage.allow!==true||usage.finishReason!=='stop')
  throw problem(artifactError,'run-and-response-binding');
 const previous=revision?json('PREVIOUS_SOURCE.json'):null;
 const hasScope=Object.hasOwn(receipt,'editBox');
 const scopeFields=['editBox','revisionDelta'];
 if(revision){
  const prevScene=check('compile-previous','PREVIOUS_SOURCE.json',()=>compileDesign(previous));
  if(report.generationMode!=='revision'||![report,receipt].every(record=>
    prevScene.sourceSha256===record.previousSourceSha256&&prevScene.geometrySha256===record.previousGeometrySha256)||
    ![report,receipt].every(record=>scopeFields.every(key=>Object.hasOwn(record,key)===hasScope))||
    (hasScope&&(!receipt.editBox||typeof receipt.editBox!=='object'||!receipt.revisionDelta||
     typeof receipt.revisionDelta!=='object'||!isDeepStrictEqual(report.editBox,receipt.editBox)||
     !isDeepStrictEqual(report.revisionDelta,receipt.revisionDelta))))
   throw problem(artifactError,'revision-evidence');
 }else if([report,receipt].some(record=>['previousSourceSha256','previousGeometrySha256','editBox','revisionDelta']
   .some(key=>Object.hasOwn(record,key)))||Object.hasOwn(report,'generationMode')){
  throw problem(artifactError,'revision-evidence');
 }
 const {design,scene,responseSha256,revisionDelta}=check('replay-response','MODEL_RESPONSE_ORIGINAL.txt',()=>replayGenericReviewResponse(content,
  {finishReason:choices[0]?.finish_reason,boundsLimit:evidence.effectiveBoundsLimit,
   previousDesign:previous,editBox:receipt.editBox??null}));
 const savedSource=json('B143_SOURCE_REVIEW_ONLY.json');
 const saved=check('compile-saved-source','B143_SOURCE_REVIEW_ONLY.json',()=>compileDesign(savedSource));
 if(responseSha256!==contentSha||scene.sourceSha256!==saved.sourceSha256||
    scene.geometrySha256!==saved.geometrySha256||scene.sourceSha256!==receipt.sourceSha256||
    scene.geometrySha256!==receipt.geometrySha256||scene.sourceSha256!==report.sourceSha256||
    scene.geometrySha256!==report.geometrySha256||scene.stats.voxels!==report.voxels||
    (hasScope&&!isDeepStrictEqual(revisionDelta,receipt.revisionDelta))||revisionDelta?.outsideChanges>0)
  throw problem(artifactError,'result-binding');
 return {design,record:{status:'REPLAY_VALID_REVIEW_ONLY',verification:'PINNED_SETTLED_RUN',receiptSha256:rec.sha256,
  requestSha256:receipt.requestSha256,envelopeSha256:envelopeSha,responseSha256,
  sourceSha256:scene.sourceSha256,geometrySha256:scene.geometrySha256,voxels:scene.stats.voxels,
  ...(revision?{previousSourceSha256:receipt.previousSourceSha256,
   previousGeometrySha256:receipt.previousGeometrySha256}:{}),
  ...(revisionDelta?{revisionDelta}:{})}};
}

// It is only independent if captured during execution and retained away
// from the recovery bundle. The caller must still supply the approved SHA.
function readSeparateOwnerPin(file,requestPin,runFolders){
 const fileError='REPLAY_OWNER_PIN_FILE',pinError='REPLAY_OWNER_PIN_MISMATCH';
 const item=readText(file,fileError,4096,true);
 try{
  const resolved=realpathSync(file);
  for(const folder of runFolders.filter(Boolean)){
   const delta=relative(realpathSync(folder),resolved);
   if(!delta||!isAbsolute(delta)&&delta!=='..'&&!delta.startsWith('..'+sep))
    throw Error();
  }
 }catch{throw Error(fileError);}
 const record=parse(item.text,fileError);
 if(!record||Object.keys(record).length!==3||
    record.schema!=='mab-bounded-offline-replay-pin-v1'||
    typeof record.receiptSha256!=='string'||!PIN.test(record.receiptSha256)||
    record.requestSha256!==requestPin.toLowerCase())throw Error(pinError);
 return record.receiptSha256.toLowerCase();
}

function settledReplay(argv){
 const allowed=new Set([...SETTLED_FLAGS,...PRIOR_FLAGS,'--output-source']),values=new Map();
 for(let i=0;i<argv.length;i+=2){
  const flag=argv[i],value=argv[i+1];
  if(!allowed.has(flag)||!value||value.startsWith('--')||values.has(flag))throw Error('REPLAY_USAGE');
  values.set(flag,value);
 }
 const main=SETTLED_FLAGS.map(flag=>values.get(flag)),prior=PRIOR_FLAGS.map(flag=>values.get(flag));
 const wantPrior=prior.some(Boolean);
 const valid=([dir,receiptPin,requestPin,ownerFile])=>Boolean(dir&&PIN.test(requestPin??'')&&
   (ownerFile ? receiptPin===undefined : PIN.test(receiptPin??'')));
 const outputSource=values.get('--output-source');
 if(!valid(main)||wantPrior&&!valid(prior)||outputSource!==undefined&&!validOutputSource(outputSource))
  throw Error('REPLAY_USAGE');
 const candidateFolders=[main[0],prior[0]];
 const bind=([dir,receipt,request,ownerFile])=>[
  dir,ownerFile?readSeparateOwnerPin(ownerFile,request,candidateFolders):receipt,request
 ];
 const {design,record:current}=verifySettledRun(...bind(main),'current');
 if(wantPrior){
  if(!current.previousSourceSha256)throw new SettledEvidenceError('REPLAY_SETTLED_LINEAGE_NOT_REVISION','current','lineage-kind');
  const {record:predecessor}=verifySettledRun(...bind(prior),'prior');
  if(current.receiptSha256===predecessor.receiptSha256||
     current.previousSourceSha256!==predecessor.sourceSha256||
     current.previousGeometrySha256!==predecessor.geometrySha256)
   throw new SettledEvidenceError('REPLAY_SETTLED_LINEAGE_MISMATCH','pair','lineage-binding');
  current.verifiedPrior={
   receiptSha256:predecessor.receiptSha256,requestSha256:predecessor.requestSha256,
   sourceSha256:predecessor.sourceSha256,geometrySha256:predecessor.geometrySha256};
 }
 if(outputSource!==undefined){
  current.outputSourceFileSha256=exportReviewSource(outputSource,design);
  current.sourceExported=true;
 }
 return current;
}

const schema='mab-generic-offline-replay-v1';
const safety={reviewOnly:true,modelPostCount:0,worldContacts:0,worldWrites:0};
function out(record){console.log(JSON.stringify({schema,...safety,...record}));}
function run(){
 if(process.argv.length===3&&process.argv[2]==='--help'){console.log(USAGE+'\n'+SETTLED_USAGE+'\n'+LINEAGE_USAGE+'\n'+SCOPE_HELP+'\n'+RAW_PIN_HELP+'\n'+OUTPUT_HELP+'\n'+SETTLED_HELP);return;}
 let envelopeSha256,previousSourceFileSha256,extractedResponseSha256,envelopePinMatched,previousSourcePinMatched;
 try{
  const argv=process.argv.slice(2);
  if(argv.includes('--settled-run')){out(settledReplay(argv));return;}
  const {envelope,envelopePin,previousSource,previousSourcePin,boundsLimit,editBox,outputSource}=options(argv);
  const envError='REPLAY_ENVELOPE_FILE',priorError='REPLAY_PREVIOUS_SOURCE_FILE';
  const captured=readBytes(envelope,envError);
  envelopeSha256=captured.sha256;
  if(envelopePin!==undefined){
   envelopePinMatched=envelopeSha256===envelopePin;
   if(!envelopePinMatched)throw Error('REPLAY_ENVELOPE_SHA256_MISMATCH');
  }
  const choices=parseRawJson(captured.bytes,envError)?.choices;
  if(!Array.isArray(choices)||choices.length!==1||
     typeof choices[0]?.message?.content!=='string')throw Error('REPLAY_ENVELOPE_SHAPE');
  const [{message:{content},finish_reason:finishReason}]=choices;
  extractedResponseSha256=createHash('sha256').update(content).digest('hex');
  const base=previousSource?readBytes(previousSource,priorError):null;
  previousSourceFileSha256=base?.sha256;
  if(previousSourcePin!==undefined){
   previousSourcePinMatched=previousSourceFileSha256===previousSourcePin;
   if(!previousSourcePinMatched)throw Error('REPLAY_PREVIOUS_SOURCE_SHA256_MISMATCH');
  }
  const capturedPins={...(envelopePinMatched!==undefined?{envelopePinMatched}:{}),
   ...(base?{previousSourceFileSha256,previousSourcePinMatched:previousSourcePinMatched??null}:{})};
  const previousDesign=base?parseRawJson(base.bytes,priorError):null;
  if(previousSource&&(!previousDesign||typeof previousDesign!=='object'||Array.isArray(previousDesign)))
   throw Error('REPLAY_PREVIOUS_SOURCE_FILE');
  const {design,scene,responseSha256,revisionDelta}=replayGenericReviewResponse(content,{finishReason,boundsLimit,previousDesign,editBox});
  if(revisionDelta?.outsideChanges>0){
   out({status:'HOLD',reason:'V46_GENERIC_REPLAY_OUTSIDE_EDIT_BOX',envelopeSha256,responseSha256,...capturedPins,revisionDelta});
   process.exitCode=2;
   return;
  }
  const outputSourceFileSha256=outputSource===undefined?null:exportReviewSource(outputSource,design);
  out({status:'REPLAY_VALID_REVIEW_ONLY',envelopeSha256,responseSha256,
   ...(outputSourceFileSha256?{sourceExported:true,outputSourceFileSha256}:{}),
   sourceSha256:scene.sourceSha256,geometrySha256:scene.geometrySha256,voxels:scene.stats.voxels,...capturedPins,
   ...(revisionDelta?{revisionDelta}:{})});
 }catch(error){
  const code=error?.message;
  // Do not echo JSON parse exceptions, paths, error details, or model text.
  const reason=typeof code==='string'&&/^(?:REPLAY_(?:USAGE|OUTPUT_SOURCE_FILE|OWNER_PIN_FILE|OWNER_PIN_MISMATCH|ENVELOPE_FILE|ENVELOPE_SHA256_MISMATCH|ENVELOPE_SHAPE|PREVIOUS_SOURCE_FILE|PREVIOUS_SOURCE_SHA256_MISMATCH|SETTLED_(?:RECEIPT_INVALID|RECEIPT_SHA256_MISMATCH|REQUEST_SHA256_MISMATCH|ARTIFACT_MISMATCH|LINEAGE_NOT_REVISION|LINEAGE_MISMATCH))|(?:V46_GENERIC_REPLAY|V46_GENERIC_REVISION|B143|B198A|B198G_LOCAL)_[A-Z_0-9]{1,64})$/.test(code)
   ?code:'REPLAY_UNCLASSIFIED';
  out({status:'HOLD',reason,...(error instanceof SettledEvidenceError?{diagnostic:error.diagnostic}:{}),
   ...(envelopeSha256?{envelopeSha256}:{}),...(envelopePinMatched!==undefined?{envelopePinMatched}:{}),
   ...(extractedResponseSha256?{responseSha256:extractedResponseSha256}:{}),
   ...(previousSourceFileSha256?{previousSourceFileSha256}:{}),
   ...(previousSourcePinMatched!==undefined?{previousSourcePinMatched}:{})});
  process.exitCode=reason==='REPLAY_USAGE'?64:2;
 }
}

run();
