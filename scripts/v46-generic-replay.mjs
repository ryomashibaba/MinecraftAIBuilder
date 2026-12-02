import {closeSync,constants,fstatSync,openSync,readSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {replayGenericReviewResponse} from '../source/ai/v46-generic-review.mjs';

const MAX_ENVELOPE_BYTES=4*1024*1024;
const USAGE='Usage: node scripts/v46-generic-replay.mjs --envelope <saved-response.json> --bounds <X,Y,Z> [--previous-source <B143.json>]';

function options(argv){
 const values=new Map();
 for(let i=0;i<argv.length;i+=2){
  const flag=argv[i],value=argv[i+1];
  if(!['--envelope','--bounds','--previous-source'].includes(flag)||
     !value||value.startsWith('--')||values.has(flag))throw Error('REPLAY_USAGE');
  values.set(flag,value);
 }
 const sizes=values.get('--bounds')?.split(',');
 if(!values.has('--envelope')||sizes?.length!==3||!sizes.every(n=>/^[1-9][0-9]{0,14}$/.test(n)))
  throw Error('REPLAY_USAGE');
 const [width,height,depth]=sizes.map(Number);
 return {envelope:values.get('--envelope'),previousSource:values.get('--previous-source'),boundsLimit:{width,height,depth}};
}

function readJson(file,code){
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
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes));
  return {value,sha256:createHash('sha256').update(bytes).digest('hex')};
 }catch{throw Error(code);}
 finally{if(fd!==undefined)closeSync(fd);}
}

const schema='mab-generic-offline-replay-v1';
const safety={reviewOnly:true,modelPostCount:0,worldContacts:0,worldWrites:0};
function out(record){console.log(JSON.stringify({schema,...safety,...record}));}
function run(){
 if(process.argv.length===3&&process.argv[2]==='--help'){console.log(USAGE);return;}
 let envelopeSha256;
 try{
  const {envelope,previousSource,boundsLimit}=options(process.argv.slice(2));
  const {value,sha256}=readJson(envelope,'REPLAY_ENVELOPE_FILE');
  envelopeSha256=sha256;
  const choices=value?.choices;
  if(!Array.isArray(choices)||choices.length!==1||
     typeof choices[0]?.message?.content!=='string')throw Error('REPLAY_ENVELOPE_SHAPE');
  const [{message:{content},finish_reason:finishReason}]=choices;
  const previousDesign=previousSource?readJson(previousSource,'REPLAY_PREVIOUS_SOURCE_FILE').value:null;
  if(previousSource&&(!previousDesign||typeof previousDesign!=='object'||Array.isArray(previousDesign)))
   throw Error('REPLAY_PREVIOUS_SOURCE_FILE');
  const {scene,responseSha256}=replayGenericReviewResponse(content,{finishReason,boundsLimit,previousDesign});
  out({status:'REPLAY_VALID_REVIEW_ONLY',envelopeSha256,responseSha256,
   sourceSha256:scene.sourceSha256,geometrySha256:scene.geometrySha256,voxels:scene.stats.voxels});
 }catch(error){
  const code=error?.message;
  // Do not echo JSON parse exceptions, paths, error details, or model text.
  const reason=typeof code==='string'&&/^(?:REPLAY_(?:USAGE|ENVELOPE_FILE|ENVELOPE_SHAPE|PREVIOUS_SOURCE_FILE)|(?:V46_GENERIC_REPLAY|V46_GENERIC_REVISION|B143|B198A|B198G_LOCAL)_[A-Z_0-9]{1,64})$/.test(code)
   ?code:'REPLAY_UNCLASSIFIED';
  out({status:'HOLD',reason,...(envelopeSha256?{envelopeSha256}:{})});
  process.exitCode=reason==='REPLAY_USAGE'?64:2;
 }
}

run();
