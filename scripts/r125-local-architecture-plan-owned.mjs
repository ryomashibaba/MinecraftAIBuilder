/**
 * Owned, one-request lifecycle for the actual R125 ArchitecturePlan runner.
 * The existing resource sensor is an observation source, not calibration:
 * without an external, model-specific clearance this entry point always HOLDs
 * before the ArchitecturePlan runner can create output or issue a POST.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,spawnSync,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {isDeepStrictEqual} from 'node:util';
import {randomBytes,createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {runR125LocalArchitecturePlan,acquireLocalTrialLock,ensurePrivateNewDirectory} from './r125-local-architecture-plan-run.mjs';
import {createR125ArchitecturePlanLocalAdapter} from '../source/ai/b198g-local-model-adapter.mjs';
import {generateGenericReview,inspectScopedGenericRevision,prepareGenericReviewRequest} from '../source/ai/v46-generic-review.mjs';
import {compileDesign} from '../source/ai/b143-building-dsl.mjs';
import {parseUnambiguousJson} from '../source/ai/v46-unambiguous-json.mjs';
import {checkExactHeadCi} from './r125-v4j-safe-ci-gate.mjs';
import {createStudioBoundedPolicy} from './r125-studio-bounded-policy.mjs';

const PROVIDER_DIAGNOSTIC_CLASSES=new Set(['MEMORY_ALLOCATION','GPU_RUNTIME','MODEL_RUNNER_EXIT',
 'MODEL_FILE_OR_FORMAT','REQUEST_OR_CONTEXT','MODEL_LOAD','PROVIDER_TIMEOUT']);
function safeProviderDiagnostics(value){
 if(!value||!Array.isArray(value.classes)||value.classes.length>PROVIDER_DIAGNOSTIC_CLASSES.size||
    !value.classes.every(x=>PROVIDER_DIAGNOSTIC_CLASSES.has(x))||
    !Number.isSafeInteger(value.chunks)||value.chunks<0||value.chunks>1000000||
    typeof value.complete!=='boolean')return null;
 return {classes:[...new Set(value.classes)].sort(),chunks:value.chunks,complete:value.complete};
}
const STOP_REASONS=new Set(['REQUESTED_STOP','OWNED_PORT_IDENTITY_MISMATCH','INDEPENDENT_MONITOR_EXITED',
 'SENSOR_SENSOR_SAMPLE_INVALID_OR_STALE','SENSOR_SENSOR_HEARTBEAT_NOT_ADVANCING','SENSOR_SENSOR_SEQUENCE_ROLLBACK',
 'CONTROLLER_DISCONNECTED','COMMAND_REJECTED','OWNED_OLLAMA_EXITED_UNEXPECTEDLY','OWNED_SUPERVISOR_EXCEPTION']);
const safeStopReason=value=>STOP_REASONS.has(value)?value:null;
const MONITOR_FAULT_CLASSES=new Set(['SAMPLE_PUBLICATION_SHARING','SAMPLE_PUBLICATION_FAILED','GPU_QUERY_TIMEOUT','WINDOWS_REQUIRED','RAM_API_FAILED','GPU_TOOL_MISSING','GPU_SAMPLE_UNKNOWN','GPU_SAMPLE_INVALID','SENSOR_VALUES_INVALID','SENSOR_QUERY_FAILED']);
const safeMonitorFault=value=>MONITOR_FAULT_CLASSES.has(value)?value:null;
const TRANSPORT_CODES=new Set(['ECONNRESET','ECONNREFUSED','EPIPE','ETIMEDOUT','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','ABORT_ERR']);
function transportFailureCode(error){
 for(let e=error,i=0;e&&i<4;e=e.cause,i++)if(TRANSPORT_CODES.has(e.code))return e.code;
 return error?.name==='AbortError'?'ABORT_ERR':null;
}
const BOUNDED_RESPONSE_MAX_BYTES=4*1024*1024;
const BOUNDED_RESPONSE_TOO_LARGE=Symbol('bounded response too large');
const BOUNDED_RESPONSE_INVALID_UTF8=Symbol('bounded response is not UTF-8');

async function readBoundedResponse(response,{strictUtf8=false}={}){
 // Injected legacy fixture transports expose text(), whereas native Fetch
 // exposes a byte stream; enforce the cap on actual bytes before decoding.
 if(typeof response.body?.getReader!=='function'){
  const raw=await response.text();
  if(Buffer.byteLength(raw,'utf8')>BOUNDED_RESPONSE_MAX_BYTES)throw BOUNDED_RESPONSE_TOO_LARGE;
  return raw;
 }
 const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:strictUtf8,ignoreBOM:strictUtf8});
 const decode=(value,stream)=>{
  try{return decoder.decode(value,{stream});}
  catch{void reader.cancel().catch(()=>{});throw BOUNDED_RESPONSE_INVALID_UTF8;}
 };
 const parts=[];
 let bytes=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   bytes+=value.byteLength;
   if(bytes>BOUNDED_RESPONSE_MAX_BYTES){
    // Request cancellation, but don't block owned cleanup on the stream.
    void reader.cancel().catch(()=>{});
    throw BOUNDED_RESPONSE_TOO_LARGE;
   }
   parts.push(decode(value,true));
  }
  parts.push(decode(undefined,false));
  return parts.join('');
 }finally{reader.releaseLock();}
}
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const OWNER=path.join(ROOT,'scripts/r125-windows-owned-process.py');
const SENSOR=path.join(ROOT,'scripts/research/r125-gatec-v3-1-stale-only.py');
const BRANCH='research/r125-v6-readonly-facade-diagnostic-20261111';
const HEAD_RE=/^[a-f0-9]{40}$/;
const NONCE_RE=/^[a-f0-9]{32}$/;
const MODEL='qwen3:14b';
const MODEL_DIGEST='bdbd181c33f2ed1b31c972991882db3cf4d192569092138a7d29e973cd9debe8';
const MODEL_SIZE=9276198565;
const ARCHPLAN_REQUEST_SHA256='bf9185c8cb9de22480a11bcea19a83005a355627ef96f7c02f2168cd9d541844';
const PORT=11435;
export const CONTEXT_LENGTH=16384;
export const MAX_OUTPUT_TOKENS=4096;
const RESOURCE_FLOORS={pre:{ram:8192,commit:16384,gpu:14214},
 during:{ram:5120,commit:8192,gpu:2560}};
const RESOURCE_MARGIN_MIB=1024;
const SAMPLE_KEYS=['ramFreeMiB','commitHeadroomMiB','gpuTotalMiB','gpuFreeMiB','sampleMs'];
const hold=(reason,extra={})=>({schema:'r125-owned-architecture-plan-v1',
 status:'HOLD',reason,model:'qwen3:14b',modelPostCount:0,automaticRetries:0,
 worldContacts:0,worldWrites:0,constructionApproved:false,executionAllowed:false,
 BuildPlan:{operations:[]},gates:Array(9).fill('BLOCKED'),...extra});
const int=x=>Number.isSafeInteger(x)&&x>=0;
export const hasExited=child=>child!==null&&
 (child.exitCode!==null||child.signalCode!==null);

export function verifyOwnedArchitectureSample({session,sample,owner,headSha,
 previousSequence=0,now=Date.now(),detailed=false}={}){
 const d=sample?.data;
 if(!HEAD_RE.test(headSha??'')||!NONCE_RE.test(session?.nonce??'')||
    !Number.isSafeInteger(session?.monitorPid)||session.monitorPid<=0||
    sample?.nonce!==session.nonce||sample?.pid!==session.monitorPid||
    sample?.state!=='ALIVE'||!Number.isSafeInteger(sample?.seq)||
    sample.seq<=previousSequence||!d||!SAMPLE_KEYS.every(k=>int(d[k]))||
    d.gpuTotalMiB<=0||d.gpuFreeMiB>d.gpuTotalMiB||
    owner?.port!==PORT||!Number.isSafeInteger(owner?.servicePid)||owner.servicePid<=0||
    owner?.killOnCloseJob!==true||!Number.isSafeInteger(owner?.supervisorPid)||
    owner.supervisorPid<=0)
  return {status:'HOLD',reason:'OWNED_SENSOR_OR_PROCESS_IDENTITY_UNVERIFIED',
   resourceSafetyCertified:false};
 if(now<d.sampleMs||now-d.sampleMs>3000)
  return {status:'HOLD',reason:detailed?'MONITOR_HEARTBEAT_OUT_OF_RANGE':'OWNED_SENSOR_OR_PROCESS_IDENTITY_UNVERIFIED',resourceSafetyCertified:false};
 return {status:'HOLD',reason:'QWEN_PEAK_CALIBRATION_REQUIRED',
  resourceSafetyCertified:false,independentMonitorActive:true,
  monitorId:session.nonce,monitorPid:session.monitorPid,
  monitorHeartbeatEpochMs:d.sampleMs,monitorSequence:sample.seq,
  ownedServicePort:PORT,ownedServicePid:owner.servicePid,
  ownedServiceInKillOnCloseJob:true,supervisorPid:owner.supervisorPid,
  sharedServiceIdle:null,measuredAtEpochMs:d.sampleMs,
  observedResourcesMiB:{ramFree:d.ramFreeMiB,
   commitHeadroom:d.commitHeadroomMiB,gpuFree:d.gpuFreeMiB,
   gpuTotal:d.gpuTotalMiB}};
}

function readJson(file,maxBytes=8192){
 const stat=fs.statSync(file);
 if(!stat.isFile()||stat.size<=0||stat.size>maxBytes)throw Error('SAMPLE_SIZE');
 return JSON.parse(fs.readFileSync(file,'utf8'));
}
function removeOwnedTempDir(dir){
 const resolved=path.resolve(dir),tempRoot=path.resolve(os.tmpdir());
 if(path.dirname(resolved)!==tempRoot||
    !path.basename(resolved).startsWith('mab-r125-owned-')||
    fs.realpathSync(resolved)!==resolved)
  throw Error('OWNED_TEMP_PATH_BOUNDARY');
 fs.rmSync(resolved,{recursive:true,force:true});
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// Only the controller's own pre-POST cleanup can certify that no model
// could have loaded. An arbitrary exception must never imply safe release.
export class OwnedStartupFailure extends Error {
 constructor(reason,{ownerLaunchAttempted,monitorStopConfirmed,ownerJobStopConfirmed,ownerExitConfirmed}={}){
  super(reason);
  this.preServiceSettlement=monitorStopConfirmed===true&&(ownerLaunchAttempted===false||
    (ownerLaunchAttempted===true&&ownerJobStopConfirmed===true&&ownerExitConfirmed===true))
   ?Object.freeze({unloadedConfirmed:true,ownedServiceStopConfirmed:true,monitorStopConfirmed:true})
   :Object.freeze({});
 }
}
export function ownedStartupSettlement(error){
 return error instanceof OwnedStartupFailure?error.preServiceSettlement:{};
}

// Before STARTED there is no service object to compare. The same spawned
// supervisor's pipe must supply a session-bound receipt after its Job closes.
export function matchesOwnedJobStopReceipt(receipt,{nonce,supervisorPid,monitorPid,servicePid}={}){
 return typeof nonce==='string'&&/^[a-f0-9]{32}$/.test(nonce)&&
  Number.isSafeInteger(supervisorPid)&&supervisorPid>0&&
  Number.isSafeInteger(monitorPid)&&monitorPid>0&&
  receipt?.status==='OWNED_OLLAMA_STOPPED'&&receipt.jobClosed===true&&
  receipt.nonce===nonce&&receipt.supervisorPid===supervisorPid&&receipt.monitorPid===monitorPid&&
  receipt.port===PORT&&Number.isSafeInteger(receipt.pid)&&receipt.pid>0&&
  (servicePid===undefined||receipt.pid===servicePid);
}

const SAFE_OWNED_STARTUP_REASONS=new Set([
 'OWNED_OLLAMA_WINDOWS_REQUIRED','OWNED_OLLAMA_MONITOR_BINDING_REQUIRED',
 'OWNED_OLLAMA_EXE_REQUIRED','OWNED_OLLAMA_PORT_11435_NOT_FREE',
 'OWNED_OLLAMA_EXITED_BEFORE_LISTEN','OWNED_OLLAMA_PORT_PID_MISMATCH',
 'OWNED_OLLAMA_LISTENER_NOT_READY','OWNED_OLLAMA_OS_FILE_MISSING',
 'OWNED_OLLAMA_OS_ACCESS_DENIED','OWNED_OLLAMA_OS_DLL_MISSING',
 'OWNED_OLLAMA_OS_BAD_EXECUTABLE','OWNED_OLLAMA_OS_ELEVATION_REQUIRED',
 'OWNED_LISTENER_OUTPUT_INVALID','OWNED_LISTENER_IDENTITY_UNAVAILABLE','OWNED_LISTENER_PID_INVALID'
]);
export function parseOwnedOllamaStartupLine(line){
 let first;
 if(typeof line==='string'&&line.length<=4096){
  try{first=JSON.parse(line);}catch{/* ignore private or malformed stdout */}
 }
 if(first?.status==='HOLD_OWNED_PROCESS_UNPROVEN'&&first.modelCalls===0&&
    first.networkCalls===0&&first.worldWrites===0&&SAFE_OWNED_STARTUP_REASONS.has(first.startupReason))
  throw Error(first.startupReason);
 if(first?.status!=='OWNED_OLLAMA_STARTED'||first.port!==PORT||
    first.killOnCloseJob!==true||!Number.isSafeInteger(first.pid)||first.pid<=0)
  throw Error('OWNED_OLLAMA_START_UNVERIFIED');
 return first;
}

/** Start only a fresh owned server on 127.0.0.1:11435 and a separate sensor. */
export async function createWindowsOwnedOllamaController({
 pythonExe,ollamaExe,expectedHead,expectedBranch=BRANCH,repoRoot=ROOT,now=()=>Date.now(),providerDiagnosticPath=null,
 spawnProcess=spawn
}={}){
 if(process.platform!=='win32'||!path.isAbsolute(pythonExe??'')||
    !path.isAbsolute(ollamaExe??'')||!HEAD_RE.test(expectedHead??''))
  throw Error('WINDOWS_OWNED_CONFIGURATION_REQUIRED');
 const opts={encoding:'utf8',timeout:10000,windowsHide:true};
 const head=execFileSync('git.exe',['-C',repoRoot,'rev-parse','HEAD'],opts).trim();
 const branch=execFileSync('git.exe',['-C',repoRoot,'branch','--show-current'],opts).trim();
 const dirty=execFileSync('git.exe',['-C',repoRoot,'status','--porcelain=v1',
  '--untracked-files=normal'],opts);
 if(head!==expectedHead||branch!==expectedBranch||dirty!=='')
  throw Error('PINNED_CLEAN_RESEARCH_HEAD_REQUIRED');
 if(!fs.statSync(pythonExe).isFile()||!fs.statSync(ollamaExe).isFile())
  throw Error('DIRECT_EXECUTABLE_REQUIRED');
 if(providerDiagnosticPath!==null){
  const privateModule=process.env.MAB_V7_PRIVATE_HOST_MODULE;
  if(!path.isAbsolute(privateModule??'')||!path.isAbsolute(providerDiagnosticPath)||
     path.dirname(path.resolve(providerDiagnosticPath))!==path.dirname(fs.realpathSync(privateModule))||
     !/^PROVIDER_DIAGNOSTIC_[a-f0-9]{64}\.json$/.test(path.basename(providerDiagnosticPath))||
     fs.existsSync(providerDiagnosticPath))throw Error('PRIVATE_PROVIDER_DIAGNOSTIC_PATH_INVALID');
 }
 const ollamaExecutableSha256=createHash('sha256').update(fs.readFileSync(ollamaExe)).digest('hex');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mab-r125-owned-'));
 const nonce=randomBytes(16).toString('hex');
 const sessionFile=path.join(dir,'session.json');
 const sampleFile=path.join(dir,'sample.json');
 fs.writeFileSync(sessionFile,JSON.stringify({nonce,headSha:head,
  ownedCalibration:true}),{flag:'wx'});
 let monitor=null,owner=null,lines=null,ownerPipeClosed=null,ownerQueue=[],ownerWaiters=[];
  let service=null,stopped=false,sequence=0,ownerStopAck=false,providerDiagnostics=null,providerStopReason=null;
 let ownerLaunchAttempted=false,monitorSpawnError=false,monitorFaultClass=null,monitorLines=null;
 const monitorDetails=()=>({monitorFaultClass,
  monitorExitCode:Number.isSafeInteger(monitor?.exitCode)?monitor.exitCode:null});
 const collectMonitorFault=()=>{
  // Read the authenticated terminal sample before removing the temporary directory.
  try{
   const sample=readJson(sampleFile);
   if(sample?.nonce===nonce&&sample?.pid===monitor?.pid&&sample?.state==='FAULT')
    monitorFaultClass=monitorFaultClass??safeMonitorFault(sample.faultClass);
  }catch{}
 };
 const isJobStop=message=>matchesOwnedJobStopReceipt(message,{nonce,supervisorPid:owner?.pid,
  monitorPid:monitor?.pid,servicePid:service?.servicePid});
 const pushLine=value=>{
  try{
   const message=JSON.parse(value);
   if(isJobStop(message)){ownerStopAck=true;
    providerDiagnostics=safeProviderDiagnostics(message.providerDiagnostics);providerStopReason=safeStopReason(message.stopReason);}
  }catch{}
  const waiter=ownerWaiters.shift();
  if(waiter)waiter.resolve(value);else ownerQueue.push(value);
 };
 const nextLine=(ms=10000)=>new Promise((resolve,reject)=>{
  if(ownerQueue.length)return resolve(ownerQueue.shift());
  const timer=setTimeout(()=>{
   const index=ownerWaiters.findIndex(x=>x.resolve===resolve);
   if(index>=0)ownerWaiters.splice(index,1);
   reject(Error('OWNED_SUPERVISOR_TIMEOUT'));
  },ms);
  ownerWaiters.push({resolve:value=>{clearTimeout(timer);resolve(value);}});
 });
 const stop=async reason=>{
  if(stopped)return {stopped:true,ownerStopConfirmed:ownerStopAck,
   monitorStopConfirmed:monitor===null||hasExited(monitor), ownerExitConfirmed:owner!==null&&hasExited(owner),
   reason,servicePid:service?.servicePid,providerDiagnostics,providerStopReason,...monitorDetails()};
  stopped=true;
  if(owner&&!hasExited(owner)){
   try{
    owner.stdin.write('STOP\n');
    const deadline=Date.now()+8000;
    while(Date.now()<deadline){
     const line=await nextLine(Math.max(1,deadline-Date.now()));
     let value;try{value=JSON.parse(line);}catch{continue;}
     if(isJobStop(value)){
      break;
     }
    }
   }catch{/* Process exit below is the only secondary proof. */}
   if(!hasExited(owner)){
    await Promise.race([new Promise(resolve=>owner.once('exit',resolve)),delay(8000)]);
   }
   if(!hasExited(owner)){
    owner.kill();
    await Promise.race([new Promise(resolve=>owner.once('exit',resolve)),delay(5000)]);
   }
  }
  let monitorStopConfirmed=monitor===null||hasExited(monitor);
  if(monitor&&!hasExited(monitor)){
   monitor.kill();
   await Promise.race([new Promise(resolve=>monitor.once('exit',resolve)),delay(5000)]);
   if(!hasExited(monitor)){
    monitor.kill('SIGKILL');
    await Promise.race([new Promise(resolve=>monitor.once('exit',resolve)),delay(5000)]);
   }
   monitorStopConfirmed=hasExited(monitor);
  }
  if(owner!==null&&hasExited(owner)&&ownerPipeClosed)
   await Promise.race([ownerPipeClosed,delay(750)]);
  collectMonitorFault();
  if(monitorStopConfirmed&&(owner===null||hasExited(owner)))try{removeOwnedTempDir(dir);}catch{}
  return {stopped:true,ownerStopConfirmed:ownerStopAck,monitorStopConfirmed,
   ownerExitConfirmed:owner!==null&&hasExited(owner),
   reason,servicePid:service?.servicePid,providerDiagnostics,providerStopReason,...monitorDetails()};
 };
 try{
  monitor=spawnProcess(pythonExe,[SENSOR,'--role','monitor','--folder',dir,
   '--nonce',nonce,'--max-lifetime-seconds','240'],
   {env:{...process.env,MAB_V31_PROBE_NONCE:nonce},windowsHide:true,
    stdio:['ignore','pipe','ignore']});
  monitor.on('error',()=>{monitorSpawnError=true;});
  monitorLines=createInterface({input:monitor.stdout,crlfDelay:Infinity});
  monitorLines.on('line',line=>{
   if(line.length>512)return;
   try{const event=JSON.parse(line);
    if(event.status==='INDEPENDENT_MONITOR_FAULT')monitorFaultClass=safeMonitorFault(event.reason);
   }catch{}
  });
  if(!Number.isSafeInteger(monitor.pid)||monitor.pid<=0)
   throw Error('INDEPENDENT_MONITOR_PID_REQUIRED');
  // The sensor authenticates against session.json twice on startup. Do not
  // truncate or replace it until an authenticated heartbeat has arrived.
  let previous=0,ready=false;
  const monitorDeadline=Date.now()+15000;
  while(Date.now()<monitorDeadline&&!ready){
   if(monitorSpawnError||hasExited(monitor))throw Error('INDEPENDENT_MONITOR_EXITED');
   try{
    const sample=readJson(sampleFile);
    if(sample?.nonce===nonce&&sample?.pid===monitor.pid&&sample?.state==='FAULT')
     throw Error('INDEPENDENT_MONITOR_SENSOR_FAULT');
    const checked=verifyOwnedArchitectureSample({session:{nonce,monitorPid:monitor.pid},
     sample,owner:{port:PORT,servicePid:1,supervisorPid:1,killOnCloseJob:true},
     headSha:head,previousSequence:0,now:now()});
    if(checked.independentMonitorActive===true&&sample.seq>previous){previous=sample.seq;
     if(previous>=2)ready=true;}
   }catch(error){if(error?.message==='INDEPENDENT_MONITOR_SENSOR_FAULT')throw error;}
   if(!ready)await delay(150);
  }
  if(!ready)throw Error('INDEPENDENT_MONITOR_HEARTBEAT_UNAVAILABLE');
  fs.writeFileSync(sessionFile,JSON.stringify({nonce,headSha:head,
   ownedCalibration:true,monitorPid:monitor.pid}),{flag:'w'});
  ownerLaunchAttempted=true;
  owner=spawnProcess(pythonExe,[OWNER,'--serve-ollama',ollamaExe,dir,nonce,
   String(monitor.pid)],
   {cwd:ROOT,windowsHide:true,stdio:['pipe','pipe','ignore'],
    ...(providerDiagnosticPath?{env:{...process.env,
     MAB_R125_PROVIDER_DIAGNOSTIC_PATH:path.resolve(providerDiagnosticPath)}}:{})});
  owner.on('error',()=>{/* no verified start; existing bounded handshake fails closed */});
  ownerPipeClosed=new Promise(resolve=>owner.once('close',resolve));
  lines=createInterface({input:owner.stdout,crlfDelay:Infinity});
  lines.on('line',pushLine);
  const first=parseOwnedOllamaStartupLine(await nextLine(15000));
  if(first.listenerPid!==first.pid||first.monitorPid!==monitor.pid||
     first.configuredContextLength!==CONTEXT_LENGTH||
     first.configuredParallelRequests!==1||first.configuredMaxLoadedModels!==1||
     first.configuredKeepAliveSeconds!==0||first.cloudDisabled!==true||
     first.configuredFlashAttention!==false||first.configuredKvCacheType!=='f16'||
     first.configuredGpuOverheadBytes!==0||first.configuredScheduleSpread!==false||
     first.configuredMaxQueue!==1)
   throw Error('OWNED_OLLAMA_LISTENER_MONITOR_PID_MISMATCH');
  service={servicePid:first.pid,supervisorPid:owner.pid,monitorPid:monitor.pid,
   monitorId:nonce,port:PORT,killOnCloseJob:true,headSha:head,
   ollamaExecutableSha256,configuredParallelRequests:first.configuredParallelRequests,
   configuredMaxLoadedModels:first.configuredMaxLoadedModels,
   configuredKeepAliveSeconds:first.configuredKeepAliveSeconds,
   configuredFlashAttention:first.configuredFlashAttention,
   configuredKvCacheType:first.configuredKvCacheType,
   configuredGpuOverheadBytes:first.configuredGpuOverheadBytes,
   configuredScheduleSpread:first.configuredScheduleSpread,
   configuredMaxQueue:first.configuredMaxQueue,
   cloudDisabled:first.cloudDisabled};
  service.configuredContextLength=first.configuredContextLength;
  return {
   ...service,
   async checkResourceSafety({phase='PRE_POST',waitForNewSequence=false}={}){
    if(stopped||hasExited(monitor)||hasExited(owner))
     return {status:'HOLD',reason:'OWNED_PROCESS_NOT_ALIVE',resourceSafetyCertified:false};
    try{
     const sample=readJson(sampleFile);
     const result=verifyOwnedArchitectureSample({session:{nonce,monitorPid:monitor.pid},
      sample,owner:service,headSha:head,previousSequence:0,now:now(),detailed:true});
     if(result.independentMonitorActive!==true)return {...result,phase};
     if(sample.seq<=sequence){
      const d=sample.data,floor=phase==='PRE_POST'?RESOURCE_FLOORS.pre:RESOURCE_FLOORS.during;
      if(d.ramFreeMiB<floor.ram||d.commitHeadroomMiB<floor.commit||
         d.gpuFreeMiB<floor.gpu)
       return {status:'HOLD',reason:'RESOURCE_FLOOR_BELOW_REQUIRED',
        resourceSafetyCertified:false,independentMonitorActive:true,
        monitorSequence:sample.seq,observedResourcesMiB:{ramFree:d.ramFreeMiB,
         commitHeadroom:d.commitHeadroomMiB,gpuFree:d.gpuFreeMiB,
         gpuTotal:d.gpuTotalMiB},phase};
      if(waitForNewSequence===true&&sample.seq===sequence)
       return {status:'HOLD',reason:'MONITOR_SEQUENCE_NOT_ADVANCED',
        resourceSafetyCertified:false,independentMonitorActive:false,
        monitorSequence:sample.seq,phase};
      return {status:'HOLD',reason:'INDEPENDENT_MONITOR_SAMPLE_INVALID',
       resourceSafetyCertified:false,phase};
     }
     sequence=sample.seq;
     return {...result,phase};
    }catch(error){
     // A Windows file sharing conflict is not a valid sample. Let the
     // bounded caller re-read, within its existing freshness deadline.
     const transient=waitForNewSequence===true&&['EACCES','EPERM','EBUSY'].includes(error?.code);
     return {status:'HOLD',reason:transient?'MONITOR_SAMPLE_READ_BUSY':'INDEPENDENT_MONITOR_SAMPLE_INVALID',
      resourceSafetyCertified:false};
    }
   },
   async stop(reason='RUN_FINISHED'){return stop(reason);}
  };
 }catch(error){
  let settlement=null;
  try{settlement=await stop('START_FAILED');}catch{}
  throw new OwnedStartupFailure(String(error?.message??'OWNED_START_FAILED').slice(0,160),{
   ownerLaunchAttempted,monitorStopConfirmed:settlement?.monitorStopConfirmed===true,
   ownerJobStopConfirmed:settlement?.ownerStopConfirmed===true,ownerExitConfirmed:settlement?.ownerExitConfirmed===true});
 }
}

const calibratedClearance=(sample,service,now,architectureRequestSha256=ARCHPLAN_REQUEST_SHA256,studio=false,responseFormat='json_schema')=>
 (!studio||(sample?.calibrationResponseFormat===responseFormat&&
  SHA256_RE.test(service.ollamaExecutableSha256??'')&&
  sample?.calibrationOllamaExecutableSha256===service.ollamaExecutableSha256))&&
 sample?.status==='SAFE_FOR_ONE_REQUEST'&&
 sample?.resourceSafetyCertified===true&&
 sample?.inferenceMemoryPeakCalibrated===true&&
 sample?.model===MODEL&&sample?.modelDigest===MODEL_DIGEST&&
 sample?.contextLength===CONTEXT_LENGTH&&
 sample?.maxOutputTokens===MAX_OUTPUT_TOKENS&&
 typeof sample?.calibrationProofSha256==='string'&&
 /^[a-f0-9]{64}$/.test(sample.calibrationProofSha256)&&
 sample?.architectureRequestSha256===architectureRequestSha256&&
 service.configuredContextLength===CONTEXT_LENGTH&&
 service.configuredParallelRequests===1&&
 service.configuredMaxLoadedModels===1&&
 service.configuredKeepAliveSeconds===0&&service.cloudDisabled===true&&
 service.configuredFlashAttention===false&&service.configuredKvCacheType==='f16'&&
 service.configuredGpuOverheadBytes===0&&service.configuredScheduleSpread===false&&
 service.configuredMaxQueue===1&&
 sample?.headSha===service.headSha&&
 typeof sample?.resourceCalibrationId==='string'&&
 /^[a-z0-9._:-]{8,100}$/i.test(sample.resourceCalibrationId)&&
 sample?.ownedServicePort===service.port&&
 sample?.ownedServicePid===service.servicePid&&
 sample?.ownedServiceInKillOnCloseJob===true&&
 sample?.supervisorPid===service.supervisorPid&&
 sample?.monitorPid===service.monitorPid&&
 sample?.monitorId===service.monitorId&&
 sample?.independentMonitorActive===true&&
 Number.isSafeInteger(sample.monitorHeartbeatEpochMs)&&
 sample.monitorHeartbeatEpochMs<=now&&now-sample.monitorHeartbeatEpochMs<=3000&&
 Number.isSafeInteger(sample.measuredAtEpochMs)&&
 sample.measuredAtEpochMs<=now&&now-sample.measuredAtEpochMs<=3000&&
 sample.sharedServiceIdle===true;

const jsonObject=async(fetcher,url,method='GET',signal=AbortSignal.timeout(5000))=>{
 const response=await fetcher(url,{method,redirect:'error',signal});
 if(!response?.ok)throw Error('OWNED_LOCAL_HTTP_UNAVAILABLE');
 return response.json();
};

const preflightJsonObject=async(fetcher,url,endpoint,timeoutMs=5000)=>{
 try{
  const response=await fetcher(url,{method:'GET',redirect:'error',
   signal:AbortSignal.timeout(timeoutMs)});
  if(!response?.ok){
   const status=Number.isInteger(response?.status)&&response.status>=100&&
    response.status<=599?response.status:'UNKNOWN';
   throw Error(`HTTP_${status}`);
  }
  try{return await response.json();}catch{throw Error('INVALID_JSON');}
 }catch(error){
  const message=String(error?.message??'');
  let kind;
  if(/^HTTP_(?:[1-5][0-9]{2}|UNKNOWN)$/.test(message))kind=message;
  else if(message==='INVALID_JSON')kind=message;
  else{
   const code=error?.code??error?.cause?.code;
   if(error?.name==='TimeoutError'||error?.name==='AbortError'||
      code==='ETIMEDOUT'||code==='UND_ERR_CONNECT_TIMEOUT')kind='TIMEOUT';
   else if(code==='ECONNREFUSED')kind='CONNECTION_REFUSED';
   else if(code==='ECONNRESET'||code==='UND_ERR_SOCKET')kind='CONNECTION_RESET';
   else kind='COMMUNICATION_ERROR';
  }
  throw Error(`PREFLIGHT_${endpoint}_${kind}`);
 }
};

// Read a bounded error envelope in memory, retaining ONLY fixed diagnostic
// categories. Never persist or print raw provider error text, prompt or paths.
async function classifyCalibrationHttpFailure(response){
 let reader,timer;
 try{
  if(typeof response?.body?.getReader!=='function')return 'ERROR_BODY_UNAVAILABLE';
  reader=response.body.getReader();
  const read=async()=>{
   const chunks=[];let size=0;
   for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    if(!(value instanceof Uint8Array))return 'ERROR_BODY_UNAVAILABLE';
    size+=value.byteLength;
    if(size>8192)return 'ERROR_BODY_TOO_LARGE';
    chunks.push(Buffer.from(value));
   }
   let error;
   try{const envelope=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    error=typeof envelope?.error==='string'?envelope.error:envelope?.error?.message;
   }catch{return 'ERROR_BODY_NOT_JSON';}
   if(typeof error!=='string')return 'ERROR_MESSAGE_UNAVAILABLE';
   if(/out of memory|not enough memory|insufficient (?:gpu |system )?memory|failed to allocate|cuda_error_out_of_memory/i.test(error))return 'MEMORY_ALLOCATION';
   if(/(?:cuda|cublas|gpu|vulkan|rocm).*(?:error|failed|unavailable|not found)|(?:error|failed).*\b(?:cuda|cublas|gpu|vulkan|rocm)\b/i.test(error))return 'GPU_RUNTIME';
   if(/runner.*(?:terminated|exited|crashed|died|stopped|failed to start)|(?:exit status|process terminated)/i.test(error))return 'MODEL_RUNNER_EXIT';
   if(/(?:model|manifest|blob|gguf).*(?:not found|no such file|invalid|corrupt|failed to open)/i.test(error))return 'MODEL_FILE_OR_FORMAT';
   if(/(?:context length|context window|token limit|response.format|json schema|invalid request|unsupported)/i.test(error))return 'REQUEST_OR_CONTEXT';
   if(/(?:failed to load|error loading|unable to load).*model|model.*(?:failed to load|loading failed)/i.test(error))return 'MODEL_LOAD';
   return 'OTHER_PROVIDER_ERROR';
  };
  return await Promise.race([read(),new Promise(resolve=>{timer=setTimeout(()=>resolve('ERROR_BODY_TIMEOUT'),1500);})]);
 }catch{return 'ERROR_BODY_UNAVAILABLE';}
 finally{clearTimeout(timer);if(reader)try{void reader.cancel().catch(()=>{});}catch{}}
}

// Synthetic stress response, not a building or a SOURCE candidate. Keep
// the same input/output/context envelope while using the structured-output
// protocol of the previously successful author path.
export function r125CalibrationResponseFormat(){
 return {type:'json_schema',json_schema:{name:'r125_resource_calibration_v2',strict:true,
  schema:{type:'object',properties:{payload:{type:'string'}},required:['payload'],
   additionalProperties:false}}};
}
export function validateCalibrationRequest({body,expectedSha256}={}){
 let raw;
 try{raw=JSON.stringify(body);}catch{return {valid:false,reason:'REQUEST_NOT_JSON'};}
 const requestSha256=createHash('sha256').update(raw).digest('hex');
 const messages=body?.messages;
 const valid=body?.model===MODEL&&body?.stream===false&&
  body?.temperature===0.55&&
  JSON.stringify(body?.response_format)===JSON.stringify(r125CalibrationResponseFormat())&&
  body?.max_tokens===MAX_OUTPUT_TOKENS&&Array.isArray(messages)&&
  messages.length===2&&messages[0]?.role==='system'&&
  messages[1]?.role==='user'&&
  messages.every(x=>typeof x.content==='string'&&x.content.length>0)&&
  /R125 RESOURCE CALIBRATION ONLY/.test(messages[0].content)&&
  !/shelterDepth|architectureplan|minecraft building/i.test(messages[1].content)&&
  /^[a-f0-9]{64}$/.test(expectedSha256??'')&&requestSha256===expectedSha256;
 return {valid,reason:valid?'OK':'CALIBRATION_REQUEST_BINDING_MISMATCH',
  requestSha256,body:valid?body:undefined};
}

function ownedSamplePass(sensor,service,phase,now){
 const r=sensor?.observedResourcesMiB;
 const floor=phase==='PRE_POST'?RESOURCE_FLOORS.pre:RESOURCE_FLOORS.during;
 return sensor?.independentMonitorActive===true&&
  sensor?.ownedServiceInKillOnCloseJob===true&&
  sensor?.ownedServicePort===PORT&&sensor?.ownedServicePid===service.servicePid&&
  sensor?.supervisorPid===service.supervisorPid&&
  sensor?.monitorPid===service.monitorPid&&sensor?.monitorId===service.monitorId&&
  Number.isSafeInteger(sensor?.monitorSequence)&&sensor.monitorSequence>0&&
  Number.isSafeInteger(sensor?.monitorHeartbeatEpochMs)&&
  sensor.monitorHeartbeatEpochMs<=now&&now-sensor.monitorHeartbeatEpochMs<=3000&&
  r&&Number.isSafeInteger(r.ramFree)&&Number.isSafeInteger(r.commitHeadroom)&&
  Number.isSafeInteger(r.gpuFree)&&Number.isSafeInteger(r.gpuTotal)&&
  r.gpuTotal>0&&r.gpuFree<=r.gpuTotal&&
  r.ramFree>=floor.ram&&r.commitHeadroom>=floor.commit&&r.gpuFree>=floor.gpu;
}

const exactLoadedModel=body=>Array.isArray(body?.models)&&body.models.length===1&&
 body.models[0]?.name===MODEL&&body.models[0]?.digest===MODEL_DIGEST&&
 body.models[0]?.context_length===CONTEXT_LENGTH&&
 Number.isSafeInteger(body.models[0]?.size)&&body.models[0].size>0&&
 Number.isSafeInteger(body.models[0]?.size_vram)&&body.models[0].size_vram>0;

/** One individually approved synthetic POST. This path does not invoke the
 * ArchitecturePlan adapter or write SOURCE/build outputs. */
export async function runR125ResourceCalibrationOwned({
 calibrationRequest,calibrationRequestSha256,minimumInputTokens=4777,
 evidenceWriter=null
},{controller,fetcher=fetch,approvalVerifier=null,projectLease=null,now=()=>Date.now(),
 timeoutMs=180000,pollMs=300}={}){
 const service=controller;
 const report={schema:'r125-qwen14b-owned-resource-calibration-v1',status:'HOLD',
  reason:'CALIBRATION_NOT_STARTED',model:MODEL,modelDigest:MODEL_DIGEST,
  headSha:service?.headSha??null,contextLength:CONTEXT_LENGTH,
  maxOutputTokens:MAX_OUTPUT_TOKENS,modelPostCount:0,automaticRetries:0,
  resourceSafetyCertified:false,inferenceMemoryPeakCalibrated:false,
  worldContacts:0,worldWrites:0,paidApiCalls:0,shared11434Writes:0,
  gates:Array(9).fill('BLOCKED'),BuildPlan:{operations:[]},samples:[],
  loadedModelObservation:null,unloadedConfirmed:false,
  ownedServiceStopConfirmed:false,monitorStopConfirmed:false};
 const stop=async reason=>{
  try{
   const result=await service?.stop?.(reason);
   report.ownedServiceStopConfirmed=result?.ownerStopConfirmed===true;
   report.monitorStopConfirmed=result?.monitorStopConfirmed===true;
   const diagnostics=safeProviderDiagnostics(result?.providerDiagnostics);
   if(diagnostics)report.ownedProviderDiagnostics=diagnostics;
   if(report.ownedServiceStopConfirmed&&report.monitorStopConfirmed){
    report.unloadedConfirmed=true;
    report.unloadProof='OWNED_KILL_ON_CLOSE_JOB_TERMINATED';
   }
  }catch{}
 };
 const fail=async(reason)=>{
  report.reason=reason;await stop(reason);
  if(evidenceWriter)try{await evidenceWriter(report);}catch{}
  return report;
 };
 if(!service||typeof service.checkResourceSafety!=='function'||
    typeof service.stop!=='function'||service.configuredContextLength!==CONTEXT_LENGTH||
    service.configuredParallelRequests!==1||service.configuredMaxLoadedModels!==1||
    service.configuredKeepAliveSeconds!==0||service.cloudDisabled!==true||
    service.configuredFlashAttention!==false||service.configuredKvCacheType!=='f16'||
    service.configuredGpuOverheadBytes!==0||service.configuredScheduleSpread!==false||
    service.configuredMaxQueue!==1||
    !/^[a-f0-9]{64}$/.test(service.ollamaExecutableSha256??'')||
    !HEAD_RE.test(service.headSha??''))
  return fail('OWNED_CONTEXT_OR_CONTROLLER_MISMATCH');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1000||timeoutMs>180000||
    !Number.isSafeInteger(pollMs)||pollMs<250||pollMs>5000)
  return fail('CALIBRATION_TIMEOUT_OR_POLL_BOUNDS_INVALID');
 const leaseHeld=async()=>{
  if(projectLease===null)return true; // injected/legacy function callers; CLI requires a lease
  try{return typeof projectLease.assertHeld==='function'&&await projectLease.assertHeld()===true;}
  catch{return false;}
 };
 if(!await leaseHeld())return fail('PROJECT_LEASE_LOST');
 const request=validateCalibrationRequest({body:calibrationRequest,
  expectedSha256:calibrationRequestSha256});
 if(!request.valid)return fail(request.reason);
 if(!Number.isSafeInteger(minimumInputTokens)||minimumInputTokens<1||
    minimumInputTokens>12000)return fail('CALIBRATION_INPUT_SCOPE_INVALID');
 const url='http://127.0.0.1:11435/v1/chat/completions';
 const sharedUrl='http://127.0.0.1:11434/api/ps';
 let previousSequence=0;
 const sample=async(phase,{waitForNewSequence=false}={})=>{
  const sequenceDeadline=waitForNewSequence?Date.now()+3000:0;
  for(;;){
   if(!await leaseHeld())throw Error('PROJECT_LEASE_LOST');
   const s=await service.checkResourceSafety({phase,model:MODEL,
    headSha:service.headSha,waitForNewSequence});
   if(s?.reason==='MONITOR_SEQUENCE_NOT_ADVANCED'&&waitForNewSequence){
    const remaining=sequenceDeadline-Date.now();
    if(remaining<=0)throw Error('PRE_POST_MONITOR_SEQUENCE_TIMEOUT');
    await delay(Math.min(50,remaining));
    continue;
   }
   if(s?.reason==='RESOURCE_FLOOR_BELOW_REQUIRED')
    throw Error('PRE_POST_RESOURCE_FLOOR_HOLD');
   const r=s?.observedResourcesMiB;
   const floor=phase==='PRE_POST'?RESOURCE_FLOORS.pre:RESOURCE_FLOORS.during;
   const underFloor=r&&Number.isSafeInteger(r.ramFree)&&
    Number.isSafeInteger(r.commitHeadroom)&&Number.isSafeInteger(r.gpuFree)&&
    (r.ramFree<floor.ram||r.commitHeadroom<floor.commit||r.gpuFree<floor.gpu);
   if(underFloor)throw Error(phase==='PRE_POST'?
    'PRE_POST_RESOURCE_FLOOR_HOLD':'RESOURCE_OR_MONITOR_GUARD');
   if(!ownedSamplePass(s,service,phase,now()))
    throw Error(phase==='PRE_POST'?'PRE_POST_MONITOR_SAMPLE_HOLD':'RESOURCE_OR_MONITOR_GUARD');
   if(s.monitorSequence<=previousSequence)
    throw Error(phase==='PRE_POST'?'PRE_POST_MONITOR_SEQUENCE_INVALID':'RESOURCE_OR_MONITOR_GUARD');
   previousSequence=s.monitorSequence;
   const d=s.observedResourcesMiB;
   report.samples.push({atEpochMs:now(),monitorHeartbeatEpochMs:s.monitorHeartbeatEpochMs,
    monitorSequence:s.monitorSequence,monitorPid:s.monitorPid,
    ownedServicePid:s.ownedServicePid,supervisorPid:s.supervisorPid,
    ramFreeMiB:d.ramFree,commitHeadroomMiB:d.commitHeadroom,
    gpuFreeMiB:d.gpuFree,gpuTotalMiB:d.gpuTotal});
   return s;
  }
 };
 let tags,ownedPs,sharedPs;
 const tagsUrl='http://127.0.0.1:11435/api/tags';
 try{
  if(projectLease===null){
   // Keep injected/legacy caller behavior unchanged.
   [tags,ownedPs,sharedPs]=await Promise.all([
    preflightJsonObject(fetcher,tagsUrl,'OWNED_TAGS'),
    preflightJsonObject(fetcher,'http://127.0.0.1:11435/api/ps','OWNED_PS'),
    preflightJsonObject(fetcher,sharedUrl,'SHARED_PS')]);
  }else{
   // LISTENING establishes ownership, not readiness. A single bounded
   // GET-only retry is allowed for observed startup timeout/reset.
   // No calibration POST, resource floor, identity check or lease is relaxed.
   try{tags=await preflightJsonObject(fetcher,tagsUrl,'OWNED_TAGS');}
   catch(error){
    if(!['PREFLIGHT_OWNED_TAGS_TIMEOUT','PREFLIGHT_OWNED_TAGS_CONNECTION_RESET'].includes(error?.message))throw error;
    report.ownedTagsInitialTimeout=error.message==='PREFLIGHT_OWNED_TAGS_TIMEOUT';
     report.ownedTagsInitialFailure=error.message;
    try{await sample('PRE_POST',{waitForNewSequence:true});}
    catch(guard){return fail(guard?.message??'PRE_POST_MONITOR_SAMPLE_HOLD');}
    if(!await leaseHeld())return fail('PROJECT_LEASE_LOST');
    tags=await preflightJsonObject(fetcher,tagsUrl,'OWNED_TAGS',10000);
    report.ownedTagsReadOnlyRetrySucceeded=true;
   }
   [ownedPs,sharedPs]=await Promise.all([
    preflightJsonObject(fetcher,'http://127.0.0.1:11435/api/ps','OWNED_PS'),
    preflightJsonObject(fetcher,sharedUrl,'SHARED_PS')]);
  }
 }catch(error){return fail(/^PREFLIGHT_(?:OWNED_TAGS|OWNED_PS|SHARED_PS)_(?:HTTP_(?:[1-5][0-9]{2}|UNKNOWN)|CONNECTION_REFUSED|CONNECTION_RESET|TIMEOUT|INVALID_JSON|COMMUNICATION_ERROR)$/.test(error?.message??'')?
  error.message:'PREFLIGHT_COMMUNICATION_ERROR');}
 const models=tags?.models?.filter(x=>x?.name===MODEL)??[];
 if(models.length!==1||models[0].digest!==MODEL_DIGEST||
    models[0].size!==MODEL_SIZE||models[0].details?.quantization_level!=='Q4_K_M'||
    models[0].details?.parameter_size!=='14.8B'||
    !Array.isArray(ownedPs?.models)||ownedPs.models.length!==0||
    !Array.isArray(sharedPs?.models)||sharedPs.models.length!==0)
  return fail('MODEL_DIGEST_OR_COMPETING_MODEL_HOLD');

 try{await sample('PRE_POST',{waitForNewSequence:previousSequence>0});}
 catch(error){return fail(error?.message==='PRE_POST_RESOURCE_FLOOR_HOLD'?
  'PRE_POST_RESOURCE_FLOOR_HOLD':'PRE_POST_MONITOR_SAMPLE_HOLD');}
 try{ownedPs=await jsonObject(fetcher,'http://127.0.0.1:11435/api/ps');}
 catch{return fail('OWNED_MODEL_STATE_RECHECK_FAILED');}
 try{sharedPs=await jsonObject(fetcher,sharedUrl);}
 catch{return fail('SHARED_MODEL_STATE_RECHECK_FAILED');}
 if(!Array.isArray(ownedPs?.models))return fail('OWNED_MODEL_STATE_RECHECK_INVALID');
 if(!Array.isArray(sharedPs?.models))return fail('SHARED_MODEL_STATE_RECHECK_INVALID');
 try{await sample('PRE_POST',{waitForNewSequence:true});}
 catch(error){return fail(error?.message??'PRE_POST_MONITOR_SAMPLE_HOLD');}
 if(ownedPs.models.length!==0||sharedPs.models.length!==0)
  return fail('COMPETING_MODEL_BEFORE_CALIBRATION_POST');
 let approved=false;
 try{approved=typeof approvalVerifier==='function'&&await approvalVerifier({
  purpose:'RESOURCE_CALIBRATION',requestSha256:request.requestSha256,
  model:MODEL,modelDigest:MODEL_DIGEST,headSha:service.headSha,
  endpoint:url,maxPosts:1,automaticRetries:0,contextLength:CONTEXT_LENGTH,
  maxOutputTokens:MAX_OUTPUT_TOKENS,responseFormat:'json_schema',
   ollamaExecutableSha256:service.ollamaExecutableSha256})===true;}catch{}
 if(!approved)
  return fail('INDIVIDUAL_CALIBRATION_APPROVAL_REQUIRED');
 if(projectLease!==null){
  try{await sample('PRE_POST',{waitForNewSequence:true});}
  catch(error){return fail(error?.message??'PRE_POST_MONITOR_SAMPLE_HOLD');}
  if(!await leaseHeld())return fail('PROJECT_LEASE_LOST');
 }

 const abort=new AbortController(),started=now(),deadline=started+timeoutMs;
 report.calibrationStartedAtEpochMs=started;
 report.calibrationRequestSha256=request.requestSha256;
 report.minimumInputTokens=minimumInputTokens;
 report.runtimeSettings={ollamaHost:'127.0.0.1:11435',contextLength:CONTEXT_LENGTH,
  maxOutputTokens:MAX_OUTPUT_TOKENS,temperature:0.55,responseFormat:'json_schema',
  requestEndpoint:url,timeoutMs,automaticRetries:0,
  parallelRequests:service.configuredParallelRequests,
  maxLoadedModels:service.configuredMaxLoadedModels,
  keepAliveSeconds:service.configuredKeepAliveSeconds,cloudDisabled:service.cloudDisabled,
  flashAttention:service.configuredFlashAttention,kvCacheType:service.configuredKvCacheType,
  gpuOverheadBytes:service.configuredGpuOverheadBytes,
  scheduleSpread:service.configuredScheduleSpread,maxQueue:service.configuredMaxQueue,
  ollamaExecutableSha256:service.ollamaExecutableSha256};
 report.resourceMeasurement={source:'existing independent R125 V3.1 sensor',
  sourceCadenceMs:250,observedPollMs:pollMs,
  preflightFloorsMiB:{...RESOURCE_FLOORS.pre},
  inferenceFloorsMiB:{...RESOURCE_FLOORS.during},
  historicalModelVramBytes:11682688531,historicalModelSizeBytes:11682688531,
  historicalModelPlacement:'size_equals_size_vram',
  historicalModelContextLength:CONTEXT_LENGTH,
  historicalModelDigest:MODEL_DIGEST,
  historicalModelEvidence:'V9GateC-bed0cdbc-clean-clone/evidence/r190bm/A/BM_RUNTIME_AFTER.json',
  historicalModelEvidenceSha256:'aad94f5c100fb29ab49ea4ee043771963f7d7f667965a155cf523aa36079e280',
  preflightMarginMiB:3072,
  calibrationReserveMarginMiB:RESOURCE_MARGIN_MIB};
 report.monitorIdentity={monitorPid:service.monitorPid,monitorId:service.monitorId,
  ownedServicePid:service.servicePid,supervisorPid:service.supervisorPid,
  jobPort:service.port,killOnCloseJob:service.killOnCloseJob};
 report.modelPostCount=1;
 let requestDone=false;
 const pending=Promise.resolve().then(()=>fetcher(url,{method:'POST',redirect:'error',
  headers:{'Content-Type':'application/json'},signal:abort.signal,
  body:JSON.stringify(request.body)})).then(async response=>{
   if(!response?.ok){
    // Preserve only numeric status, timing and a bounded fixed category.
    // Raw provider error content is never written to receipts or stdout.
    report.calibrationHttpStatus=Number.isInteger(response?.status)&&
     response.status>=100&&response.status<=599?response.status:null;
    report.calibrationHttpElapsedMs=Math.max(0,now()-started);
    report.calibrationHttpErrorClass=await classifyCalibrationHttpFailure(response);
    throw Error('CALIBRATION_POST_HTTP_FAILED');
   }
   const raw=await response.text();
   if(raw.length<2||raw.length>200000)throw Error('CALIBRATION_RESPONSE_SIZE_INVALID');
   return {value:JSON.parse(raw),responseSha256:createHash('sha256').update(raw).digest('hex')};
  }).then(value=>({ok:true,...value}),error=>({ok:false,error:String(error?.message??error)}))
   .finally(()=>{requestDone=true;});
 let monitorError=null,loadedSeen=false;
 while(!requestDone&&now()<deadline){
  const tick=await Promise.race([pending.then(()=>false),delay(pollMs).then(()=>true)]);
  if(!tick)break;
  try{
   const s=await sample('DURING_INFERENCE',{waitForNewSequence:true});
   const [active,shared]=await Promise.all([
    jsonObject(fetcher,'http://127.0.0.1:11435/api/ps'),
    jsonObject(fetcher,sharedUrl)]);
   if(!Array.isArray(shared?.models)||shared.models.length!==0)
    throw Error('SHARED_SERVICE_BECAME_BUSY');
   if(Array.isArray(active?.models)&&active.models.length===0){
    if(now()-started>20000)throw Error('MODEL_LOAD_NOT_OBSERVED');
   }else if(exactLoadedModel(active)){
    loadedSeen=true;
    const item=active.models[0];
    const placement={sizeBytes:item.size,sizeVramBytes:item.size_vram,
     cpuOffloadEstimateBytes:Math.max(0,item.size-item.size_vram)};
    if(report.loadedModelObservation&&
       JSON.stringify(report.loadedModelObservation.placement)!==JSON.stringify(placement))
     throw Error('MODEL_PLACEMENT_CHANGED_DURING_CALIBRATION');
    report.loadedModelObservation={digest:item.digest,contextLength:item.context_length,
     observedAtEpochMs:now(),placement,resourceSampleSequence:s.monitorSequence};
   }else throw Error('LOADED_MODEL_IDENTITY_OR_CONTEXT_MISMATCH');
  }catch(error){monitorError=String(error?.message??error);break;}
 }
 if(monitorError||!requestDone){
  monitorError=monitorError??(now()>=deadline?'CALIBRATION_TIMEOUT':'CALIBRATION_ABORTED');
  abort.abort();await stop(monitorError);
  await Promise.race([pending,delay(5000)]);
  report.reason=monitorError;
  if(evidenceWriter)try{await evidenceWriter(report);}catch{}
  return report;
 }
 const final=await pending;
 if(!await leaseHeld())return fail('PROJECT_LEASE_LOST');
 if(!final.ok)return fail(final.error);
 const choice=Array.isArray(final.value?.choices)&&final.value.choices.length===1?
  final.value.choices[0]:null;
 report.responseSha256=final.responseSha256;
 report.promptTokens=final.value?.usage?.prompt_tokens??null;
 report.generatedTokens=final.value?.usage?.completion_tokens??null;
 report.inputOutputTokensTotal=Number.isSafeInteger(report.promptTokens)&&
  Number.isSafeInteger(report.generatedTokens)?report.promptTokens+report.generatedTokens:null;
 report.finishReason=choice?.finish_reason??null;
 report.generatedCharacters=typeof choice?.message?.content==='string'?
  choice.message.content.length:null;
 if(!loadedSeen||report.loadedModelObservation?.contextLength!==CONTEXT_LENGTH||
    !Number.isSafeInteger(report.promptTokens)||report.promptTokens<minimumInputTokens||
    report.generatedTokens!==MAX_OUTPUT_TOKENS||report.finishReason!=='length'||
    typeof choice?.message?.content!=='string'||
    report.inputOutputTokensTotal>CONTEXT_LENGTH)
  report.reason='CALIBRATION_OUTPUT_OR_ACTUAL_CONTEXT_NOT_PROVEN';
 await stop('CALIBRATION_FINISHED');
 const rows=report.samples;
 if(report.reason==='CALIBRATION_NOT_STARTED'&&report.unloadedConfirmed&&
    report.ownedServiceStopConfirmed&&report.monitorStopConfirmed&&rows.length>=3){
  report.minimumObservedMiB={
   ramFree:Math.min(...rows.map(x=>x.ramFreeMiB)),
   commitHeadroom:Math.min(...rows.map(x=>x.commitHeadroomMiB)),
   gpuFree:Math.min(...rows.map(x=>x.gpuFreeMiB)),
   gpuTotal:Math.min(...rows.map(x=>x.gpuTotalMiB))};
  report.startResourcesMiB={ramFree:rows[0].ramFreeMiB,
   commitHeadroom:rows[0].commitHeadroomMiB,gpuFree:rows[0].gpuFreeMiB,
   gpuTotal:rows[0].gpuTotalMiB};
  report.status='CALIBRATION_PASS';report.reason='BOUNDED_RESOURCE_ENVELOPE_CAPTURED';
  report.resourceSafetyCertified=true;report.inferenceMemoryPeakCalibrated=true;
 }else if(report.reason==='CALIBRATION_NOT_STARTED')
  report.reason='CALIBRATION_EVIDENCE_OR_STOP_CONFIRMATION_INCOMPLETE';
 if(evidenceWriter)try{await evidenceWriter(report);}catch{
  report.status='HOLD';report.reason='PRIVATE_EVIDENCE_WRITE_FAILED';
  report.resourceSafetyCertified=false;report.inferenceMemoryPeakCalibrated=false;
 }
 return report;
}

/**
 * ArchitecturePlan is the actual contract used by shelterDepth:3. It is not
 * the integrated-semantic V7 IR runner. This gate refuses before POST unless
 * the PRIVATE, model-calibrated probe attests the exact owned service.
 */
const SHA256_RE=/^[a-f0-9]{64}$/;
const OWNED_ENDPOINT='http://127.0.0.1:11435/v1/chat/completions';
const shaText=text=>createHash('sha256').update(text).digest('hex');
/** Offline preparation uses the SAME adapter and settings as owned execution.
 * The injected transport only captures bytes and refuses, never calls HTTP. */
export async function prepareR125StudioNewRequest({model,prompt,headSha}={}, {onWireBody=null}={}){
 if(model!==MODEL||typeof prompt!=='string'||prompt.length<8||prompt.length>8000||
    !HEAD_RE.test(headSha??''))throw Error('STUDIO_NEW_REQUEST_INVALID');
 let exact=null;
 const author=createR125ArchitecturePlanLocalAdapter({model,endpoint:OWNED_ENDPOINT,
  maxOutputTokens:MAX_OUTPUT_TOKENS,ownedSchema:true,onRawModelResponse:()=>{},
  fetcher:async(url,init)=>{
   if(exact!==null||url!==OWNED_ENDPOINT||init.method!=='POST'||init.redirect!=='error')
    throw Error('STUDIO_PREPARE_BOUNDARY');
   exact=String(init.body);return {ok:false,status:418};
  }});
 try{await author({prompt});throw Error('STUDIO_PREPARE_UNEXPECTED_SUCCESS');}
 catch(error){if(exact===null||!String(error?.message).includes('LOCAL_HTTP_418'))throw error;}
 // Only the in-process PRIVATE verifier needs the exact payload to determine
 // calibrated input scope. Never expose it in CLI stdout or the public receipt.
 if(onWireBody!==null)await onWireBody(exact);
 return {schema:'r125-studio-new-request-v1',mode:'new',headSha,model,
  briefSha256:shaText(prompt),requestSha256:shaText(exact),endpoint:OWNED_ENDPOINT,
  maxOutputTokens:MAX_OUTPUT_TOKENS,modelPostCount:0};
}
/** Offline generic request using the same owned endpoint/model/settings. */
export async function prepareOwnedGenericReviewRequest({model,prompt,headSha,boundsLimit,outDir,previousDesign=null,editBox=null}={}, {onWireBody=null}={}){
 if(model!==MODEL||!HEAD_RE.test(headSha??''))throw Error('GENERIC_OWNED_REQUEST_INVALID');
 const previous=previousDesign===null?null:compileDesign(previousDesign);
 const request=await prepareGenericReviewRequest({model,prompt,boundsLimit,previousDesign,editBox,endpoint:OWNED_ENDPOINT,maxOutputTokens:MAX_OUTPUT_TOKENS,
  ...(previousDesign===null?{reasoningEffort:'none'}:{})},{onWireBody});
 return {...request,purpose:'GENERIC_B143_REVIEW',headSha,briefSha256:shaText(prompt),
  ...(previous?{previousSourceSha256:previous.sourceSha256,previousGeometrySha256:previous.geometrySha256}:{}),
  ...(outDir?{outDir:path.resolve(outDir)}:{})};
}
/** One generic review artifact set, saved only in a new external directory.
 * The monitored transport owns authorization and POST accounting.
 */
async function runOwnedGenericReview(args,{fetcher,timeoutMs}){
 const outDir=path.resolve(args.outDir);
 ensurePrivateNewDirectory(outDir);
 fs.mkdirSync(outDir,{mode:0o700});
 const write=(name,value)=>fs.writeFileSync(path.join(outDir,name),value,{encoding:'utf8',flag:'wx',mode:0o600});
 write('REQUEST_ORIGINAL.txt',args.prompt);
 const previous=args.previousDesign==null?null:compileDesign(args.previousDesign);
 if(previous)write('PREVIOUS_SOURCE.json',JSON.stringify(args.previousDesign,null,2));
 let dispatchedRequestSha256=null;
 const trackedFetch=async(url,init)=>{
  const wireSha256=shaText(init.body);
  const response=await fetcher(url,init);
  dispatchedRequestSha256=wireSha256;
  return response;
 };
 const proposal=await generateGenericReview({model:args.model,prompt:args.prompt,
  boundsLimit:args.boundsLimit,previousDesign:args.previousDesign??null,editBox:args.editBox??null,endpoint:OWNED_ENDPOINT,maxOutputTokens:MAX_OUTPUT_TOKENS,timeoutMs,fetcher:trackedFetch,
  ...(args.previousDesign==null?{reasoningEffort:'none'}:{}),
  onRawModelResponse:raw=>write('MODEL_RESPONSE_ORIGINAL.txt',raw)});
 write('B143_SOURCE_REVIEW_ONLY.json',JSON.stringify(proposal.design,null,2));
 const report={schema:'mab-generic-review-run-v1',status:'SOURCE_READY_REVIEW_ONLY',
  sourceVerified:true,model:args.model,requestSha256:shaText(args.prompt),dispatchedRequestSha256,
  ...(previous?{generationMode:'revision',previousSourceSha256:previous.sourceSha256,previousGeometrySha256:previous.geometrySha256}:{}),
  ...(proposal.editBox?{editBox:proposal.editBox,revisionDelta:proposal.revisionDelta}:{}),
  sourceSha256:proposal.scene.sourceSha256,geometrySha256:proposal.scene.geometrySha256,
  voxels:proposal.scene.stats.voxels,worldContacts:0,worldWrites:0,constructionApproved:false,
  executionAllowed:false,artStatus:'NOT_REVIEWED',BuildPlan:{operations:[]}};
 write('RUN_REPORT.json',JSON.stringify(report,null,2));
 return {report,outputDirectory:outDir};
}
/** Receipt is emitted only after the existing owned lifecycle has settled.
 * A runner SOURCE report alone must not trigger Studio import. */
const GENERIC_SOURCE_FAILURE_CODES=new Set([
 'B143_BOX_COORD','B143_ELLIPSOID_COORD','B143_CYLINDER_COORD','B143_TORUS_COORD',
 'B143_BEAM_COORD','B143_STAIRCASE_FIELDS','B143_SHELL_TOO_THICK',
 'B143_OUTSIDE_LOCAL_BOUNDS','B143_MATERIAL','B143_SCHEMA_OR_MODE',
 'B143_BOUNDS_FIELDS','B143_BOUNDS',
 'B143_WORK_BUDGET','B143_VOXEL_BUDGET','B143_ELEMENT_COUNT','B143_EMPTY_GEOMETRY',
 'B198A_MODEL_RESPONSE_NOT_JSON','B198A_UNTRUSTED_MODEL_PROPOSAL_FIELDS',
 'B198A_MISSING_DESIGN_OBJECT','B198A_EXPLANATION_MISSING','B198A_UNTRUSTED_ASSUMPTIONS',
 'B198G_LOCAL_B143_BOUNDS_LIMIT_EXCEEDED','B198G_LOCAL_TRUNCATED_MODEL_RESPONSE',
 'B198G_LOCAL_GENERIC_RESPONSE_NOT_COMPLETE','GENERIC_PROVIDER_RESPONSE_JSON_INVALID',
 'V46_GENERIC_REVISION_ID_CHANGED','V46_GENERIC_REVISION_BOUNDS_CHANGED','V46_GENERIC_REVISION_OUTSIDE_EDIT_BOX'
]);
export function summarizeR125StudioRun(request,result,runPath,lockReleased){
 const settled=result?.modelPostCount===1&&result.unloadConfirmed===true&&
  result.ownedServiceStopConfirmed===true&&result.monitorStopConfirmed===true&&
  result.loadedModelObserved===true&&lockReleased===true;
 const generic=request.schema==='mab-generic-review-request-v1';
 const wireMatches=!generic||(SHA256_RE.test(request.requestSha256??'')&&
  result?.dispatchedRequestSha256===request.requestSha256);
 const scopeMatches=!request.editBox||(JSON.stringify(result?.editBox)===JSON.stringify(request.editBox)&&
  result?.revisionDelta?.scopeChecked===true&&result.revisionDelta.outsideChanges===0);
 const ready=settled&&wireMatches&&scopeMatches&&result.sourceVerified===true&&
  result.requestSha256===request.briefSha256&&result.model===request.model&&
  (request.mode!=='revision'||(result.generationMode==='revision'&&result.previousSourceSha256===request.previousSourceSha256&&result.previousGeometrySha256===request.previousGeometrySha256))&&
  SHA256_RE.test(result.sourceSha256??'')&&SHA256_RE.test(result.geometrySha256??'');
 return {schema:'r125-studio-owned-result-v1',mode:request.schema==='mab-generic-review-request-v1'?(request.mode==='revision'?'generic-revision':'generic-review'):'new',
  status:ready?'SOURCE_READY_REVIEW_ONLY':result?.reason==='MONITOR_INTERRUPTED'?'INTERRUPTED':'HOLD',
  reason:ready?null:settled&&result?.sourceVerified===true&&!scopeMatches?'STUDIO_REVISION_SCOPE_UNVERIFIED':settled&&result?.sourceVerified===true&&!wireMatches?'STUDIO_WIRE_REQUEST_MISMATCH':result?.reason??result?.status??'EXECUTION_NOT_SETTLED',
  ...(request.schema==='mab-generic-review-request-v1'&&!ready&&
    result?.reason==='ARCHITECTURE_PLAN_RUN_FAILED'&&GENERIC_SOURCE_FAILURE_CODES.has(result.reasonDetail)?
    {sourceFailureCode:result.reasonDetail}:{}),
  headSha:request.headSha,model:request.model,modelDigest:MODEL_DIGEST,
  briefSha256:request.briefSha256,requestSha256:request.requestSha256,
  ...(request.mode==='revision'?{previousSourceSha256:request.previousSourceSha256,previousGeometrySha256:request.previousGeometrySha256}:{}),
  ...(request.editBox?{editBox:request.editBox,...(ready?{revisionDelta:result.revisionDelta}:{})}:{}),
  ...(ready&&generic&&result.boundedReplayEvidence?{boundedReplayEvidence:result.boundedReplayEvidence}:{}),
  runPath:ready?runPath:null,sourceVerified:ready,
  sourceSha256:ready?result.sourceSha256:null,geometrySha256:ready?result.geometrySha256:null,
  modelPostCount:result?.modelPostCount??0,automaticRetries:0,
  loadedModelObserved:result?.loadedModelObserved===true,
  unloadConfirmed:result?.unloadConfirmed===true,ownedServiceStopConfirmed:result?.ownedServiceStopConfirmed===true,
  monitorStopConfirmed:result?.monitorStopConfirmed===true,projectLockReleased:lockReleased===true,
  ...(result?.ownedProviderDiagnostics!==undefined?{ownedProviderDiagnostics:result.ownedProviderDiagnostics,ownedProviderStopReason:result.ownedProviderStopReason,transportFailureCode:result.transportFailureCode,transportFailurePhase:result.transportFailurePhase,transportFailureAtEpochMs:result.transportFailureAtEpochMs,monitorStopReason:result.monitorStopReason,monitorFailureDetail:result.monitorFailureDetail,monitorFaultClass:result.monitorFaultClass,monitorExitCode:result.monitorExitCode}:{}),
  artStatus:'NOT_REVIEWED',worldContacts:0,worldWrites:0,constructionApproved:false,
  executionAllowed:false,BuildPlan:{operations:[]},gates:Array(9).fill('BLOCKED')};
}

/** Only announce readiness if the exact reviewed receipt was stored.
 * An existing (even stale or empty) receipt is never overwritten. */
function saveBoundedStudioReceipt(outDir,receipt){
 try{
  if(!fs.lstatSync(outDir).isDirectory())throw Error('RUN_DIRECTORY_NOT_REGULAR');
  const text=JSON.stringify(receipt,null,2);
  fs.writeFileSync(path.join(outDir,'BOUNDED_OWNED_RESULT.json'),text,
   {encoding:'utf8',flag:'wx',mode:0o600});
  const capturePin=receipt.status==='SOURCE_READY_REVIEW_ONLY'&&
   receipt.resourceMode==='BOUNDED_REAL_REQUEST_TRIAL'&&receipt.modelPostCount===1&&
   receipt.boundedReplayEvidence?.schema==='mab-bounded-offline-replay-evidence-v1'&&
   SHA256_RE.test(receipt.requestSha256??'')?{
    schema:'mab-bounded-offline-replay-pin-v1',
    receiptSha256:shaText(text),requestSha256:receipt.requestSha256
   }:null;
  return {receipt,capturePin};
 }catch{
  // Never hide the earlier true failure or retry the model because disk handoff failed.
  if(receipt.status!=='SOURCE_READY_REVIEW_ONLY')return {receipt,capturePin:null};
  const {revisionDelta:discard,boundedReplayEvidence:discardReplay,...held}=receipt;
  return {receipt:{...held,status:'HOLD',reason:'STUDIO_RECEIPT_SAVE_FAILED',sourceVerified:false,
   sourceSha256:null,geometrySha256:null,runPath:null},capturePin:null};
 }
}

export function publishBoundedStudioReceipt(outDir,receipt){
 return saveBoundedStudioReceipt(outDir,receipt).receipt;
}

// A CLI caller can preserve the preceding pin outside the run folder now,
// rather than compute a new "trusted" pin from the recovered folder later.
// Studio continues to read and compare only the last, unchanged JSON record.
export function emitStudioRunHandoff(outDir,receipt,publishBounded,writeLine=console.log){
 const saved=publishBounded?saveBoundedStudioReceipt(outDir,receipt):{receipt,capturePin:null};
 if(saved.capturePin)writeLine(JSON.stringify(saved.capturePin));
 writeLine(JSON.stringify(saved.receipt));
 return saved.receipt;
}

function readStudioArtifactText(file,maxBytes){
 let fd;
 try{
  if(!fs.lstatSync(file).isFile())throw Error();
  fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NONBLOCK??0)|(fs.constants.O_NOFOLLOW??0));
  const stat=fs.fstatSync(fd);
  if(!stat.isFile()||stat.size===0||stat.size>maxBytes)throw Error();
  const bytes=Buffer.alloc(stat.size+1);
  let size=0;
  while(size<bytes.length){
   const n=fs.readSync(fd,bytes,size,bytes.length-size,null);
   if(n===0)break;
   size+=n;
  }
  if(size!==stat.size)throw Error();
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes.subarray(0,size));
 }catch{throw Error('STUDIO_RUN_ARTIFACT_MISMATCH');}
 finally{if(fd!==undefined)fs.closeSync(fd);}
}

function parseStudioArtifact(text){
 try{
  const parsed=parseUnambiguousJson(text);
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error();
  return parsed;
 }catch{throw Error('STUDIO_RUN_ARTIFACT_MISMATCH');}
}

// Re-read the exact artifact Studio will import. A missing, altered or
// substituted SOURCE is not ready merely because the earlier compile passed.
export function verifyOwnedGenericReviewArtifact(request,result,outDir){
 if(typeof request.outDir!=='string'||path.resolve(outDir)!==request.outDir||
    !fs.lstatSync(outDir).isDirectory())throw Error('STUDIO_RUN_ARTIFACT_MISMATCH');
 const digests={};
 const read=(name,maxBytes)=>{
  const text=readStudioArtifactText(path.join(outDir,name),maxBytes);
  digests[name]=shaText(text);
  return text;
 };
 const saved=parseStudioArtifact(read('RUN_REPORT.json',300000));
 const brief=read('REQUEST_ORIGINAL.txt',1024*1024);
 if(!SHA256_RE.test(request.requestSha256??'')||
    saved.dispatchedRequestSha256!==request.requestSha256||
    result.dispatchedRequestSha256!==request.requestSha256)
  throw Error('STUDIO_WIRE_REQUEST_MISMATCH');
 const reportFields={schema:'mab-generic-review-run-v1',status:'SOURCE_READY_REVIEW_ONLY',
  sourceVerified:true,model:request.model,requestSha256:request.briefSha256,
  worldContacts:0,worldWrites:0,constructionApproved:false,executionAllowed:false,
  artStatus:'NOT_REVIEWED',BuildPlan:{operations:[]}};
 if(shaText(brief)!==request.briefSha256||
    !Object.entries(reportFields).every(([key,value])=>
     isDeepStrictEqual(saved[key],value)&&isDeepStrictEqual(result[key],value)))
  throw Error('STUDIO_RUN_ARTIFACT_MISMATCH');
 const source=parseStudioArtifact(read('B143_SOURCE_REVIEW_ONLY.json',1024*1024));
 const originalText=read('MODEL_RESPONSE_ORIGINAL.txt',300000);
 const original=parseStudioArtifact(originalText);
 if(result.resourceMode==='BOUNDED_REAL_REQUEST_TRIAL'){
  const provider=read('BOUNDED_PROVIDER_RESPONSE_ORIGINAL.json',BOUNDED_RESPONSE_MAX_BYTES);
  const usage=parseStudioArtifact(read('BOUNDED_RESPONSE_USAGE.json',300000));
  const envelope=parseStudioArtifact(provider),choice=envelope.choices?.[0];
  // The in-memory observation was made by the monitored single-POST
  // transport. Files from another run cannot authenticate one another.
  if(!isDeepStrictEqual(usage,result.boundedResponseUsageEvidence)||
     usage.schema!=='r125-bounded-response-usage-v1'||usage.requestSha256!==request.requestSha256||
     usage.responseSha256!==shaText(provider)||usage.allow!==true||usage.finishReason!=='stop'||
     !Array.isArray(envelope.choices)||envelope.choices.length!==1||
     choice?.finish_reason!=='stop'||choice.message?.content!==originalText)
   throw Error('STUDIO_RUN_ARTIFACT_MISMATCH');
 }
 // Match Studio's ordered JSON identity. JSON serialization treats -0
 // like 0, but must never silently turn a non-finite number into null.
 const canonical=value=>JSON.stringify(value,(_key,item)=>{
  if(typeof item==='number'&&!Number.isFinite(item))throw Error('STUDIO_RUN_ARTIFACT_MISMATCH');
  return item;
 });
 if(canonical(original.design)!==canonical(source))throw Error('STUDIO_RUN_ARTIFACT_MISMATCH');
 const scene=compileDesign(source);
 if(scene.sourceSha256!==saved.sourceSha256||scene.sourceSha256!==result.sourceSha256||
    scene.geometrySha256!==saved.geometrySha256||scene.geometrySha256!==result.geometrySha256||
    scene.stats.voxels!==saved.voxels||scene.stats.voxels!==result.voxels)
  throw Error('STUDIO_RUN_ARTIFACT_MISMATCH');
 if(request.mode==='revision'||request.editBox){
  const previous=parseStudioArtifact(read('PREVIOUS_SOURCE.json',1024*1024));
  const before=compileDesign(previous);
  if(before.sourceSha256!==request.previousSourceSha256||before.geometrySha256!==request.previousGeometrySha256||
     ![saved,result].every(item=>item.generationMode==='revision'&&
      item.previousSourceSha256===before.sourceSha256&&item.previousGeometrySha256===before.geometrySha256))
   throw Error('STUDIO_REVISION_SCOPE_UNVERIFIED');
  if(request.editBox){
   if(!isDeepStrictEqual(saved.editBox,request.editBox)||!isDeepStrictEqual(result.editBox,request.editBox))
    throw Error('STUDIO_REVISION_SCOPE_UNVERIFIED');
   const delta=inspectScopedGenericRevision(previous,source,request.editBox);
   if(!isDeepStrictEqual(delta,saved.revisionDelta)||!isDeepStrictEqual(delta,result.revisionDelta))
    throw Error('STUDIO_REVISION_SCOPE_UNVERIFIED');
  }
 }else if([saved,result].some(item=>['generationMode','previousSourceSha256','previousGeometrySha256',
   'editBox','revisionDelta'].some(key=>Object.hasOwn(item,key)))){
  throw Error('STUDIO_REVISION_SCOPE_UNVERIFIED');
 }
 if(request.mode==='revision'&&!request.editBox&&[saved,result].some(item=>
  Object.hasOwn(item,'editBox')||Object.hasOwn(item,'revisionDelta')))throw Error('STUDIO_REVISION_SCOPE_UNVERIFIED');
 if(result.resourceMode==='BOUNDED_REAL_REQUEST_TRIAL')
  return {schema:'mab-bounded-offline-replay-evidence-v1',artifacts:digests,
   effectiveBoundsLimit:{...request.effectiveBoundsLimit}};
}

// Actual CLI and offline fixtures use one decision boundary. Preserve leader
// settlement and POST accounting, but retract readiness on any broken handoff.
export function reviewStudioRunForHandoff(request,result,outDir){
 if(result.sourceVerified!==true)return result;
 try{
  if(request.schema==='mab-generic-review-request-v1'){
   const boundedReplayEvidence=verifyOwnedGenericReviewArtifact(request,result,outDir);
   return boundedReplayEvidence?{...result,boundedReplayEvidence}:result;
  }else{
   const saved=readJson(path.join(outDir,'RUN_REPORT.json'),1000000);
   if(saved.sourceVerified!==true||saved.model!==request.model||saved.requestSha256!==request.briefSha256||
      saved.sourceSha256!==result.sourceSha256||saved.geometrySha256!==result.geometrySha256||
      shaText(fs.readFileSync(path.join(outDir,'REQUEST_ORIGINAL.txt'),'utf8'))!==request.briefSha256||
      !fs.statSync(path.join(outDir,'B143_SOURCE_REVIEW_ONLY.json')).isFile())
    throw Error('STUDIO_RUN_ARTIFACT_MISMATCH');
  }
  return result;
 }catch{return {...result,sourceVerified:false,reason:'STUDIO_RUN_ARTIFACT_MISMATCH'};}
}

export async function runR125ArchitecturePlanOwned(args,{
 controller,calibratedResourceProbe=null,runner=runR125LocalArchitecturePlan,
 fetcher=fetch,exactRequestApprovalVerifier=null,now=()=>Date.now(),timeoutMs=180000,
 studioRequest=null,projectLease=null,boundedStudio=null
}={}){
 if(args?.repairOnce===true)return hold('OWNED_RUNNER_RETRY_FORBIDDEN');
 if(studioRequest===null&&(typeof args?.prompt!=='string'||!/(?:entry\s*[.:]\s*shelterDepth\s*[:=：]\s*3|entry\.shelterDepth\s*[:=：]\s*3)/i.test(args.prompt)))
  return hold('SHELTER_DEPTH_3_MUST_BE_IN_ORIGINAL_BRIEF');
 if(!controller||typeof controller.checkResourceSafety!=='function'||
    typeof controller.stop!=='function'||!Number.isSafeInteger(controller.servicePid))
  return hold('OWNED_SERVICE_CONTROLLER_REQUIRED');
 const service=controller;
 const studio=studioRequest!==null;
 const generic=studioRequest?.schema==='mab-generic-review-request-v1';
 const responseFormat=generic?'json_object':'json_schema';
 const calibrationFormat='json_schema';
 const calibrationRequestSha=generic?ARCHPLAN_REQUEST_SHA256:
  studio?studioRequest.requestSha256:ARCHPLAN_REQUEST_SHA256;
 const expectedRequest=studio?studioRequest.requestSha256:ARCHPLAN_REQUEST_SHA256;
 let studioWireBody=null;
 let boundedPolicy=null;
 const bounded=boundedStudio!==null;
 if(bounded&&!studio){
  const stopped=await service.stop('BOUNDED_STUDIO_NEW_ONLY');
  return hold('BOUNDED_STUDIO_NEW_ONLY',{ownedServiceStopConfirmed:stopped?.ownerStopConfirmed===true,monitorStopConfirmed:stopped?.monitorStopConfirmed===true});
 }
 if(studio){
  let valid=false;
  try{
   const prepare=generic?prepareOwnedGenericReviewRequest:prepareR125StudioNewRequest;
   const prepared=await prepare({model:args.model,prompt:args.prompt,headSha:service.headSha,...(generic?{boundsLimit:args.boundsLimit,outDir:args.outDir,previousDesign:args.previousDesign,editBox:args.editBox}:{})},
    {onWireBody:body=>{studioWireBody=body;}});
   valid=JSON.stringify(prepared)===JSON.stringify(studioRequest)&&
    Object.keys(args).every(k=>(generic?['model','prompt','outDir','boundsLimit','previousDesign','editBox']:['model','prompt','outDir']).includes(k))&&
    typeof projectLease?.assertHeld==='function'&&await projectLease.assertHeld()===true;
  }catch{}
  if(!valid){
   const stopped=await service.stop('STUDIO_REQUEST_OR_PROJECT_LEASE_UNVERIFIED');
   return hold('STUDIO_REQUEST_OR_PROJECT_LEASE_UNVERIFIED',{
    ownedServiceStopConfirmed:stopped?.ownerStopConfirmed===true,
    monitorStopConfirmed:stopped?.monitorStopConfirmed===true});
  }
 }
 if(bounded){
  try{
   if(typeof boundedStudio.loadEvidence!=='function'||typeof boundedStudio.verifyApproval!=='function')
    throw Error('BOUNDED_PRIVATE_BINDING_REQUIRED');
   const evidence=await boundedStudio.loadEvidence({request:studioRequest,wireBody:studioWireBody,
    modelDigest:MODEL_DIGEST,runtimeSha256:service.ollamaExecutableSha256,contextLength:CONTEXT_LENGTH,
    maxOutputTokens:MAX_OUTPUT_TOKENS,responseFormat});
   if(await projectLease.assertHeld()!==true)throw Error('PROJECT_LEASE_LOST');
   boundedPolicy=createStudioBoundedPolicy({request:studioRequest,wireBody:studioWireBody,service,evidence});
  }catch{
   const stopped=await service.stop('BOUNDED_PRIVATE_EVIDENCE_HOLD');
   return hold('BOUNDED_PRIVATE_EVIDENCE_HOLD',{ownedServiceStopConfirmed:stopped?.ownerStopConfirmed===true,monitorStopConfirmed:stopped?.monitorStopConfirmed===true});
  }
 }
 const clearance=(sample,phase='PRE_POST')=>bounded
  ?ownedSamplePass(sample,service,phase,now())&&
   (phase!=='PRE_POST'||boundedPolicy.evaluate(sample.observedResourcesMiB).status==='ESTIMATE_ONLY')
  :calibratedClearance(sample,service,now(),calibrationRequestSha,studio,calibrationFormat);
 const boundedSampleReason=(sample,phase='PRE_POST')=>{
  const known=['OWNED_PROCESS_NOT_ALIVE','RESOURCE_FLOOR_BELOW_REQUIRED','INDEPENDENT_MONITOR_SAMPLE_INVALID','OWNED_SENSOR_OR_PROCESS_IDENTITY_UNVERIFIED','MONITOR_SEQUENCE_NOT_ADVANCED','MONITOR_SAMPLE_READ_BUSY','MONITOR_HEARTBEAT_OUT_OF_RANGE'];
  if(!ownedSamplePass(sample,service,phase,now())){
   if(known.includes(sample?.reason))return sample.reason;
   if(sample?.independentMonitorActive===true){
    const stamp=sample.monitorHeartbeatEpochMs;
    if(Number.isSafeInteger(stamp)&&(stamp>now()||now()-stamp>3000))return 'MONITOR_HEARTBEAT_OUT_OF_RANGE';
    const r=sample.observedResourcesMiB,f=phase==='PRE_POST'?RESOURCE_FLOORS.pre:RESOURCE_FLOORS.during;
    if(r&&[r.ramFree,r.commitHeadroom,r.gpuFree].every(int)&&
       (r.ramFree<f.ram||r.commitHeadroom<f.commit||r.gpuFree<f.gpu))return 'RESOURCE_FLOOR_BELOW_REQUIRED';
    return 'OWNED_SENSOR_OR_PROCESS_IDENTITY_UNVERIFIED';
   }
   return 'RESOURCE_OR_HEARTBEAT_HOLD';
  }
  if(phase==='PRE_POST'&&boundedPolicy.evaluate(sample.observedResourcesMiB).status!=='ESTIMATE_ONLY'){
   const reason=boundedPolicy.evaluate(sample.observedResourcesMiB).reason;
   return ['ESTIMATED_BUDGET_INSUFFICIENT','HISTORICAL_RESOURCE_OBSERVATION_INVALID','INPUT_TOKEN_BOUND_UNKNOWN_OR_TOO_LARGE','HISTORICAL_RUNTIME_SCOPE_UNKNOWN','REQUEST_SCOPE_MISMATCH','REQUEST_BINDING_INVALID'].includes(reason)?reason:'BOUNDED_BUDGET_UNVERIFIED';
  }
  return null;
 };
 const assertFreshBounded=(sample,prior)=>{
  const reason=boundedSampleReason(sample);
  if(reason)throw Error(reason);
  if(prior&&sample.monitorSequence<=prior.monitorSequence)throw Error('MONITOR_SEQUENCE_NOT_ADVANCED');
 };
 const attest=async (phase,{waitForNewSequence=false}={})=>{
  let sensor;
  const deadline=Date.now()+3000;
  for(;;){
   if(studio&&await projectLease.assertHeld()!==true)throw Error('PROJECT_LEASE_LOST');
   sensor=await service.checkResourceSafety({phase,model:MODEL,headSha:service.headSha,waitForNewSequence});
   if(!waitForNewSequence||!(sensor?.reason==='MONITOR_SEQUENCE_NOT_ADVANCED'||
     bounded&&sensor?.reason==='MONITOR_SAMPLE_READ_BUSY'))break;
   if(Date.now()>=deadline)throw Error('PRE_POST_MONITOR_SEQUENCE_TIMEOUT');
   await delay(50);
  }
  if(studio&&!ownedSamplePass(sensor,service,phase,now())){
   if(bounded)return sensor;
   return hold('RESOURCE_OR_HEARTBEAT_HOLD');
  }
  if(bounded||!calibratedResourceProbe)return sensor;
  const calibrated=await calibratedResourceProbe({sensor,service,phase,model:MODEL,
   headSha:service.headSha,...(studio?{architectureRequestSha256:expectedRequest,
    wireBody:studioWireBody,mode:generic?studioRequest.mode:'new',...(generic?{purpose:'GENERIC_B143_REVIEW',responseFormat}: {})}: {})});
  if(!calibratedClearance(calibrated,service,now(),calibrationRequestSha,studio,calibrationFormat))return sensor;
  return calibrated;
 };
 let pre,preError=null;
 try{pre=await attest('PRE_POST',{waitForNewSequence:bounded});}catch(error){pre=null;preError=error;}
 if(!clearance(pre)){
  const stopped=await service.stop('UNCALIBRATED_PRE_POST_HOLD');
  return hold(bounded?(['PROJECT_LEASE_LOST','PRE_POST_MONITOR_SEQUENCE_TIMEOUT'].includes(preError?.message)?preError.message:boundedSampleReason(pre)??'BOUNDED_PRE_POST_BUDGET_OR_MONITOR_HOLD'):pre?.reason??'QWEN_PEAK_CALIBRATION_REQUIRED',{
   observedResourcesMiB:pre?.observedResourcesMiB??null,
   ownedServiceStopConfirmed:stopped?.ownerStopConfirmed===true,
   monitorStopConfirmed:stopped?.monitorStopConfirmed===true});
 }
  // Identity and idle checks are GET-only. Shared 11434 is queried read-only
  // for an idle check; this path never posts to or stops that service.
 // Bounded startup retries GET only; refresh independent clearance.
 const boundedStartupGet=async(url,label)=>{
  try{return await preflightJsonObject(fetcher,url,label);}
  catch(error){
   if(!new RegExp('^PREFLIGHT_'+label+'_(TIMEOUT|CONNECTION_RESET|CONNECTION_REFUSED)$').test(error?.message??''))throw error;
   const fresh=await attest('PRE_POST',{waitForNewSequence:true});
   assertFreshBounded(fresh,pre);
   pre=fresh;
   if(await projectLease.assertHeld()!==true)throw Error('PROJECT_LEASE_LOST');
   return preflightJsonObject(fetcher,url,label,10000);
  }
 };
 try{
  let tags;
  if(bounded)tags=await boundedStartupGet('http://127.0.0.1:11435/api/tags','OWNED_TAGS');
  else if(studio){
   try{tags=await preflightJsonObject(fetcher,'http://127.0.0.1:11435/api/tags','OWNED_TAGS');}
   catch(error){
    if(!['PREFLIGHT_OWNED_TAGS_TIMEOUT','PREFLIGHT_OWNED_TAGS_CONNECTION_RESET'].includes(error?.message))throw error;
    const fresh=await attest('PRE_POST',{waitForNewSequence:true});
    if(!clearance(fresh)||
       fresh.monitorSequence<=pre.monitorSequence)throw Error('RESOURCE_OR_HEARTBEAT_HOLD');
    pre=fresh;
    if(await projectLease.assertHeld()!==true)throw Error('PROJECT_LEASE_LOST');
    tags=await preflightJsonObject(fetcher,'http://127.0.0.1:11435/api/tags','OWNED_TAGS',10000);
   }
  }else{
   const tagsResponse=await fetcher('http://127.0.0.1:11435/api/tags',
    {method:'GET',redirect:'error',signal:AbortSignal.timeout(5000)});
   tags=tagsResponse?.ok?await tagsResponse.json():null;
  }
  const matches=tags?.models?.filter(entry=>entry?.name===MODEL)??[];
  let ps,shared;
  if(bounded){
   ps=await boundedStartupGet('http://127.0.0.1:11435/api/ps','OWNED_PS');
   shared=await boundedStartupGet('http://127.0.0.1:11434/api/ps','SHARED_PS');
  }else{
  const psResponse=await fetcher('http://127.0.0.1:11435/api/ps',
   {method:'GET',redirect:'error',signal:AbortSignal.timeout(5000)});
  ps=psResponse?.ok?await psResponse.json():null;
  const sharedResponse=await fetcher('http://127.0.0.1:11434/api/ps',
   {method:'GET',redirect:'error',signal:AbortSignal.timeout(5000)});
  shared=sharedResponse?.ok?await sharedResponse.json():null;
  }
  if(matches.length!==1||matches[0].digest!==MODEL_DIGEST||
     matches[0].size!==MODEL_SIZE||matches[0].details?.quantization_level!=='Q4_K_M'||
     !Array.isArray(ps?.models)||ps.models.length!==0||
     !Array.isArray(shared?.models)||shared.models.length!==0){
   const stopped=await service.stop('OWNED_MODEL_IDENTITY_OR_IDLE_HOLD');
   return hold('OWNED_MODEL_IDENTITY_OR_IDLE_UNVERIFIED',{
    ownedServiceStopConfirmed:stopped?.ownerStopConfirmed===true,
    monitorStopConfirmed:stopped?.monitorStopConfirmed===true,
    sharedServiceTouched:false});
  }
  // GET readiness can outlast the three-second clearance. Obtain a new
  // independently measured clearance; never extend the old one.
  if(studio){
   const fresh=await attest('PRE_POST',{waitForNewSequence:true});
   if(bounded)assertFreshBounded(fresh,pre);
   else if(!clearance(fresh)||fresh.monitorSequence<=pre.monitorSequence)throw Error('RESOURCE_OR_HEARTBEAT_HOLD');
   pre=fresh;
  }
 }catch(error){
  const stopped=await service.stop('OWNED_MODEL_PREFLIGHT_FAILED');
  const message=String(error?.message??'');
  const detail=/^(?:PREFLIGHT_(?:OWNED_TAGS|OWNED_PS|SHARED_PS)_(?:TIMEOUT|CONNECTION_RESET|CONNECTION_REFUSED|COMMUNICATION_ERROR|INVALID_JSON|HTTP_(?:[1-5][0-9]{2}|UNKNOWN))|RESOURCE_OR_HEARTBEAT_HOLD|PROJECT_LEASE_LOST|PRE_POST_MONITOR_SEQUENCE_TIMEOUT|OWNED_PROCESS_NOT_ALIVE|RESOURCE_FLOOR_BELOW_REQUIRED|INDEPENDENT_MONITOR_SAMPLE_INVALID|OWNED_SENSOR_OR_PROCESS_IDENTITY_UNVERIFIED|MONITOR_SEQUENCE_NOT_ADVANCED|MONITOR_SAMPLE_READ_BUSY|MONITOR_HEARTBEAT_OUT_OF_RANGE|ESTIMATED_BUDGET_INSUFFICIENT|HISTORICAL_RESOURCE_OBSERVATION_INVALID|INPUT_TOKEN_BOUND_UNKNOWN_OR_TOO_LARGE|HISTORICAL_RUNTIME_SCOPE_UNKNOWN|REQUEST_SCOPE_MISMATCH|REQUEST_BINDING_INVALID|BOUNDED_BUDGET_UNVERIFIED)$/.test(message)?message:'PREFLIGHT_UNCLASSIFIED';
  return hold(bounded?detail:'OWNED_MODEL_PREFLIGHT_UNAVAILABLE',{
   ownedServiceStopConfirmed:stopped?.ownerStopConfirmed===true,
   monitorStopConfirmed:stopped?.monitorStopConfirmed===true,
   ...(bounded?{ownedProviderDiagnostics:safeProviderDiagnostics(stopped?.providerDiagnostics),ownedProviderStopReason:safeStopReason(stopped?.providerStopReason)}:{})});
 }
 let posts=0,monitorFault=false,previous=pre,loadedSeen=false,faultStop=null,attempted=false,boundedUsage=null,boundedResponseUsageEvidence=null,transportCode=null,transportPhase=null,transportFailureAtEpochMs=null,monitorStopReason=null,monitorFailureDetail=null;
 let providerBodyComplete=false;
 const monitoredFetch=async(url,init={})=>{
  if(url!=='http://127.0.0.1:11435/v1/chat/completions'||
     init.method!=='POST'||posts!==0||(bounded&&attempted)){
   monitorFault=true;await service.stop('REQUEST_BOUNDARY_VIOLATION');
   throw Error('OWNED_ARCHPLAN_ONE_POST_BOUNDARY');
  }
  if(bounded)attempted=true;
  const requestSha256=createHash('sha256').update(String(init.body??'')).digest('hex');
   let outgoing;
   try{outgoing=JSON.parse(String(init.body??''));}catch{outgoing=null;}
   const verifier=bounded?boundedStudio.verifyApproval:exactRequestApprovalVerifier;
   const budget=bounded?boundedPolicy.evaluate(pre.observedResourcesMiB):null;
   const inputTokens=generic&&bounded?boundedPolicy.inputUpperBound:undefined;
   if(generic&&bounded&&(!Number.isSafeInteger(inputTokens)||inputTokens<=0||inputTokens>CONTEXT_LENGTH-MAX_OUTPUT_TOKENS))
    throw Error('GENERIC_INPUT_TOKEN_BOUND_INVALID');
   const validRequest=typeof verifier==='function'&&requestSha256===expectedRequest&&
      outgoing?.model===MODEL&&outgoing?.max_tokens===MAX_OUTPUT_TOKENS;
   let approved=false;
   if(validRequest)try{
    approved=await verifier({requestSha256,model:MODEL,
       headSha:service.headSha,endpoint:url,maxPosts:1,automaticRetries:0,
       purpose:generic?'GENERIC_B143_REVIEW':bounded?'ARCHITECTURE_PLAN_BOUNDED_TRIAL':'ARCHITECTURE_PLAN',...(studio?{briefSha256:studioRequest.briefSha256,outDir:args.outDir,
        mode:generic?studioRequest.mode:'new',wireBody:studioWireBody,modelDigest:MODEL_DIGEST,responseFormat,...(generic?{effectiveBoundsLimit:studioRequest.effectiveBoundsLimit}:{}),
         ollamaExecutableSha256:service.ollamaExecutableSha256}:{}),contextLength:CONTEXT_LENGTH,
       maxOutputTokens:MAX_OUTPUT_TOKENS,
       ...(bounded?{resourceEvidenceSha256:boundedPolicy.evidenceSha256,
        resourceBudgetMiB:budget.requiredMiB,
        responseFormatScope:budget.responseFormatScope,
        resourceReserveMiB:budget.reserveMiB,
        ...(generic?{inputTokens}:{}),
        inferenceMemoryPeakCalibrated:false}:{calibrationProofSha256:pre.calibrationProofSha256})})===true;
   }catch(error){
    if(!generic)throw error;
    throw Error('GENERIC_APPROVAL_VERIFIER_ERROR');
   }
   if(!approved){
    await service.stop('EXACT_REQUEST_APPROVAL_REQUIRED');
    throw Error(generic?(validRequest?'GENERIC_APPROVAL_DENIED':'GENERIC_APPROVAL_REQUEST_MISMATCH'):'EXACT_ARCHPLAN_REQUEST_APPROVAL_REQUIRED');
   }
  if(studio){
   if(await projectLease.assertHeld()!==true)throw Error('PROJECT_LEASE_LOST');
   if(init.signal?.aborted)throw Error('MODEL_REQUEST_ABORTED');
   if(bounded){
    // Approval may take time; recheck both services before the final fresh sample.
    const [ownedIdle,sharedIdle]=await Promise.all([
     jsonObject(fetcher,'http://127.0.0.1:11435/api/ps'),
     jsonObject(fetcher,'http://127.0.0.1:11434/api/ps')]);
    if(!Array.isArray(ownedIdle?.models)||ownedIdle.models.length!==0||!Array.isArray(sharedIdle?.models)||sharedIdle.models.length!==0)throw Error('BOUNDED_COMPETING_MODEL_HOLD');
    const fresh=await attest('PRE_POST',{waitForNewSequence:true});
    assertFreshBounded(fresh,previous);
    if(monitorFault||await projectLease.assertHeld()!==true||init.signal?.aborted)throw Error('BOUNDED_FINAL_PRE_POST_HOLD');
    // An asynchronous PRIVATE lease check can take longer than the sample
    // lifetime. Re-acquire a fresh sample rather than accepting stale data.
    if(!clearance(fresh)){
     const renewed=await attest('PRE_POST',{waitForNewSequence:true});
     assertFreshBounded(renewed,fresh);
     previous=renewed;
    }else previous=fresh;
    if(init.signal?.aborted)throw Error('MODEL_REQUEST_ABORTED');
   }else if(!clearance(previous))throw Error('PRE_POST_CLEARANCE_EXPIRED');
  }
  posts++;
  const stopController=new AbortController();
  const signal=init.signal?AbortSignal.any([init.signal,stopController.signal]):stopController.signal;
  let pending=null,closed=false;
  const fault=reason=>{
   if(closed||monitorFault)return;
   monitorFault=true;monitorStopReason=reason;stopController.abort();
   faultStop=Promise.resolve(service.stop(reason)).catch(()=>null);
  };
  const abortFromCaller=()=>fault('MODEL_REQUEST_ABORTED');
  if(init.signal){
   if(init.signal.aborted)abortFromCaller();
   else init.signal.addEventListener('abort',abortFromCaller,{once:true});
  }
  // The independent owner continues enforcing its sensor checks while a
  // read-only provider status call is pending. Never reuse a stale sample.
  const duringSample=async(after)=>{
   const s=await attest('DURING_INFERENCE',{waitForNewSequence:true});
   if(!clearance(s,'DURING_INFERENCE'))throw Error(boundedSampleReason(s,'DURING_INFERENCE')??'RESOURCE_OR_HEARTBEAT_HOLD');
   if(s.monitorSequence<=after.monitorSequence||
      s.monitorHeartbeatEpochMs<=after.monitorHeartbeatEpochMs)
    throw Error('RESOURCE_OR_HEARTBEAT_HOLD');
   return s;
  };
  const boundedPulse=async()=>{
   let sample=await duringSample(previous);
   for(let attempt=0;attempt<2;attempt++){
    const [active,shared]=await Promise.allSettled([
     preflightJsonObject(fetcher,'http://127.0.0.1:11435/api/ps','OWNED_PS',2000),
     preflightJsonObject(fetcher,'http://127.0.0.1:11434/api/ps','SHARED_PS',2000)]);
    // Never retry away a definite busy or wrong-placement observation.
    if(shared.status==='fulfilled'&&(!Array.isArray(shared.value?.models)||shared.value.models.length!==0))
     throw Error('SHARED_SERVICE_BECAME_BUSY');
    if(active.status==='fulfilled'){
     if(exactLoadedModel(active.value)){
      if(!boundedPolicy.placementMatches(active.value.models[0]))throw Error('BOUNDED_MODEL_PLACEMENT_MISMATCH');
      loadedSeen=true;
     }else if(!Array.isArray(active.value?.models)||active.value.models.length!==0)
      throw Error('LOADED_MODEL_IDENTITY_MISMATCH');
    }
    const errors=[active,shared].filter(x=>x.status==='rejected');
    if(!errors.length){
     if(!clearance(sample,'DURING_INFERENCE'))sample=await duringSample(sample);
     if(await projectLease.assertHeld()!==true)throw Error('PROJECT_LEASE_LOST');
     previous=sample;
     return;
    }
    const transient=e=>/^PREFLIGHT_(?:OWNED_PS|SHARED_PS)_(?:TIMEOUT|CONNECTION_RESET|CONNECTION_REFUSED)$/.test(e.reason?.message??'');
    if(attempt||!errors.every(transient))throw (errors.find(e=>!transient(e))??errors[0]).reason;
    sample=await duringSample(sample);
   }
  };
  const pulse=setInterval(()=>{
   if(pending||closed)return;
   if(bounded){
    pending=Promise.resolve().then(boundedPulse).catch(error=>{
     const msg=String(error?.message??'');
     monitorFailureDetail=/^(?:PREFLIGHT_(?:OWNED_PS|SHARED_PS)_(?:TIMEOUT|CONNECTION_RESET|CONNECTION_REFUSED|COMMUNICATION_ERROR|INVALID_JSON|HTTP_(?:[1-5][0-9]{2}|UNKNOWN))|PROJECT_LEASE_LOST|PRE_POST_MONITOR_SEQUENCE_TIMEOUT|RESOURCE_OR_HEARTBEAT_HOLD|OWNED_PROCESS_NOT_ALIVE|RESOURCE_FLOOR_BELOW_REQUIRED|INDEPENDENT_MONITOR_SAMPLE_INVALID|OWNED_SENSOR_OR_PROCESS_IDENTITY_UNVERIFIED|MONITOR_SEQUENCE_NOT_ADVANCED|MONITOR_SAMPLE_READ_BUSY|MONITOR_HEARTBEAT_OUT_OF_RANGE|SHARED_SERVICE_BECAME_BUSY|BOUNDED_MODEL_PLACEMENT_MISMATCH|LOADED_MODEL_IDENTITY_MISMATCH)$/.test(msg)?msg:'MONITOR_UNCLASSIFIED';
     fault('RESOURCE_MONITOR_FAILED');
    }).finally(()=>{pending=null;});
    return;
   }
   pending=Promise.resolve().then(()=>attest('DURING_INFERENCE')).then(async sample=>{
    if(bounded&&!clearance(sample,'DURING_INFERENCE'))throw Error('BOUNDED_RESOURCE_HOLD');
    if(studio){
     const [active,shared]=await Promise.all([
      jsonObject(fetcher,'http://127.0.0.1:11435/api/ps','GET',AbortSignal.timeout(bounded?1000:5000)),
      jsonObject(fetcher,'http://127.0.0.1:11434/api/ps','GET',AbortSignal.timeout(bounded?1000:5000))]);
     if(!Array.isArray(shared?.models)||shared.models.length!==0)throw Error('SHARED_SERVICE_BECAME_BUSY');
     if(exactLoadedModel(active)){
       if(bounded&&!boundedPolicy.placementMatches(active.models[0]))throw Error('BOUNDED_MODEL_PLACEMENT_MISMATCH');
       loadedSeen=true;
      }
     else if(!Array.isArray(active?.models)||active.models.length!==0)throw Error('LOADED_MODEL_IDENTITY_MISMATCH');
    }
    if(!clearance(sample,'DURING_INFERENCE')||
       sample.monitorHeartbeatEpochMs<=previous.monitorHeartbeatEpochMs||
       sample.monitorSequence<=previous.monitorSequence)
     fault('RESOURCE_OR_HEARTBEAT_HOLD');
    else previous=sample;
   }).catch(()=>fault('RESOURCE_MONITOR_FAILED')).finally(()=>{pending=null;});
  },1000);
  try{
   let response;try{response=await fetcher(url,{...init,signal});}catch(error){transportCode=transportFailureCode(error);transportPhase='HEADERS';transportFailureAtEpochMs=Date.now();throw error;}
   if(!studio)return response;
   // Fetch resolves at headers. Keep the EXISTING monitor alive until the
   // entire response body has arrived, not just until headers are returned.
   let raw;try{raw=await (bounded?readBoundedResponse(response,{strictUtf8:generic}):response.text());}catch(error){
    if(error===BOUNDED_RESPONSE_TOO_LARGE)throw Error('BOUNDED_RESPONSE_CAPTURE_TOO_LARGE');
    if(error===BOUNDED_RESPONSE_INVALID_UTF8){
     transportCode='INVALID_UTF8';transportPhase='BODY';transportFailureAtEpochMs=Date.now();
     throw Error('BOUNDED_RESPONSE_INVALID_UTF8');
    }
    transportCode=transportFailureCode(error);transportPhase='BODY';transportFailureAtEpochMs=Date.now();throw error;
   }
   // Full body arrival is independent of whether SOURCE validation succeeds.
   providerBodyComplete=true;
   // Persist the received envelope before any post-response policy can reject it.
   // It is private diagnostic evidence, not an accepted SOURCE or calibration.
   if(bounded){
    const dest=path.resolve(args.outDir);
    if(fs.lstatSync(dest).isSymbolicLink()||!fs.statSync(dest).isDirectory())throw Error('BOUNDED_RESPONSE_CAPTURE_DIR_INVALID');
    fs.writeFileSync(path.join(dest,'BOUNDED_PROVIDER_RESPONSE_ORIGINAL.json'),raw,{encoding:'utf8',flag:'wx',mode:0o600});
   }
   clearInterval(pulse);
   // A sample already in flight must settle before accepting the body.
   // Otherwise a late lease/resource failure can be ignored at completion.
   if(pending)await pending;
   if(await projectLease.assertHeld()!==true)fault('PROJECT_LEASE_LOST');
   if(monitorFault||signal.aborted)throw Error('OWNED_MODEL_RESPONSE_INTERRUPTED');
   let genericEnvelope;
   if(generic&&response.ok){
    try{genericEnvelope=parseUnambiguousJson(raw);}
    catch{throw Error('GENERIC_PROVIDER_RESPONSE_JSON_INVALID');}
   }
   if(bounded&&response.ok){
    let value=genericEnvelope;
    if(!generic)try{value=JSON.parse(raw);}catch{}
    boundedUsage=value===undefined?{status:'HOLD',reason:'INVALID_PROVIDER_JSON',allow:false,usageVerified:false}:boundedPolicy.assessResponseUsage(value);
    boundedResponseUsageEvidence={schema:'r125-bounded-response-usage-v1',requestSha256:expectedRequest,
     responseSha256:shaText(raw),...boundedUsage};
    fs.writeFileSync(path.join(args.outDir,'BOUNDED_RESPONSE_USAGE.json'),
     JSON.stringify(boundedResponseUsageEvidence,null,2),{encoding:'utf8',flag:'wx',mode:0o600});
    if(!boundedUsage.allow)throw Error('BOUNDED_ACTUAL_TOKEN_USAGE_UNVERIFIED');
   }
   return {ok:response.ok,status:response.status,json:async()=>genericEnvelope??JSON.parse(raw)};
  }finally{
   clearInterval(pulse);
   if(studio&&pending)await pending;
   closed=true;
   if(studio)init.signal?.removeEventListener('abort',abortFromCaller);
  }

 };
 let result;
 try{
  const run=generic?await runOwnedGenericReview(args,{fetcher:monitoredFetch,timeoutMs}):
   await runner({...args,model:MODEL,endpoint:'http://127.0.0.1:11435/v1/chat/completions',
   repairOnce:false,...(studio?{ownedSchema:true}:{})},{fetcher:monitoredFetch,timeoutMs});
  // The existing runner returns {report, outputDirectory}, not report itself.
  result=run?.report??run;
  if(studio&&(!run?.report||path.resolve(run.outputDirectory??'')!==path.resolve(args.outDir)))
   result=hold('OWNED_RUNNER_OUTPUT_DIRECTORY_MISMATCH');
 }catch(error){
  const detail=String(error?.message??error);
  const genericApprovalReason=generic&&posts===0&&['GENERIC_INPUT_TOKEN_BOUND_INVALID','GENERIC_APPROVAL_VERIFIER_ERROR','GENERIC_APPROVAL_DENIED','GENERIC_APPROVAL_REQUEST_MISMATCH'].includes(detail)?detail:null;
  result=hold(genericApprovalReason??'ARCHITECTURE_PLAN_RUN_FAILED',{reasonDetail:genericApprovalReason??detail.slice(0,160)});
 }
 if(faultStop)await faultStop;
 let unloadConfirmed=false;
 if(posts===1&&!monitorFault&&(!studio||providerBodyComplete)){
  // After a failed or interrupted Studio response, an empty model list by
  // itself is not evidence that the request has settled and its slot is safe.
  try{
   const response=await fetcher('http://127.0.0.1:11435/api/ps',
    {method:'GET',redirect:'error',signal:AbortSignal.timeout(5000)});
   const body=response.ok?await response.json():null;
   unloadConfirmed=Array.isArray(body?.models)&&
    (bounded?body.models.length===0:!body.models.some(entry=>entry?.name===MODEL));
  }catch{}
 }
 let stop;
 try{stop=await service.stop(unloadConfirmed?'POST_COMPLETE_UNLOADED':'UNLOAD_UNCONFIRMED');}
 catch{stop=null;}
 const failureDetails=bounded?{ownedProviderDiagnostics:safeProviderDiagnostics(stop?.providerDiagnostics),ownedProviderStopReason:safeStopReason(stop?.providerStopReason),transportFailureCode:transportCode,transportFailurePhase:transportPhase,transportFailureAtEpochMs,monitorStopReason,monitorFailureDetail,monitorFaultClass:safeMonitorFault(stop?.monitorFaultClass),monitorExitCode:Number.isSafeInteger(stop?.monitorExitCode)?stop.monitorExitCode:null,loadedModelObserved:loadedSeen}:{};
 if(studio&&posts===0)
  return hold(result?.reason??'NO_MODEL_POST',{
   modelPostCount:0,unloadConfirmed:false,ownedServiceStopConfirmed:stop?.ownerStopConfirmed===true,
   monitorStopConfirmed:stop?.monitorStopConfirmed===true,sourceStatus:result?.status??null});
 if(posts>1||monitorFault||!unloadConfirmed||
    stop?.ownerStopConfirmed!==true||stop?.monitorStopConfirmed!==true){
  return hold(monitorFault?'MONITOR_INTERRUPTED':!unloadConfirmed?
   'MODEL_UNLOAD_UNCONFIRMED':'OWNED_SERVICE_STOP_UNCONFIRMED',{
    modelPostCount:posts,unloadConfirmed,ownedServiceStopConfirmed:stop?.ownerStopConfirmed===true,
    monitorStopConfirmed:stop?.monitorStopConfirmed===true,
    sourceStatus:result?.status??null,...failureDetails,
    ...(bounded&&posts===1?{resourceEvidenceSha256:boundedPolicy.evidenceSha256,
     responseFormatScope:boundedPolicy.evaluate(pre.observedResourcesMiB).responseFormatScope}:{})});
 }
 if(studio){
  if(!loadedSeen)return hold('ACTUAL_LOADED_MODEL_NOT_OBSERVED',{modelPostCount:posts,unloadConfirmed:true,ownedServiceStopConfirmed:true,monitorStopConfirmed:true,sourceStatus:result?.status??null,...failureDetails});
  return {...result,modelPostCount:posts,unloadConfirmed:true,ownedServiceStopConfirmed:true,monitorStopConfirmed:true,loadedModelObserved:true,...failureDetails,...(bounded?{resourceMode:'BOUNDED_REAL_REQUEST_TRIAL',resourceEvidenceSha256:boundedPolicy.evidenceSha256,responseFormatScope:boundedPolicy.evaluate(pre.observedResourcesMiB).responseFormatScope,boundedResponseUsageEvidence,boundedUsageStatus:boundedUsage?.status??null,actualTokenUsageVerified:boundedUsage?.usageVerified===true,resourceSafetyCertified:false,inferenceMemoryPeakCalibrated:false}:{})};
 }
 try{
  const raw=fs.readFileSync(path.join(args.outDir,'MODEL_RESPONSE_ORIGINAL.txt'),'utf8');
  const author=JSON.parse(raw);
  if(author?.entry?.shelterDepth!==3)
   return hold('MODEL_DID_NOT_AUTHOR_SHELTER_DEPTH_3',{
    modelPostCount:posts,unloadConfirmed:true,ownedServiceStopConfirmed:true,
    sourceStatus:result?.status??null});
 }catch{return hold('ORIGINAL_ARCHITECTURE_PLAN_UNAVAILABLE',{
  modelPostCount:posts,unloadConfirmed:true,ownedServiceStopConfirmed:true});}
 return {...result,modelPostCount:posts,unloadConfirmed:true,
  ownedServiceStopConfirmed:true};
}

export function parseOwnedArgs(argv,{generic=false}={}){
 const values={};
 if(argv.length!==6&&!(generic&&[8,10,12].includes(argv.length)))
  throw Error('USAGE --model qwen3:14b --prompt TEXT --out PRIVATE_NEW_DIR [--bounds X,Y,Z] [--previous-source FILE [--edit-box X,Y,Z:X,Y,Z]] (generic only)');
 const allowed=['--model','--prompt','--out',...(generic?['--bounds','--previous-source','--edit-box']:[])];
 for(let i=0;i<argv.length;i+=2){
  if(!allowed.includes(argv[i])||Object.hasOwn(values,argv[i])||!argv[i+1])
   throw Error('OWNED_ARCHPLAN_ARGUMENTS_INVALID');
  values[argv[i]]=argv[i+1];
 }
 if(values['--model']!==MODEL)throw Error('OWNED_ARCHPLAN_MODEL_NOT_APPROVED');
 if(!values['--prompt']||!values['--out'])throw Error('OWNED_ARCHPLAN_ARGUMENTS_INVALID');
 let boundsLimit;
 if(Object.hasOwn(values,'--bounds')){
  const raw=values['--bounds'];
  if(!/^[1-9][0-9]*,[1-9][0-9]*,[1-9][0-9]*$/.test(raw))
   throw Error('GENERIC_BOUNDS_XYZ_INVALID');
  const [width,height,depth]=raw.split(',').map(Number);
  if(![width,height,depth].every(n=>Number.isSafeInteger(n)&&n>=8))
   throw Error('GENERIC_BOUNDS_XYZ_INVALID');
  boundsLimit={width,height,depth};
 }
 let previousDesign;
 if(Object.hasOwn(values,'--previous-source')){
  const filename=path.resolve(values['--previous-source']);
  const stat=fs.lstatSync(filename);
  if(stat.isSymbolicLink()||!stat.isFile()||stat.size>1024*1024)throw Error('GENERIC_PREVIOUS_SOURCE_INVALID');
  const fd=fs.openSync(filename,'r');
  try{
   const buffer=Buffer.alloc(1024*1024+1);
   const length=fs.readSync(fd,buffer,0,buffer.length,0);
   if(length===buffer.length)throw Error('GENERIC_PREVIOUS_SOURCE_TOO_LARGE');
   try{previousDesign=parseUnambiguousJson(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer.subarray(0,length)));}
   catch{throw Error('GENERIC_PREVIOUS_SOURCE_INVALID');}
   compileDesign(previousDesign);
  }finally{fs.closeSync(fd);}
 }
 let editBox;
 if(Object.hasOwn(values,'--edit-box')){
  const pair=values['--edit-box'].split(':').map(s=>s.split(','));
  if(!previousDesign||pair.length!==2||pair.some(x=>x.length!==3||!x.every(v=>/^(?:0|[1-9][0-9]{0,2})$/.test(v))))
   throw Error('GENERIC_EDIT_BOX_INVALID');
  editBox={min:pair[0].map(Number),max:pair[1].map(Number)};
 }
 return {model:values['--model'],prompt:values['--prompt'],outDir:values['--out'],
  ...(boundsLimit?{boundsLimit}:{}),...(previousDesign?{previousDesign}:{}),...(editBox?{editBox}:{})};
}

const GENERIC_SHARED_LOCKS=['.strata-desktop-active.lock','.strata-pilot-active.lock','.strata-tps-ollama-active.lock'];
/**
 * A read-only blocker check for the Windows approval path. It does not replace
 * the authoritative cross-project lease or inspect marker content/ownership.
 */
export function inspectGenericApprovalReadiness(localAppData=process.env.LOCALAPPDATA){
 const clear={status:'CLEAR_SNAPSHOT',modelPostCount:0};
 const holdReadiness=reason=>({status:'HOLD',reason,modelPostCount:0,automaticRetries:0});
 const unverified=()=>holdReadiness('GENERIC_APPROVAL_SHARED_LOCK_STATE_UNVERIFIED');
 if(typeof localAppData!=='string'||!path.isAbsolute(localAppData))return unverified();
 const root=path.resolve(localAppData,'StrataP','runs');
 try{
  const dir=fs.lstatSync(root);
  if(!dir.isDirectory()||dir.isSymbolicLink()||path.relative(root,fs.realpathSync(root))!=='')return unverified();
  for(const filename of GENERIC_SHARED_LOCKS){
   try{
    fs.lstatSync(path.join(root,filename));
    return holdReadiness('GENERIC_APPROVAL_SHARED_LOCK_PRESENT');
   }catch(error){
    if(error?.code!=='ENOENT')return unverified();
   }
  }
  const after=fs.lstatSync(root);
  if(!after.isDirectory()||after.isSymbolicLink()||after.dev!==dir.dev||after.ino!==dir.ino
      ||path.relative(root,fs.realpathSync(root))!=='')return unverified();
 }catch{return unverified();}
 return clear;
}

function captureGenericLeaseRecord(request,privateModule){
 const root=path.resolve(process.env.LOCALAPPDATA??'','StrataP','runs');
 if(!path.isAbsolute(root)||fs.realpathSync(root)!==root)throw Error('GENERIC_RECOVERY_LOCK_ROOT_INVALID');
 let records=[],expectedRaw=null,owner=null,runId=null;
 for(const name of GENERIC_SHARED_LOCKS){
  const file=path.join(root,name),st=fs.lstatSync(file),real=fs.realpathSync(file);
  if(st.isSymbolicLink()||!st.isFile()||real!==file)throw Error('GENERIC_RECOVERY_LOCK_MARKER_INVALID');
  const raw=fs.readFileSync(file),body=JSON.parse(raw.toString('utf8'));
  if(Object.keys(body).sort().join(',')!=='kind,owner,run_id'||body.kind!=='strata-native'||
     !Array.isArray(body.owner)||body.owner.length!==2||!Number.isSafeInteger(body.owner[0])||
     typeof body.owner[1]!=='string'||!/^\d{8}T\d{6}Z-[a-f0-9]{8}$/.test(body.run_id))
   throw Error('GENERIC_RECOVERY_LOCK_IDENTITY_INVALID');
  if(owner===null){owner=body.owner;runId=body.run_id;expectedRaw=raw;}
  if(body.owner[0]!==owner[0]||body.owner[1]!==owner[1]||body.run_id!==runId||!raw.equals(expectedRaw))
   throw Error('GENERIC_RECOVERY_LOCK_SET_MISMATCH');
  const stamp=Date.parse(`${runId.slice(0,4)}-${runId.slice(4,6)}-${runId.slice(6,8)}T${runId.slice(9,11)}:${runId.slice(11,13)}:${runId.slice(13,15)}Z`);
  if(!Number.isFinite(stamp)||Math.abs(st.birthtimeMs-stamp)>1500||Math.abs(st.mtimeMs-st.birthtimeMs)>20)
   throw Error('GENERIC_RECOVERY_LOCK_CREATION_MISMATCH');
  const big=fs.statSync(file,{bigint:true});
  records.push({name,device:big.dev.toString(),fileId:big.ino.toString(),rawBase64:raw.toString('base64'),
   sha256:shaText(raw),createdAtEpochMs:Math.round(st.birthtimeMs)});
 }
 const recordPath=path.join(path.dirname(fs.realpathSync(privateModule)),`GENERIC_B143_RECOVERY_${request.requestSha256}.json`);
 const ownerPath=path.join(path.dirname(fs.realpathSync(privateModule)),`GENERIC_B143_OWNER_${request.requestSha256}.json`);
 if(fs.existsSync(recordPath)||fs.existsSync(ownerPath))throw Error('GENERIC_RECOVERY_RECORD_ALREADY_EXISTS');
 const record={schema:'mab-v46-generic-abnormal-recovery-v1',state:'LEASE_ACTIVE',headSha:request.headSha,
  requestSha256:request.requestSha256,briefSha256:request.briefSha256,model:request.model,
  endpoint:request.endpoint,outDir:request.outDir,runId,ownerPid:owner[0],ownerBirthFiletime:owner[1],markers:records};
 fs.writeFileSync(recordPath,JSON.stringify(record,null,2),{encoding:'utf8',flag:'wx',mode:0o600});
 return {recordPath,ownerPath,runId,ownerPid:owner[0],ownerBirthFiletime:owner[1]};
}
function captureGenericOwnedProcessIdentity({pythonExe,sharedLockRepo,request,controller,recoveryRecordPath,ownerPath}){
 const pids=[controller.servicePid,controller.supervisorPid,controller.monitorPid];
 if(pids.some(pid=>!Number.isSafeInteger(pid)||pid<=0)||controller.port!==PORT||
    controller.killOnCloseJob!==true||controller.monitorId?.length!==32)
  throw Error('GENERIC_RECOVERY_OWNED_PROCESS_IDENTITY_INVALID');
 const code=['import json,sys','sys.path.insert(0,sys.argv[1])',
  'from research import p_owned_queue_native_owner as n','out=[]',
  'for raw in sys.argv[2:]:',' pid=int(raw)',' state,birth=n._windows_process_identity_state(pid)',
  ' if state!="RUNNING" or not birth: raise RuntimeError("GENERIC_RECOVERY_PROCESS_NOT_LIVE")',
  ' out.append({"pid":pid,"birthFiletime":str(birth)})','print(json.dumps(out))'].join('\n');
 const child=spawnSync(pythonExe,['-I','-c',code,sharedLockRepo,...pids.map(String)],{
  env:{...process.env},encoding:'utf8',timeout:8000,windowsHide:true,maxBuffer:65536});
 if(child.error||child.status!==0)throw Error('GENERIC_RECOVERY_PROCESS_IDENTITY_UNAVAILABLE');
 const identities=JSON.parse(String(child.stdout??'').trim());
 if(!Array.isArray(identities)||identities.length!==3||identities.some((item,i)=>item.pid!==pids[i]))
  throw Error('GENERIC_RECOVERY_PROCESS_IDENTITY_INVALID');
 const ownerState={schema:'mab-v46-generic-owned-process-state-v1',headSha:request.headSha,
  requestSha256:request.requestSha256,runId:JSON.parse(fs.readFileSync(recoveryRecordPath,'utf8')).runId,
  service:{...identities[0],port:controller.port,killOnCloseJob:controller.killOnCloseJob},
  supervisor:identities[1],monitor:{...identities[2],monitorId:controller.monitorId}};
 fs.writeFileSync(ownerPath,JSON.stringify(ownerState,null,2),{encoding:'utf8',flag:'wx',mode:0o600});
 return ownerState;
}

// Check only the established PRIVATE contract. This is not authorization:
 // no verifier, evidence provider, model service or lock is invoked here.
export function assertGenericPrivateBinding(bindings){
 if(typeof bindings?.loadStudioBoundedEvidence!=='function')
  throw Error('GENERIC_BOUNDED_PRIVATE_BINDING_REQUIRED');
 if(typeof bindings?.verifyBoundedStudioRequestApproval!=='function')
  throw Error('GENERIC_PRIVATE_APPROVAL_BINDING_REQUIRED');
 if(typeof bindings?.acquireProjectModelLock!=='function')
  throw Error('EXISTING_PROJECT_MODEL_LOCK_BINDING_REQUIRED');
}

async function runOwnedCli(argv){
 const generic=argv[0]==='--generic-review';
 const bounded=argv[0]==='--studio-new-bounded'||generic;
 const studio=argv[0]==='--studio-new'||bounded||generic;
 const requestSha256=studio?argv[1]:null;
 if(studio&&!SHA256_RE.test(requestSha256??''))throw Error('STUDIO_EXACT_REQUEST_SHA_REQUIRED');
 const args=parseOwnedArgs(studio?argv.slice(2):argv,{generic});
 const privateModule=process.env.MAB_V7_PRIVATE_HOST_MODULE;
 const expectedHead=process.env.MAB_HEAD;
 const pythonExe=process.env.MAB_PYTHON_EXE;
 const ollamaExe=process.env.MAB_OLLAMA_EXE;
 if(!path.isAbsolute(privateModule??'')||!HEAD_RE.test(expectedHead??'')||
    !path.isAbsolute(pythonExe??'')||!path.isAbsolute(ollamaExe??''))
  throw Error('PRIVATE_CALIBRATION_AND_DIRECT_EXECUTABLES_REQUIRED');
 const opts={encoding:'utf8',timeout:10000,windowsHide:true};
 const observed=execFileSync('git.exe',['-C',ROOT,'rev-parse','HEAD'],opts).trim();
 const branch=execFileSync('git.exe',['-C',ROOT,'branch','--show-current'],opts).trim();
 const dirty=execFileSync('git.exe',['-C',ROOT,'status','--porcelain=v1',
  '--untracked-files=normal'],opts);
 if(observed!==expectedHead||(!generic&&branch!==BRANCH)||!branch||dirty!=='')
  throw Error('PINNED_CLEAN_RESEARCH_HEAD_REQUIRED');
 if(!generic){
  const ci=await checkExactHeadCi(expectedHead);
  if(ci?.safeToRunModel!==true)throw Error('EXACT_HEAD_REQUIRED_CI_NOT_SUCCESS');
 }
 const actual=fs.realpathSync(privateModule);
 if(actual===ROOT||actual.startsWith(ROOT+path.sep)||!fs.statSync(actual).isFile())
  throw Error('PRIVATE_MODULE_MUST_BE_EXTERNAL');
 const bindings=await import(pathToFileURL(actual).href);
 if(generic)assertGenericPrivateBinding(bindings);
 if(bounded&&!generic&&(typeof bindings.loadStudioBoundedEvidence!=='function'||typeof bindings.verifyBoundedStudioRequestApproval!=='function'))
  throw Error('BOUNDED_PRIVATE_BINDING_REQUIRED');
 if(!bounded&&(typeof bindings.calibratedResourceProbe!=='function'||
    typeof bindings.verifyExactRequestApproval!=='function'))
  throw Error('PRIVATE_CALIBRATION_AND_REQUEST_APPROVAL_REQUIRED');
 if(studio){
  const request=generic?await prepareOwnedGenericReviewRequest({...args,headSha:expectedHead}):
   await prepareR125StudioNewRequest({...args,headSha:expectedHead});
  if(request.requestSha256!==requestSha256)throw Error('STUDIO_REQUEST_SHA_MISMATCH');
  args.outDir=path.resolve(args.outDir);ensurePrivateNewDirectory(args.outDir);
  // Thin binding to the ALREADY EXISTING cross-project operator lock.
  // No new lease store/monitor; no GET-only substitute. Absent binding HOLD.
  if(typeof bindings.acquireProjectModelLock!=='function')
   throw Error('EXISTING_PROJECT_MODEL_LOCK_BINDING_REQUIRED');
  let lease=null,controller=null,result=hold('STUDIO_NOT_STARTED'),released=false,recovery=null;
  const releaseLocal=acquireLocalTrialLock();
  try{
   lease=await bindings.acquireProjectModelLock(request);
   if(typeof lease?.assertHeld!=='function'||typeof lease?.release!=='function'||await lease.assertHeld()!==true)
    throw Error('PROJECT_MODEL_LOCK_NOT_ACQUIRED');
   if(generic)recovery=captureGenericLeaseRecord(request,actual);
   const providerDiagnosticPath=generic?path.join(path.dirname(actual),
    `PROVIDER_DIAGNOSTIC_${request.requestSha256}.json`):null;
   controller=await createWindowsOwnedOllamaController({pythonExe,ollamaExe,expectedHead,
    ...(generic?{expectedBranch:branch,providerDiagnosticPath}:{}),repoRoot:ROOT});
   if(generic)captureGenericOwnedProcessIdentity({pythonExe,
    sharedLockRepo:path.resolve(process.env.MAB_SHAREDLOCK_REPO??path.join(process.env.LOCALAPPDATA,'StrataP','SharedLocks-77214370')),
    request,controller,recoveryRecordPath:recovery.recordPath,ownerPath:recovery.ownerPath});
   result=await runR125ArchitecturePlanOwned(args,{controller,studioRequest:request,projectLease:lease,
    calibratedResourceProbe:bindings.calibratedResourceProbe,exactRequestApprovalVerifier:bindings.verifyExactRequestApproval,
    ...(bounded?{boundedStudio:{loadEvidence:bindings.loadStudioBoundedEvidence,verifyApproval:bindings.verifyBoundedStudioRequestApproval}}:{})});
  }catch(error){
   if(controller)try{await controller.stop('STUDIO_RUN_EXCEPTION');}catch{}
   result=hold(String(error?.message??'STUDIO_RUN_EXCEPTION').slice(0,160),ownedStartupSettlement(error));
  }finally{
   const localReleased=releaseLocal()===true;
   // The existing external operator must verify safe release. It must not
   // release a live shared slot on an unconfirmed stop; it may return false.
   if(lease&&typeof lease.release==='function')try{
    released=await lease.release({modelPostCount:result.modelPostCount,
     unloadConfirmed:result.unloadConfirmed===true,
     ownedServiceStopConfirmed:result.ownedServiceStopConfirmed===true,
     monitorStopConfirmed:result.monitorStopConfirmed===true})===true&&localReleased;
   }catch{}
   if(recovery)try{
    const saved=readJson(recovery.recordPath,100000);
    if(saved.schema==='mab-v46-generic-abnormal-recovery-v1'&&saved.requestSha256===request.requestSha256){
     saved.state=released?'RELEASED':'ABNORMAL_PENDING';
     saved.settlement={modelPostCount:result.modelPostCount??0,
      unloadConfirmed:result.unloadConfirmed===true,
      ownedServiceStopConfirmed:result.ownedServiceStopConfirmed===true,
      monitorStopConfirmed:result.monitorStopConfirmed===true,
      projectLockReleased:released};
     const temp=`${recovery.recordPath}.${process.pid}.tmp`;
     fs.writeFileSync(temp,JSON.stringify(saved,null,2),{encoding:'utf8',flag:'wx',mode:0o600});
     fs.renameSync(temp,recovery.recordPath);
    }
   }catch{/* Recovery evidence remains conservative if settlement writing fails. */}
  }
  result=reviewStudioRunForHandoff(request,result,args.outDir);
  let receipt={...summarizeR125StudioRun(request,result,args.outDir,released),...(bounded?{resourceMode:'BOUNDED_REAL_REQUEST_TRIAL',resourceSafetyCertified:false,inferenceMemoryPeakCalibrated:false,resourceEvidenceSha256:result.resourceEvidenceSha256??null,responseFormatScope:result.responseFormatScope??null,boundedUsageStatus:result.boundedUsageStatus??null,actualTokenUsageVerified:result.actualTokenUsageVerified===true}:{})};
  receipt=emitStudioRunHandoff(args.outDir,receipt,bounded&&result.modelPostCount===1);
  if(receipt.status!=='SOURCE_READY_REVIEW_ONLY')process.exitCode=2;
  return;
 }
 const controller=await createWindowsOwnedOllamaController({
  pythonExe,ollamaExe,expectedHead,repoRoot:ROOT});
 const result=await runR125ArchitecturePlanOwned(args,{controller,
  calibratedResourceProbe:bindings.calibratedResourceProbe,
  exactRequestApprovalVerifier:bindings.verifyExactRequestApproval});
 console.log(JSON.stringify({schema:result.schema,status:result.status,
  reason:result.reason??null,modelPostCount:result.modelPostCount,
  sourceStatus:result.sourceStatus??null,sourceVerified:result.sourceVerified===true,
  worldWrites:result.worldWrites??0,art:'NOT_REVIEWED'}));
 if(result.status==='HOLD')process.exitCode=2;
}

async function runOwnedCalibrationCli(argv){
 if(argv.length!==0)throw Error('USAGE --calibrate');
 const privateModule=process.env.MAB_V7_PRIVATE_HOST_MODULE;
 const expectedHead=process.env.MAB_HEAD;
 const pythonExe=process.env.MAB_PYTHON_EXE;
 const ollamaExe=process.env.MAB_OLLAMA_EXE;
 if(!path.isAbsolute(privateModule??'')||!HEAD_RE.test(expectedHead??'')||
    !path.isAbsolute(pythonExe??'')||!path.isAbsolute(ollamaExe??''))
  throw Error('PRIVATE_CALIBRATION_AND_DIRECT_EXECUTABLES_REQUIRED');
 const opts={encoding:'utf8',timeout:10000,windowsHide:true};
 const observed=execFileSync('git.exe',['-C',ROOT,'rev-parse','HEAD'],opts).trim();
 const branch=execFileSync('git.exe',['-C',ROOT,'branch','--show-current'],opts).trim();
 const dirty=execFileSync('git.exe',['-C',ROOT,'status','--porcelain=v1',
  '--untracked-files=normal'],opts);
 if(observed!==expectedHead||branch!==BRANCH||dirty!=='')
  throw Error('PINNED_CLEAN_RESEARCH_HEAD_REQUIRED');
 const ci=await checkExactHeadCi(expectedHead);
 if(ci?.safeToRunModel!==true)throw Error('EXACT_HEAD_REQUIRED_CI_NOT_SUCCESS');
 const actual=fs.realpathSync(privateModule);
 if(actual===ROOT||actual.startsWith(ROOT+path.sep)||!fs.statSync(actual).isFile())
  throw Error('PRIVATE_MODULE_MUST_BE_EXTERNAL');
 const bindings=await import(pathToFileURL(actual).href);
 if(!bindings.calibrationRequest||
    typeof bindings.verifyCalibrationRequestApproval!=='function'||
    typeof bindings.saveCalibrationEvidence!=='function')
  throw Error('PRIVATE_CALIBRATION_BINDING_INCOMPLETE');
 if(typeof bindings.acquireProjectModelLock!=='function')
  throw Error('EXISTING_PROJECT_MODEL_LOCK_BINDING_REQUIRED');
 const request=validateCalibrationRequest({body:bindings.calibrationRequest,
  expectedSha256:bindings.calibrationRequestSha256});
 if(!request.valid)throw Error(request.reason);
 const lockRequest={schema:'r125-resource-calibration-request-v1',mode:'calibration',
  headSha:expectedHead,model:MODEL,modelDigest:MODEL_DIGEST,requestSha256:request.requestSha256,
  endpoint:OWNED_ENDPOINT,maxOutputTokens:MAX_OUTPUT_TOKENS,modelPostCount:0};
 let lease=null,controller=null,released=false;
 let result=hold('CALIBRATION_NOT_STARTED',{resourceSafetyCertified:false,inferenceMemoryPeakCalibrated:false});
 const releaseLocal=acquireLocalTrialLock();
 try{
  lease=await bindings.acquireProjectModelLock(lockRequest);
  if(typeof lease?.assertHeld!=='function'||typeof lease?.release!=='function'||await lease.assertHeld()!==true)
   throw Error('PROJECT_MODEL_LOCK_NOT_ACQUIRED');
  controller=await createWindowsOwnedOllamaController({pythonExe,ollamaExe,expectedHead,repoRoot:ROOT});
  result=await runR125ResourceCalibrationOwned({
   calibrationRequest:bindings.calibrationRequest,calibrationRequestSha256:request.requestSha256,
   minimumInputTokens:bindings.minimumInputTokens},{controller,projectLease:lease,
   approvalVerifier:bindings.verifyCalibrationRequestApproval});
 }catch(error){
  result={...result,status:'HOLD',reason:String(error?.message??'CALIBRATION_EXCEPTION').slice(0,160),
   resourceSafetyCertified:false,inferenceMemoryPeakCalibrated:false,...ownedStartupSettlement(error)};
  if(controller)try{await controller.stop('CALIBRATION_EXCEPTION');}catch{}
 }finally{
  const localReleased=releaseLocal()===true;
  if(lease&&typeof lease.release==='function')try{
   released=await lease.release({modelPostCount:result.modelPostCount,
    unloadConfirmed:result.unloadedConfirmed===true,
    ownedServiceStopConfirmed:result.ownedServiceStopConfirmed===true,
    monitorStopConfirmed:result.monitorStopConfirmed===true})===true&&localReleased;
  }catch{}
 }
 result.projectLockReleased=released;
 if(!released&&result.status==='CALIBRATION_PASS'){
  result.status='HOLD';result.reason='PROJECT_LOCK_RELEASE_UNCONFIRMED';
  result.resourceSafetyCertified=false;result.inferenceMemoryPeakCalibrated=false;
 }
 // Persist the evidence only after the actual project lease settlement.
 // A lock/launch failure must not overwrite any previously valid evidence.
 if(result.calibrationRequestSha256)try{await bindings.saveCalibrationEvidence(result);}catch{
  result.status='HOLD';result.reason='PRIVATE_EVIDENCE_WRITE_FAILED';
  result.resourceSafetyCertified=false;result.inferenceMemoryPeakCalibrated=false;
 }
 console.log(JSON.stringify({schema:result.schema,status:result.status,
  reason:result.reason,calibrationRequestSha256:result.calibrationRequestSha256??
   bindings.calibrationRequestSha256,modelPostCount:result.modelPostCount,
  automaticRetries:result.automaticRetries,contextLength:result.contextLength,
  maxOutputTokens:result.maxOutputTokens,unloadedConfirmed:result.unloadedConfirmed,
  ownedServiceStopConfirmed:result.ownedServiceStopConfirmed,
  monitorStopConfirmed:result.monitorStopConfirmed,projectLockReleased:released,
  ownedTagsInitialTimeout:result.ownedTagsInitialTimeout===true,
   ownedTagsInitialFailure:result.ownedTagsInitialFailure??null,
  ownedTagsReadOnlyRetrySucceeded:result.ownedTagsReadOnlyRetrySucceeded===true,
  calibrationHttpStatus:result.calibrationHttpStatus??null,
  calibrationHttpElapsedMs:result.calibrationHttpElapsedMs??null,
  calibrationHttpErrorClass:result.calibrationHttpErrorClass??null,
  ownedProviderDiagnostics:result.ownedProviderDiagnostics??null,worldWrites:0}));
 if(result.status!=='CALIBRATION_PASS')process.exitCode=2;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const argv=process.argv.slice(2);
  if(argv[0]==='--calibrate')await runOwnedCalibrationCli(argv.slice(1));
  else if(argv[0]==='--prepare-studio-new'){
   const args=parseOwnedArgs(argv.slice(1));
   console.log(JSON.stringify(await prepareR125StudioNewRequest({...args,headSha:process.env.MAB_HEAD})));
  }else if(argv[0]==='--prepare-generic-review'||argv[0]==='--prepare-generic-review-for-approval'){
   const checkForApproval=argv[0]==='--prepare-generic-review-for-approval';
   function holdBeforeApproval(){
    if(!checkForApproval)return false;
    const state=inspectGenericApprovalReadiness();
    if(state.status!=='HOLD')return false;
    console.log(JSON.stringify(state));
    process.exitCode=2;
    return true;
   }
   if(!holdBeforeApproval()){
   const args=parseOwnedArgs(argv.slice(1),{generic:true});
   const headSha=execFileSync('git.exe',['-C',ROOT,'rev-parse','HEAD'],
    {encoding:'utf8',timeout:10000,windowsHide:true}).trim();
   let wireBody;
   const request=await prepareOwnedGenericReviewRequest({...args,headSha},
    {onWireBody:body=>{wireBody=body;}});
   const privateModule=process.env.MAB_V7_PRIVATE_HOST_MODULE,ollamaExe=process.env.MAB_OLLAMA_EXE;
   if(!path.isAbsolute(privateModule??'')||!path.isAbsolute(ollamaExe??''))
    throw Error('GENERIC_PRIVATE_RUNTIME_BINDING_REQUIRED');
   const actual=fs.realpathSync(privateModule);
   if(actual===ROOT||actual.startsWith(ROOT+path.sep))throw Error('PRIVATE_MODULE_MUST_BE_EXTERNAL');
   process.env.MAB_HEAD=headSha;
   const bindings=await import(pathToFileURL(actual).href);
   assertGenericPrivateBinding(bindings);
   const runtimeSha256=shaText(fs.readFileSync(ollamaExe));
   const evidence=await bindings.loadStudioBoundedEvidence({request,wireBody,
    modelDigest:MODEL_DIGEST,runtimeSha256,contextLength:CONTEXT_LENGTH,
    maxOutputTokens:MAX_OUTPUT_TOKENS,responseFormat:'json_object'});
   if(!holdBeforeApproval())console.log(JSON.stringify({...request,wireBody:undefined,resourceEvidenceSha256:
    shaText(JSON.stringify({history:evidence.history,tokenObservation:evidence.tokenObservation})),
    responseFormatScope:evidence.responseFormatScope,inputTokenUpperBound:evidence.tokenObservation.inputUpperBound,
    resourceSafetyCertified:false,inferenceMemoryPeakCalibrated:false}));
   }
  }else await runOwnedCli(argv);
 }
 catch(error){
  if(['--studio-new','--studio-new-bounded','--prepare-studio-new','--generic-review','--prepare-generic-review','--prepare-generic-review-for-approval'].includes(process.argv[2]))
   console.log(JSON.stringify({schema:'r125-studio-owned-result-v1',mode:process.argv[2].includes('generic')?'generic-review':'new',status:'HOLD',
    reason:String(error?.message??'R125_OWNED_ARCHPLAN_HOLD').slice(0,160),runPath:null,sourceVerified:false,
    modelPostCount:0,automaticRetries:0,worldContacts:0,worldWrites:0}));
  else console.error('R125_OWNED_ARCHPLAN_HOLD');
  process.exitCode=2;
 }
}
