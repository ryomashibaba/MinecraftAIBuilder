import {closeSync,constants,fstatSync,openSync,readSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {replayGenericReviewResponse} from '../source/ai/v46-generic-review.mjs';

const MAX_ENVELOPE_BYTES=4*1024*1024;
const USAGE='Usage: node scripts/v46-generic-replay.mjs --envelope <saved-response.json> --bounds <X,Y,Z> [--previous-source <B143.json> [--previous-source-sha256 <exact-file-sha256>] [--edit-box <minX,minY,minZ:maxX,maxY,maxZ>]]';
const SCOPE_HELP='Edit box endpoints are inclusive local block coordinates. Scope checks added, removed and replaced blocks only; it never approves or applies the revision.';

function options(argv){
 const values=new Map();
 for(let i=0;i<argv.length;i+=2){
  const flag=argv[i],value=argv[i+1];
  if(!['--envelope','--bounds','--previous-source','--previous-source-sha256','--edit-box'].includes(flag)||
     !value||value.startsWith('--')||values.has(flag))throw Error('REPLAY_USAGE');
  values.set(flag,value);
 }
 const sizes=values.get('--bounds')?.split(',');
 if(!values.has('--envelope')||sizes?.length!==3||!sizes.every(n=>/^[1-9][0-9]{0,14}$/.test(n)))
  throw Error('REPLAY_USAGE');
 const [width,height,depth]=sizes.map(Number),previousSource=values.get('--previous-source');
 const previousSourcePin=values.get('--previous-source-sha256');
 if(previousSourcePin!==undefined&&(!previousSource||!/^[a-fA-F0-9]{64}$/.test(previousSourcePin)))
  throw Error('REPLAY_USAGE');
 const box=values.get('--edit-box');
 let editBox=null;
 if(box!==undefined){
  const points=box.split(':').map(p=>p.split(','));
  if(!previousSource||points.length!==2||points.some(p=>p.length!==3||
     !p.every(n=>/^(?:0|[1-9][0-9]{0,2})$/.test(n))))throw Error('REPLAY_USAGE');
  editBox={min:points[0].map(Number),max:points[1].map(Number)};
 }
 return {envelope:values.get('--envelope'),previousSource,previousSourcePin:previousSourcePin?.toLowerCase(),boundsLimit:{width,height,depth},editBox};
}

function parseUnambiguousEnvelope(text){
 const value=JSON.parse(text);
 // Once syntax is known to be valid, inspect member names before returning
 // the object: JSON.parse alone silently overwrites earlier members.
 const tokens=/("(?:[^"\\]|\\[\s\S])*")([\t\r\n ]*:)?|[{}\[\]]/g;
 const scopes=[];
 for(let match;(match=tokens.exec(text))!==null;){
  if(match[1]!==undefined){
   if(match[2]===undefined)continue;
   const key=JSON.parse(match[1]);
   const i=scopes.length-1;
   const keys=scopes[i]??(scopes[i]=new Set());
   if(keys.has(key))throw Error('Duplicate envelope member');
   keys.add(key);
  }else if(match[0]==='{'||match[0]==='[')scopes.push(null);
  else scopes.pop();
 }
 return value;
}

function readJson(file,code,{strictEnvelope=false}={}){
 let fd;
 try{
  fd=openSync(file,constants.O_RDONLY|(constants.O_NONBLOCK??0));
  const stat=fstatSync(fd);
  if(!stat.isFile()||stat.size<1||stat.size>MAX_ENVELOPE_BYTES)throw Error();
  const raw=Buffer.alloc(stat.size+1);
  let size=0;
  while(size<raw.length){
   const n=readSync(fd,raw,size,raw.length-size,null);
   if(!n)break;
   size+=n;
  }
  if(size!==stat.size)throw Error();
  const bytes=raw.subarray(0,size);
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  const value=strictEnvelope?parseUnambiguousEnvelope(text):JSON.parse(text);
  return {value,sha256:createHash('sha256').update(bytes).digest('hex')};
 }catch{throw Error(code);}
 finally{if(fd!==undefined)closeSync(fd);}
}

const schema='mab-generic-offline-replay-v1';
const safety={reviewOnly:true,modelPostCount:0,worldContacts:0,worldWrites:0};
function out(record){console.log(JSON.stringify({schema,...safety,...record}));}
function run(){
 if(process.argv.length===3&&process.argv[2]==='--help'){console.log(USAGE+'\n'+SCOPE_HELP);return;}
 let envelopeSha256,previousSourceFileSha256;
 try{
  const {envelope,previousSource,previousSourcePin,boundsLimit,editBox}=options(process.argv.slice(2));
  const {value,sha256}=readJson(envelope,'REPLAY_ENVELOPE_FILE',{strictEnvelope:true});
  envelopeSha256=sha256;
  const choices=value?.choices;
  if(!Array.isArray(choices)||choices.length!==1||
     typeof choices[0]?.message?.content!=='string')throw Error('REPLAY_ENVELOPE_SHAPE');
  const [{message:{content},finish_reason:finishReason}]=choices;
  const base=previousSource?readJson(previousSource,'REPLAY_PREVIOUS_SOURCE_FILE'):null;
  previousSourceFileSha256=base?.sha256;
  const revisionBase=previousSourceFileSha256?{previousSourceFileSha256,previousSourcePinMatched:previousSourcePin===undefined?null:true}:{};
  if(previousSourcePin!==undefined&&previousSourceFileSha256!==previousSourcePin)
   throw Error('REPLAY_PREVIOUS_SOURCE_SHA256_MISMATCH');
  const previousDesign=base?.value??null;
  if(previousSource&&(!previousDesign||typeof previousDesign!=='object'||Array.isArray(previousDesign)))
   throw Error('REPLAY_PREVIOUS_SOURCE_FILE');
  const {scene,responseSha256,revisionDelta}=replayGenericReviewResponse(content,{finishReason,boundsLimit,previousDesign,editBox});
  if(revisionDelta?.outsideChanges>0){
   out({status:'HOLD',reason:'V46_GENERIC_REPLAY_OUTSIDE_EDIT_BOX',envelopeSha256,responseSha256,...revisionBase,revisionDelta});
   process.exitCode=2;
   return;
  }
  out({status:'REPLAY_VALID_REVIEW_ONLY',envelopeSha256,responseSha256,
   sourceSha256:scene.sourceSha256,geometrySha256:scene.geometrySha256,voxels:scene.stats.voxels,...revisionBase,
   ...(revisionDelta?{revisionDelta}:{})});
 }catch(error){
  const code=error?.message;
  // Do not echo JSON parse exceptions, paths, error details, or model text.
  const reason=typeof code==='string'&&/^(?:REPLAY_(?:USAGE|ENVELOPE_FILE|ENVELOPE_SHAPE|PREVIOUS_SOURCE_FILE|PREVIOUS_SOURCE_SHA256_MISMATCH)|(?:V46_GENERIC_REPLAY|V46_GENERIC_REVISION|B143|B198A|B198G_LOCAL)_[A-Z_0-9]{1,64})$/.test(code)
   ?code:'REPLAY_UNCLASSIFIED';
  out({status:'HOLD',reason,...(envelopeSha256?{envelopeSha256}:{}),
   ...(previousSourceFileSha256?{previousSourceFileSha256}:{}),
   ...(reason==='REPLAY_PREVIOUS_SOURCE_SHA256_MISMATCH'?{previousSourcePinMatched:false}:{})});
  process.exitCode=reason==='REPLAY_USAGE'?64:2;
 }
}

run();
