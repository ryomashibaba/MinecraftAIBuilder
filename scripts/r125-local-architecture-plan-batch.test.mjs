import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runR125ArchitecturePlanBatch,parseR125BatchBriefs,parseR125BatchArgs,
 authoredFormFamily,summarizeR125DaylightBaselineHold}
 from './r125-local-architecture-plan-batch.mjs';
import {renderR125BatchComparison} from './r125-batch-compare.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const original=fs.readFileSync(new URL(
 '../evidence/r125-real-l-corner-20261101/MODEL_RESPONSE_ORIGINAL.txt',
 import.meta.url),'utf8');
const provider=raw=>({ok:true,json:async()=>({
 choices:[{message:{content:raw},finish_reason:'stop'}]})});
const requests=[
 {id:'shop',prompt:'店舗として展示と販売の動線を明確にした独創的な小建築を設計してください。'},
 {id:'lab',prompt:'実験と記録作業を区別できる小さな研究施設を設計してください。'},
 {id:'home',prompt:'採光と生活動線を工夫した小規模な住宅を設計してください。'}
];
const input=JSON.stringify(requests);

test('daylight early hold surfaces only upstream SOURCE evidence without PRIVATE design',()=>{
 const diagnostic={
  compilerReason:'R125_PLAN_DAYLIGHT_BASELINE_SOURCE_HOLD_reading-room',
  daylightPlacement:{
   schema:'r125-daylight-placement-failure-v1',
   upstreamOfWindow:true,
   failed:{level:0,zoneId:'reading-room',kind:'wide-bay',
    range:{x:[2,13],z:[2,14]}},
   baselineCirculation:'HOLD_SOURCE_CIRCULATION',
   baselineCirculationFailures:[{code:'PARTITION_OPENING_NOT_SUPPORTED_AND_CLEAR',
    level:0},{code:'STAIR_UPPER_LANDING_MISSING_OR_BLOCKED',elementId:'stairs'}],
   baselineRoutes:'HOLD_SOURCE_ROUTES',
   baselineRouteIssues:['UNREACHABLE_ZONE_reading-room'],
   rawModelResponse:'NEVER_ECHO_THIS'
  }
 };
 const summary=summarizeR125DaylightBaselineHold(diagnostic);
 assert.equal(summary.stage,'BEFORE_ROOM_DAYLIGHT');
 assert.equal(summary.failedZoneId,'reading-room');
 assert.equal(summary.level,0);
 assert.equal(summary.baselineRoutes,'HOLD_SOURCE_ROUTES');
 assert.deepEqual(summary.routeIssues,['UNREACHABLE_ZONE_reading-room']);
 assert.deepEqual(summary.circulationFailures.map(x=>x.code),[
  'PARTITION_OPENING_NOT_SUPPORTED_AND_CLEAR',
  'STAIR_UPPER_LANDING_MISSING_OR_BLOCKED']);
 assert.equal(summary.worldWrites,0);
 assert.equal(summary.modelCalls,0);
 assert.equal(summary.originalEdited,false);
 assert.ok(!JSON.stringify(summary).includes('NEVER_ECHO_THIS'));
 assert.ok(!JSON.stringify(summary).includes('"range"'));
 assert.equal(summarizeR125DaylightBaselineHold({}),null);
 assert.equal(summarizeR125DaylightBaselineHold({
  daylightPlacement:{schema:'r125-daylight-placement-failure-v1',
   upstreamOfWindow:false}}),null);
});

test('art comparison never calls a showroom view verified unless a real glass and workstation ray exists',()=>{
 const one={id:'lab-view',prompt:'見学用作業室'};
 const shared={planned:1,attempted:1,model:'qwen3:14b',
  sourcePassCount:1,allSourceVerified:true,originalResponseCount:1};
 const noView=renderR125BatchComparison([one],{
  ...shared,completed:[{id:one.id,sourceVerified:true,
   status:'B143_SOURCE_CANDIDATE_ART_HOLD',
   observationSource:{status:'NOT_AUTHORED_VIEW_RELATION_NOT_CERTIFIED'}}]
 });
 assert.match(noView,/no proven visitor-to-workstation view/);
 assert.doesNotMatch(noView,/verified public 2-wide pad/);
 const withView=renderR125BatchComparison([one],{
  ...shared,completed:[{id:one.id,sourceVerified:true,
   status:'B143_SOURCE_CANDIDATE_ART_HOLD',
   observationSource:{status:'SOURCE_GLAZED_WORK_VIEW_CONFIRMED',
    ray:{workFixtureKind:'assembly-table'}}}]
 });
 assert.match(withView,/TRUE B143 interior glass/);
 assert.match(withView,/assembly-table/);
 assert.match(withView,/no Minecraft walking or human sight-quality claim/);
});

test('SOURCE HOLD visibly identifies the exact missing required fixtures',()=>{
 const brief={id:'sample-lab',prompt:'点検と記録を行う'};
 const report={planned:1,attempted:1,model:'qwen3:14b',
  allSourceVerified:false,sourcePassCount:0,originalResponseCount:1,
  completed:[{id:brief.id,status:'HOLD_EXPLICIT_ACTIVITY_PROXY_MISSING',
   sourceVerified:false,explicitActivityProxy:{missing:[
    {capability:'parts-inspection',requiredRole:'inspection-stand'},
    {capability:'records-desk',requiredRole:'desk'}]}}]};
 const html=renderR125BatchComparison([brief],report);
 assert.match(html,/SOURCE HOLD — missing literal equipment/);
 assert.match(html,/inspection-stand/);
 assert.match(html,/desk/);
 assert.match(html,/HOLD_EXPLICIT_ACTIVITY_PROXY_MISSING/);
});

test('HTML review visibly warns about model-authored task mismatches without source promotion',()=>{
 const brief={id:'new-brief',prompt:'部品の組立と記録を行う工房'};
 const report={planned:1,attempted:1,model:'qwen3:14b',allSourceVerified:true,
  sourcePassCount:1,originalResponseCount:1,
  completed:[{id:brief.id,status:'B143_SOURCE_CANDIDATE_ART_HOLD',
   sourceVerified:true,roomArtAdvisory:{
    taskMismatches:[{zoneId:'records-room',activity:'records',expectedRole:'desk'}],
    sparseLargeRooms:[{zoneId:'records-room',areaUpperBound:180,stationCount:1}]
   }}]};
 const html=renderR125BatchComparison([brief],report);
 assert.match(html,/ART advisory \(NOT a SOURCE failure\)/);
 assert.match(html,/records-room: records needs desk/);
 assert.match(html,/large sparse room candidates 1/);
 assert.match(html,/B143_SOURCE_CANDIDATE_ART_HOLD/);
});

test('spatial-tree B143 comparison shows actual model room volumes without claiming an ART pass',()=>{
 const brief={id:'spatial-brief',prompt:'水質研究の展示と組立作業ができる建物'};
 const report={planned:1,attempted:1,model:'qwen3:14b',
  sourcePassCount:1,allSourceVerified:true,originalResponseCount:1,
  completed:[{id:brief.id,sourceVerified:true,
   status:'B143_SOURCE_CANDIDATE_ART_HOLD',
   authoredForm:{layoutMode:'spatial-tree',roomCounts:[2]},
   authoredProgram:[{layoutMode:'spatial-tree',spaces:[
    {purpose:'Exhibition',fixtures:['display'],
     volume:{width:10,depth:9,roofY:7}},
    {purpose:'Staff assembly',fixtures:['assembly-table'],
     volume:{width:9,depth:9,roofY:9,roofForm:'ridge',roofAxis:'z',
      attach:{to:'visitor-room',side:'east',shift:1}}}
   ]}],roomArtAdvisory:{taskMismatches:[],
    sparseLargeRooms:[{zoneId:'visitor-room',
     areaUpperBound:120,stationCount:1}]},
   review3d:'TRUE_B143_HTML_GENERATED_ART_PENDING'}]};
 const html=renderR125BatchComparison([brief],report);
 assert.match(html,/Level 1 \(spatial-tree\)/);
 assert.match(html,/volume 10x9, roof-base Y=7/);
 assert.match(html,/volume 9x9, roof-base Y=9 ridge-z/);
 assert.match(html,/joins visitor-room east shift 1/);
 assert.match(html,/review visitor-room \(120 upper-bound cells \/ 1 stations\)/);
 assert.match(html,/Human ART NOT REVIEWED/);
 assert.match(html,/Minecraft walking NOT TESTED/);
});

test('batch parser preflights unique bounded original briefs',()=>{
 assert.deepEqual(parseR125BatchBriefs(input),requests);
 assert.throws(()=>parseR125BatchBriefs('[]'),/BRIEF_COUNT_1_TO_3/);
 assert.throws(()=>parseR125BatchBriefs(JSON.stringify([
  requests[0],{...requests[0],id:'second'}])),/INVALID_DUPLICATE/);
 assert.throws(()=>parseR125BatchBriefs(JSON.stringify([
  requests[0],{...requests[1],id:'../evil'}])),/INVALID_DUPLICATE/);
 assert.throws(()=>parseR125BatchBriefs(JSON.stringify([
  requests[0],requests[1],requests[2],requests[0]])),/BRIEF_COUNT_1_TO_3/);
 assert.deepEqual(parseR125BatchArgs(['--help']),{help:true});
 const pilotFile=fileURLToPath(new URL('./r125-v11-pilot-three.json',import.meta.url));
 const pilot=parseR125BatchBriefs(fs.readFileSync(pilotFile,'utf8'));
 assert.deepEqual(pilot.map(x=>x.id),['housing','retail','research']);
 const unknown=parseR125BatchBriefs(fs.readFileSync(
  new URL('./r125-v11-single-unknown.json',import.meta.url),'utf8'));
 assert.equal(unknown.length,1,'genuinely one local model response');
 assert.equal(unknown[0].id,'tide-observatory');
 assert(unknown[0].prompt.length>=80);
 // Function-led unknown task, not a prescripted outcome in a new design form.
 for(const preset of ['U字','L字','切妻','平屋根','ridge','rearCourt','frontCornerCut'])
  assert(!unknown[0].prompt.includes(preset));
 assert.ok(pilot.every(x=>x.prompt.length>=80));
 const args=parseR125BatchArgs(['--model','qwen3:14b',
  '--pilot-three','--out','/private/result']);
 assert.equal(args.pilotThree,true);
 assert.equal(args.briefsFile,null);
 assert.throws(()=>parseR125BatchArgs(['--model','qwen3:14b',
  '--pilot-three','--briefs','x','--out','y']),/ARGS_/);
 assert.equal(parseR125BatchArgs(['--model','qwen3:14b','--briefs',
  '/private/briefs.json','--out','/private/review']).model,'qwen3:14b');
});
test('one sequential SOURCE call per distinct brief, original files persisted',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-batch-'));
 try{
  let postCount=0,active=0,peak=0;
  const fake=async(_url,init)=>{active++;peak=Math.max(active,peak);
   const body=JSON.parse(init.body);
   assert.equal(body.reasoning_effort,'none',
    'default Ollama qwen3:14b must leave the output budget for JSON');
   assert.equal(body.max_tokens,4096);
   postCount++;const p=JSON.parse(original);
   // Different real voxel dimensions, not differing source IDs alone.
   p.footprint.width=24+(postCount-1)*2;
   active--;
   return provider(JSON.stringify(p));
  };
  const output=path.join(root,'private-batch');
  const {report}=await runR125ArchitecturePlanBatch({
   model:'qwen3:14b',briefsRaw:input,outDir:output},{fetcher:fake});
  assert.equal(postCount,3);
  assert.equal(peak,1);
  assert.equal(report.attempted,3);
  assert.equal(report.planned,3);
  assert.equal(report.sourcePassCount,3);
  assert.equal(report.originalResponseCount,3);
  assert.equal(report.evaluatedAllBriefs,true);
  assert.equal(report.experimentOutcome,'COMPLETE_WITH_REPEATED_AUTHOR_FORMS');
  assert.equal(report.geometryHashesDistinct,true);
  assert.equal(report.modelAuthoredFormFamiliesDistinct,false,
   'different dimensions are not creative differences in roof or massing');
  assert.equal(report.allSourceVerified,true);
  assert.equal(report.worldWrites,0);
  assert.equal(report.visualDiversity,'NOT_REVIEWED');
  assert.ok(report.completed.every(x=>x.modelResponsesCaptured===1));
  const savedSettings=JSON.parse(fs.readFileSync(path.join(output,
   'shop','RUN_REPORT.json'),'utf8')).requestedGenerationSettings;
  assert.equal(savedSettings.reasoningEffort,'none');
  assert.equal(savedSettings.maxOutputTokens,4096);
  assert.equal(fs.readFileSync(path.join(output,'BRIEFS_ORIGINAL.json'),'utf8'),input);
  assert.equal(fs.existsSync(path.join(output,'shop','B143_SOURCE_3D_REVIEW_ONLY.html')),true);
  assert.equal(fs.existsSync(path.join(output,'lab','B143_SOURCE_3D_REVIEW_ONLY.html')),true);
  assert.equal(fs.existsSync(path.join(output,'home','B143_SOURCE_3D_REVIEW_ONLY.html')),true);
  assert.ok(report.completed.every(x=>x.sourceVerified&&x.originalSha256));
  const html=fs.readFileSync(path.join(output,'BATCH_COMPARE_3D.html'),'utf8');
  assert.equal((html.match(/<iframe /g)||[]).length,3);
  assert.ok(html.includes('REPEATED model-authored form families'));
  assert.ok(html.includes('Human ART NOT REVIEWED'));
  assert.ok(html.includes('./home/B143_SOURCE_3D_REVIEW_ONLY.html'));
  assert.ok(report.completed.every(x=>x.authoredProgram?.length===1));
  assert.ok(html.includes('MAKECODE_EDUCATION_SOURCE_ONLY.ts'));
  assert.ok(report.completed.every(x=>x.makeCodeStatus==='OFFLINE_CODE_GENERATED_ONLY'));
  assert.ok(fs.existsSync(path.join(output,'shop','MAKECODE_EDUCATION_SOURCE_ONLY.ts')));
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});
test('non-default local provider retains its own thinking policy and never silently disables it',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-other-local-model-'));
 try{
  let body;
  const {report}=await runR125ArchitecturePlanBatch({
   model:'qwen3:14b',endpoint:'http://127.0.0.1:47831/v1/chat/completions',
   briefsRaw:JSON.stringify([requests[0]]),outDir:path.join(root,'other')
  },{fetcher:async(_url,init)=>{
   body=JSON.parse(init.body);return provider(original);
  }});
  assert.equal(Object.hasOwn(body,'reasoning_effort'),false);
  assert.equal(report.sourcePassCount,1);
  assert.equal(report.completed[0].modelResponsesCaptured,1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,
   'other','shop','RUN_REPORT.json'),'utf8'))
   .requestedGenerationSettings.reasoningEffort,null);
  assert.equal(report.worldWrites,0);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});

test('bad source schema does NOT suppress the other two real-brief original attempts',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-batch-stop-'));
 let calls=0;
 try{
  const output=path.join(root,'stopped');
  const {report}=await runR125ArchitecturePlanBatch({
   model:'qwen3:14b',briefsRaw:input,outDir:output},
   {fetcher:async()=>{calls++;return provider('{"schema":')}});
  assert.equal(calls,3);
  assert.equal(report.attempted,3);
  assert.equal(report.originalResponseCount,3);
  assert.equal(report.sourcePassCount,0);
  assert.equal(report.evaluatedAllBriefs,true);
  assert.equal(report.experimentOutcome,'COMPLETE_WITH_REJECTED_ARCHITECTURES');
  assert.equal(report.completed[0].modelResponsesCaptured,1);
  assert.equal(report.stopReason,null);
  assert.equal(report.allSourceVerified,false);
  assert.equal(fs.existsSync(path.join(output,'lab')),true);
  const html=fs.readFileSync(path.join(output,'BATCH_COMPARE_3D.html'),'utf8');
  assert.ok(html.includes('No 3D scene (HOLD)'));
  assert.ok(!html.includes('NOT ATTEMPTED: lab'));
  assert.ok(html.includes('COMPLETE_WITH_REJECTED_ARCHITECTURES'));
  assert.equal((html.match(/<iframe /g)||[]).length,0);
  assert.equal(fs.readFileSync(path.join(output,'shop',
   'MODEL_RESPONSE_ORIGINAL.txt'),'utf8'),'{"schema":');
  assert.equal(report.completed[0].failureReason,'B198G_LOCAL_PLAN_NOT_JSON');
  assert.ok(fs.existsSync(path.join(output,'shop','SOURCE_DIAGNOSIS.json')));
  assert.ok(fs.readFileSync(path.join(output,'BATCH_COMPARE_3D.html'),'utf8')
   .includes('B198G_LOCAL_PLAN_NOT_JSON'));
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});
test('invalid genuine Qwen-shaped setback is shown as a narrow read-only diagnostic in user-facing 3D review',async()=>{
 const p=JSON.parse(original);
 p.expression={...p.expression,setbackSide:'east',setbackDepth:4};
 const raw=JSON.stringify(p);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-setback-batch-'));
 let posts=0;
 try{
  const out=path.join(root,'out');
  const {report}=await runR125ArchitecturePlanBatch({
   model:'qwen3:14b',briefsRaw:JSON.stringify([requests[0]]),outDir:out
  },{fetcher:async()=>{posts++;return provider(raw)}});
  assert.equal(posts,1);
  assert.equal(report.sourcePassCount,0);
  assert.equal(report.originalResponseCount,1);
  assert.equal(report.worldWrites,0);
  assert.equal(report.completed[0].failureReason,'R125_PLAN_EXPRESSION_SETBACK');
  assert.equal(report.completed[0].invalidSetbackOriginal.levelCount,1);
  assert.equal(report.completed[0].invalidSetbackOriginal.setbackSide,'east');
  assert.equal(report.completed[0].invalidSetbackOriginal.setbackDepth,4);
  assert.equal(fs.readFileSync(path.join(out,'shop','MODEL_RESPONSE_ORIGINAL.txt'),'utf8'),raw);
  assert.equal(fs.existsSync(path.join(out,'shop','B143_SOURCE_REVIEW_ONLY.json')),false);
  const html=fs.readFileSync(path.join(out,'BATCH_COMPARE_3D.html'),'utf8');
  assert.match(html,/Setback SOURCE HOLD: original model chose levels=1, side=east, depth=4/);
  assert.match(html,/Original preserved; no automatic repair or retry/);
  assert.match(html,/No 3D scene \(HOLD\)/);
  assert(!html.includes(raw),'PRIVATE original must not be pasted into generated HTML');
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});
test('identical buildings are still recorded for ALL three briefs and marked poor diversity',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-batch-same-'));
 let calls=0;
 try{
  const {report}=await runR125ArchitecturePlanBatch({
   model:'qwen3:14b',briefsRaw:input,outDir:path.join(root,'same')},
   {fetcher:async()=>{calls++;return provider(original)}});
  assert.equal(calls,3);
  assert.equal(report.geometryHashesDistinct,false);
  assert.equal(report.modelAuthoredFormFamiliesDistinct,false);
  assert.equal(report.stopReason,null);
  assert.equal(report.sourcePassCount,3);
  assert.equal(report.evaluatedAllBriefs,true);
  assert.equal(report.experimentOutcome,'COMPLETE_WITH_IDENTICAL_B143_GEOMETRY');
  assert.equal(report.allSourceVerified,true);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});
test('transport failure WITHOUT raw model content stops further POSTs',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-no-raw-stop-'));
 let calls=0;
 try{
  const out=path.join(root,'out');
  const {report}=await runR125ArchitecturePlanBatch({
   model:'qwen3:14b',briefsRaw:input,outDir:out
  },{fetcher:async()=>{calls++;return {ok:false,status:503}}});
  assert.equal(calls,1);
  assert.equal(report.attempted,1);
  assert.equal(report.originalResponseCount,0);
  assert.equal(report.stopReason,'STOP_PROVIDER_DID_NOT_RETURN_CAPTURABLE_ORIGINAL');
  assert.equal(report.experimentOutcome,'HOLD_PROVIDER_OR_INCOMPLETE');
  assert.equal(fs.existsSync(path.join(out,'lab')),false);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});

test('mixed invalid first and valid later proposals keep true source comparison',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-mixed-research-'));
 let calls=0;
 try{
  const out=path.join(root,'output');
  const fake=async()=>{
   calls++;
   if(calls===1)return provider('invalid-original-json');
   const plan=JSON.parse(original);
   plan.footprint.width=24+(calls-2)*2;
   return provider(JSON.stringify(plan));
  };
  const {report}=await runR125ArchitecturePlanBatch({
   model:'qwen3:14b',briefsRaw:input,outDir:out
  },{fetcher:fake});
  assert.equal(calls,3);
  assert.equal(report.originalResponseCount,3);
  assert.equal(report.sourcePassCount,2);
  assert.equal(report.evaluatedAllBriefs,true);
  assert.equal(report.allSourceVerified,false);
  assert.equal(report.experimentOutcome,'COMPLETE_WITH_REJECTED_ARCHITECTURES');
  assert.equal(report.completed[0].sourceVerified,false);
  assert.equal(report.completed[1].sourceVerified,true);
  assert.equal(report.completed[2].sourceVerified,true);
  const html=fs.readFileSync(path.join(out,'BATCH_COMPARE_3D.html'),'utf8');
  assert.equal((html.match(/<iframe /g)||[]).length,2);
  assert.ok(html.includes('SOURCE passes 2/3'));
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});

test('remote endpoints reject before creating output or calling model',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-batch-url-'));
 let requests=0;
 try{
  const output=path.join(root,'remote');
  await assert.rejects(runR125ArchitecturePlanBatch({
   model:'qwen3:14b',briefsRaw:input,outDir:output,
   endpoint:'https://api.openai.com/v1/chat/completions'
  },{fetcher:async()=>{requests++;return provider(original)}}),/B198G_LOCAL_ONLY_EXPLICIT/);
  assert.equal(requests,0);assert.equal(fs.existsSync(output),false);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});

test('comparison escapes untrusted original request text',()=>{
 const html=renderR125BatchComparison([{id:'safe',prompt:'<img src=x onerror=alert(1)>'}],{
  model:'qwen3:14b',attempted:0,planned:1,allSourceVerified:false,
  modelAuthoredFormFamiliesDistinct:null,stopReason:'NOT_STARTED',completed:[]});
 assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
 assert.ok(!html.includes('<img src=x'));
});

test('spatial-tree form comparison recognizes real room massing instead of false duplicate forms',()=>{
 const base={
  footprint:{width:28,depth:24},
  levels:[{layoutMode:'spatial-tree',spaces:[
   {id:'visitor-room',purpose:'Public exhibit',access:'public',
    fixtures:['display'],volume:{width:10,depth:9,roofY:7}},
   {id:'work-room',purpose:'Staff craft',access:'staff',
    fixtures:['workbench'],volume:{width:9,depth:9,roofY:9,
     attach:{to:'visitor-room',side:'east',shift:0}}},
   {id:'archive-room',purpose:'Storage and records',access:'staff',
    fixtures:['storage'],volume:{width:7,depth:8,roofY:7,
     attach:{to:'work-room',side:'south',shift:0}}}
  ]}],
  materials:{floor:'wood',wall:'concrete',roof:'stone'}
 };
 const original=JSON.stringify(base);
 const signature=authoredFormFamily(base);
 assert.equal(signature.layoutMode,'spatial-tree');
 assert.deepEqual(signature.roomCounts,[3]);
 assert.equal(signature.roomVolumes[2].attach.parentIndex,1);
 assert.equal(JSON.stringify(base),original);
 const cosmetic=structuredClone(base);
 cosmetic.levels[0].spaces[0].id='reception-room';
 cosmetic.levels[0].spaces[1].volume.attach.to='reception-room';
 cosmetic.levels[0].spaces[1].id='fabrication-room';
 cosmetic.levels[0].spaces[2].volume.attach.to='fabrication-room';
 cosmetic.levels[0].spaces[0].purpose='New exhibition title';
 cosmetic.materials.wall='metal';
 assert.deepEqual(authoredFormFamily(cosmetic),signature,
  'renaming rooms or changing palette is not a new building form');
 const changes=[
  p=>{p.levels[0].spaces[0].volume.width=12;},
  p=>{p.levels[0].spaces[1].volume.roofY=8;},
  p=>{p.levels[0].spaces[1].volume.attach.side='west';},
  p=>{p.levels[0].spaces[1].volume.attach.shift=1;},
  p=>{p.levels[0].spaces[1].volume.roofForm='ridge';
   p.levels[0].spaces[1].volume.roofAxis='x';},
  p=>{p.levels[0].spaces[0].spatialUse='open-court';}
 ];
 for(const change of changes){
  const varied=structuredClone(base);change(varied);
  assert.notDeepEqual(authoredFormFamily(varied),signature,
   'real dimension/topology/roof/courtyard variations must be visible');
 }
 const ridge=structuredClone(base);
 ridge.levels[0].spaces[1].volume.roofForm='ridge';
 ridge.levels[0].spaces[1].volume.roofAxis='x';
 const rotated=structuredClone(ridge);
 rotated.levels[0].spaces[1].volume.roofAxis='z';
 assert.notDeepEqual(authoredFormFamily(rotated),authoredFormFamily(ridge));
 assert.deepEqual(authoredFormFamily(base),signature);
});

test('form diversity reflects physical roof mass and not unused flat roof axis',()=>{
 const p={levels:[{splitAxis:'x',spaces:[{},{}]}],
  expression:{roofProfile:'flat',roofAxis:'x',setbackSide:'none',
   setbackDepth:0,facadeLanguage:'plain'}};
 const original=authoredFormFamily(p);
 const ignored=structuredClone(p);ignored.expression.roofAxis='z';
 assert.deepEqual(authoredFormFamily(ignored),original);
 const pitched=structuredClone(p);
 pitched.expression.roofProfile='ridge';pitched.expression.roofVolume='raised';
 assert.notDeepEqual(authoredFormFamily(pitched),original);
 const overhung=structuredClone(pitched);
 overhung.expression.roofOverhang='one-block';
 assert.notDeepEqual(authoredFormFamily(overhung),authoredFormFamily(pitched));
 const triple=structuredClone(p);triple.levels[0].spaces.push({});
 assert.notDeepEqual(authoredFormFamily(triple),original);
 const glass=structuredClone(pitched);
 glass.expression.daylightFacade='east-and-rear-bays';
 assert.notDeepEqual(authoredFormFamily(glass),authoredFormFamily(pitched));
});

test('offline three-genre source and equipment are fully visible in comparison',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-three-genre-evidence-'));
 try{
  const genres=[
   {id:'home-plan',axis:'x',purposes:['living and dining room',
    'quiet sleeping room','home working office'],
    roles:['seating','bed','desk'],roof:'ridge',
    facade:'plain',overhang:true},
   {id:'shop-plan',axis:'x',purposes:['retail customer display',
    'preparation and stock workshop'],
    roles:['display','workbench'],roof:'flat',facade:'fins'},
   {id:'lab-plan',axis:'z',purposes:['satellite assembly lab',
    'electronic device test room','record archive'],
    roles:['workbench','electronics','storage'],roof:'sawtooth',
    facade:'screen'}
  ];
  const plans=genres.map(g=>({
   schema:'minecraftaibuilder-r125-architecture-plan-v1',
   id:g.id,title:'Purpose-specific independent small building',
   brief:'Original functional layout with usable equipment and natural circulation',
   footprint:{width:30,depth:30},
   levels:[{splitAxis:g.axis,splitPercent:50,
    spaces:g.purposes.map((purpose,i)=>({
     id:g.id+'-room-'+i,purpose,fixtures:[g.roles[i]]}))}],
   materials:{floor:'wood',wall:'concrete',roof:'metal'},
   expression:{setbackSide:'none',setbackDepth:0,roofProfile:g.roof,
    roofAxis:'x',facadeLanguage:g.facade,
    ...(g.roof==='flat'?{}:{roofVolume:'raised'}),
    ...(g.overhang?{roofOverhang:'one-block'}:{})}
  }));
  let calls=0;
  const out=path.join(root,'compare');
  const {report}=await runR125ArchitecturePlanBatch({
   model:'qwen3:14b',briefsRaw:JSON.stringify([
    {id:'home',prompt:requests[2].prompt},
    {id:'shop',prompt:requests[0].prompt},
    {id:'lab',prompt:requests[1].prompt}
   ]),outDir:out
  },{fetcher:async()=>provider(JSON.stringify(plans[calls++]))});
  assert.equal(calls,3);
  assert.deepEqual(report.completed.map(x=>x.id),['home','shop','lab']);
  assert.equal(report.sourcePassCount,3,
   JSON.stringify(report.completed.map(x=>({id:x.id,reason:x.failureReason}))));
  assert.equal(report.modelAuthoredFormFamiliesDistinct,true);
  assert.deepEqual(report.completed.map(x=>x.authoredProgram[0].spaces.length),[3,2,3]);
  assert.deepEqual(report.completed.map(x=>x.modelChosenFixtures),[3,2,3]);
  assert.deepEqual(report.completed.map(x=>x.fixtureServiceReached),[3,2,3]);
  assert.deepEqual(report.completed.map(x=>x.fixtureServiceTotal),[3,2,3]);
  assert.ok(report.completed.every(x=>x.explicitActivityProxy!==null));
  assert.ok(report.completed.every(x=>x.requestedActivityCoverage===
   'NOT_INDEPENDENTLY_VERIFIED_BY_SOURCE'),
   'fixture reachability must not be mistaken for activity coverage');
  assert.ok(report.completed.every(x=>x.occupiedVoxels>0&&
   x.sourceRouteStatus==='SOURCE_ROUTES_REACH_ALL_ZONES'&&
   x.circulationStatus==='SOURCE_CLEARANCE_PROBES_PASS'));
  const page=fs.readFileSync(path.join(out,'BATCH_COMPARE_3D.html'),'utf8');
  assert.equal((page.match(/<iframe /g)||[]).length,3);
  assert.ok(page.includes('workbench')&&page.includes('electronics'));
  assert.ok(page.includes('reached service 3/3'));
  assert.ok(page.includes('reached service 2/2'));
  assert.ok(page.includes('True SOURCE evidence, not ART'));
  assert.ok(page.includes('Human ART NOT REVIEWED'));
  assert.equal(report.worldWrites,0);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});

test('real three-genre pilot automatically includes pinned archived B143 reference beside new originals',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-real-genre-compare-'));
 try{
  const pilot=fs.readFileSync(new URL('./r125-v11-pilot-three.json',
   import.meta.url),'utf8');
  const destination=path.join(root,'private-three');
  let calls=0;
  const {report}=await runR125ArchitecturePlanBatch({
   model:'qwen3:14b',briefsRaw:pilot,outDir:destination
  },{fetcher:async()=>{calls++;return provider(original)}});
  assert.equal(calls,3,'archived Qwen baseline must make ZERO extra model calls');
  assert.equal(report.attempted,3);
  assert.equal(report.archivedComparison?.exactSamePrompt,false);
  assert.equal(report.archivedComparison?.baselineNewModelCalls,0);
  assert.deepEqual(report.archivedComparison.comparisonRows.map(x=>x.genre),
   ['housing','retail','research']);
  assert.deepEqual(report.archivedComparison.comparisonRows.map(x=>
   x.archivedB143Voxels),[2620,933,2936]);
  assert.deepEqual(report.archivedComparison.comparisonRows.map(x=>
   x.newB143Voxels),[1336,1336,1336]);
  assert.ok(report.archivedComparison.comparisonRows.every(x=>
   x.newSourceVerified===true&&x.archivedSelectedFixtures===0));
  const oldDir=path.join(destination,'ARCHIVED_QWEN_BASELINE');
  assert.ok(fs.readFileSync(path.join(oldDir,'index.html'),'utf8')
   .includes('minecraftaibuilder-b143-gallery-v1'));
  const saved=JSON.parse(fs.readFileSync(path.join(
   oldDir,'SAVED_3GENRE_BASELINE.json'),'utf8'));
  assert.equal(saved.newModelCalls,0);
  const html=fs.readFileSync(path.join(destination,'BATCH_COMPARE_3D.html'),'utf8');
  assert.ok(html.includes('過去3棟のB143 3Dを開く'));
  assert.ok(html.includes('同一条件のA/B試験ではありません'));
  assert.ok(html.includes('./ARCHIVED_QWEN_BASELINE/index.html'));
  assert.equal((html.match(/<iframe /g)||[]).length,4);
  assert.ok(html.includes('1336'));
  assert.equal(report.worldWrites,0);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});

test('three-genre viewer synchronizes presentation controls without changing true SOURCE or requiring extra manual clicks',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-review-controls-'));
 try{
  const output=path.join(root,'compare');
  const {report}=await runR125ArchitecturePlanBatch({
   model:'qwen3:14b',briefsRaw:input,outDir:output
  },{fetcher:async()=>provider(original)});
  assert.equal(report.completed.length,3);
  const page=fs.readFileSync(path.join(output,'BATCH_COMPARE_3D.html'),'utf8');
  assert.ok(page.includes('id="allExterior"'));
  assert.ok(page.includes('id="allInterior"'));
  assert.equal((page.match(/class="mab-review"/g)||[]).length,3);
  assert.ok(page.includes('postMessage({type:"mab-r125-review-v1",mode:selected},"*")'));
  assert.ok(page.includes('frame.addEventListener("load"'));
  assert.ok(page.includes('Rooms without authored equipment:'));
  const viewer=fs.readFileSync(path.join(output,'shop',
   'B143_SOURCE_3D_REVIEW_ONLY.html'),'utf8');
  assert.ok(viewer.includes('msg.type!=="mab-r125-review-v1"'));
  assert.ok(viewer.includes('event.source!==window.parent'));
  assert.ok(viewer.includes('if(msg.mode==="exterior")el("reset").click()'));
  assert.ok(viewer.includes('el("cutaway").click()'));
  assert.ok(!viewer.includes('fetch('));
  assert.equal(report.worldWrites,0);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});

test('actual cutaway controller exposes first-storey rooms beneath both flat and elevated single-storey roofs',()=>{
 const template=fs.readFileSync(new URL(
  '../source/ai/b143-viewer-template.html',import.meta.url),'utf8');
 const definition=template.match(/function interiorBand\(s\)\{[\s\S]*?\n\}/);
 assert.ok(definition,'viewer should expose a small pure floor-band decision');
 const band=vm.runInNewContext('('+definition[0]+')',{});
 assert.equal(band({levels:2,stats:{designOperations:[
  {element:'floor-0'}]}}),0,'single-storey flat roof must disappear');
 assert.equal(band({levels:3,stats:{designOperations:[
  {element:'floor-0'},{element:'roof-monitor-high'}]}}),0,
  'raised monitor is extra volume, not a second storey');
 assert.equal(band({levels:3,stats:{designOperations:[
  {element:'floor-0'},{element:'floor-1'}]}}),1,
  'actual upper floor should remain visible beneath the second roof');
 assert.equal(band({levels:1,stats:{designOperations:[]}}),0);
 assert.ok(template.includes('floor.value=interiorBand(scene())'));
 assert.ok(template.includes('el("cutaway").click()'),
  'synchronized parent interior button uses the fixed native cutaway');
});

test('model can independently vary functional T-room proportions, not merely footprint sizes',()=>{
 const p={levels:[{splitAxis:'x',splitPercent:50,spaces:[{},{},{}]}]};
 const a=authoredFormFamily(p);
 assert.equal(a.roomPartitions[0].secondary,50);
 const explicit=structuredClone(p);explicit.levels[0].secondarySplitPercent=50;
 assert.deepEqual(authoredFormFamily(explicit),a);
 const unequal=structuredClone(p);unequal.levels[0].secondarySplitPercent=35;
 assert.notDeepEqual(authoredFormFamily(unequal),a);
 const other=structuredClone(p);other.levels[0].splitPercent=40;
 assert.notDeepEqual(authoredFormFamily(other),a);
 const ridge={...p,expression:{roofProfile:'ridge',roofAxis:'x'}};
 const steep=structuredClone(ridge);
 steep.expression.ridgeProfile='steep';
 assert.notDeepEqual(authoredFormFamily(steep),authoredFormFamily(ridge),
  'an actual roof shape change must count as author form variation');
 const copied=structuredClone(ridge);
 assert.deepEqual(authoredFormFamily(copied),authoredFormFamily(ridge));
});

test('single unseen brief performs exactly one mock response, real SOURCE replay and no invented diversity pass',async()=>{
 // MOCK transport backed by an ALREADY SAVED genuine Qwen response.
 // This is not a fresh Qwen generation or a human architectural ART score.
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-unseen-one-mock-'));
 const briefsRaw=fs.readFileSync(new URL('./r125-v11-single-unknown.json',
  import.meta.url),'utf8');
 try{
  let posts=0;
  const dest=path.join(root,'single-private');
  const {report}=await runR125ArchitecturePlanBatch({
   model:'qwen3:14b',briefsRaw,outDir:dest
  },{fetcher:async(_url,opts)=>{
   posts++;
   const request=JSON.parse(opts.body);
   assert.equal(request.model,'qwen3:14b');
   assert.equal(request.reasoning_effort,'none');
   assert.equal(request.max_tokens,4096);
   assert.equal(request.messages[1].role,'user');
   assert.equal(JSON.parse(request.messages[1].content).architecturalRequest,
    JSON.parse(briefsRaw)[0].prompt);
   return provider(original);
  }});
  assert.equal(posts,1,'exactly one mocked POST, no silent second design');
  assert.equal(report.planned,1);
  assert.equal(report.attempted,1);
  assert.equal(report.originalResponseCount,1);
  assert.equal(report.sourcePassCount,1);
  assert.equal(report.allSourceVerified,true);
  assert.equal(report.modelAuthoredFormFamiliesDistinct,null);
  assert.equal(report.geometryHashesDistinct,null);
  assert.equal(report.experimentOutcome,
   'ONE_UNSEEN_BRIEF_SOURCE_PASS_ART_UNREVIEWED_NO_DIVERSITY_CLAIM');
  assert.equal(report.completed[0].id,'tide-observatory');
  assert.equal(report.completed[0].sourceVerified,true);
  assert.equal(report.worldWrites,0);
  assert.equal(report.archivedComparison,undefined,
   'old three-building controls must not appear as same-prompt evidence');
  assert.equal(fs.readFileSync(path.join(dest,'tide-observatory',
   'MODEL_RESPONSE_ORIGINAL.txt'),'utf8'),original);
  const html=fs.readFileSync(path.join(dest,'BATCH_COMPARE_3D.html'),'utf8');
  assert(html.includes('TRUE B143 1-brief review'));
  assert(html.includes('1棟の外観'));
  assert(html.includes('1棟の断面・内部'));
  assert(html.includes('Model-authored form diversity NOT DETERMINED'));
  assert(!html.includes('3棟の外観'));
  assert(!html.includes('3-brief review'));
  assert(!fs.existsSync(path.join(dest,'ARCHIVED_QWEN_BASELINE')));
  assert(fs.existsSync(path.join(dest,'tide-observatory',
   'B143_SOURCE_3D_REVIEW_ONLY.html')));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('one-shot V11 Qwen request explicitly guards public entry and still rejects an authored staff-first z-split',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-public-route-'));
 try{
  const authored=JSON.parse(original);
  authored.levels[0].splitAxis='z';
  authored.levels[0].spaces[0].access='staff';
  authored.levels[0].spaces[1].access='public';
  const raw=JSON.stringify(authored);
  let calls=0,request=null;
  const out=path.join(root,'private');
  const {report}=await runR125ArchitecturePlanBatch({
   model:'qwen3:14b',briefsRaw:JSON.stringify([requests[0]]),
   outDir:out},{fetcher:async(_url,init)=>{
    calls++;
    request=JSON.parse(init.body);
    return provider(raw);
   }});
  assert.equal(calls,1,'one original response, no repair request');
  assert.equal(request.response_format.type,'json_schema');
  const system=request.messages.find(m=>m.role==='system').content;
  assert.match(system,/every public\/shared room must remain reachable from the entrance/);
  assert.match(system,/Front \(small z\) entry reaches first room on z-split/);
  assert.match(system,/Never relabel staff to fake access/);
  const user=JSON.parse(request.messages.find(m=>m.role==='user').content);
  assert.match(user.groundFloorEntryRouteRule,/spaces\[0\] MUST be public\/shared; first staff then rear public is rejected/);
  assert.match(system,/z=8\.\.9 landing unobstructed/);
  assert.match(user.upperFloorAccessRule,/Two floors are optional/);
  assert.match(user.upperFloorAccessRule,/stair landing near x=3\.\.4,z=8 and every approach to upstairs public rooms must stay in public\/shared rooms/);
  assert.match(user.upperFloorAccessRule,/boundary beyond z=9/);
  assert.match(user.upperFloorAccessRule,/A room being public in JSON is not a safe path/);
  assert.match(user.upperFloorAccessRule,/the west room contains x=3..4/);
  assert.equal(report.sourcePassCount,0,'private staff entrance remains a strict HOLD');
  assert.equal(report.allSourceVerified,false);
  assert.equal(report.completed[0].failureReason,
   'R125_PLAN_VISITOR_ACCESS_THROUGH_STAFF');
  assert.equal(report.completed[0].modelResponsesCaptured,1);
  assert.equal(report.worldWrites,0);
  assert.equal(fs.readFileSync(path.join(out,'shop','MODEL_RESPONSE_ORIGINAL.txt'),'utf8'),
   raw,'invalid authored response is preserved without semantic correction');
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});

test('one-brief revision travels through existing batch with separate first and second model provenance',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-batch-repair-flow-'));
 const first=JSON.parse(original);
 first.levels[0].spaces[0].fixtureDetail='crafted';
 const initial=JSON.stringify(first);
 const briefsRaw=JSON.stringify([{id:'new-brief',prompt:'未知の用途に対応した独創的で実用的な小型店舗を設計してください。'}]);
 let calls=0;
 try{
  const {report}=await runR125ArchitecturePlanBatch({
   model:'qwen3:14b',briefsRaw,outDir:path.join(root,'out'),repairOnce:true
  },{fetcher:async()=>{calls++;return provider(calls===1?initial:original)}});
  assert.equal(calls,2);
  assert.equal(report.attempted,1);
  assert.equal(report.originalResponseCount,1);
  assert.equal(report.totalModelCallAttempts,2);
  assert.equal(report.modelRevisionCount,1);
  assert.equal(report.allSourceVerified,true);
  assert.equal(report.completed[0].modelRevisionApplied,true);
  assert.equal(report.completed[0].originalSha256,digest(initial));
  assert.equal(report.completed[0].revisedOriginalSha256,digest(original));
  assert.equal(report.completed[0].sourceVerified,true);
  assert.equal(fs.readFileSync(path.join(root,'out','new-brief','MODEL_RESPONSE_ORIGINAL.txt'),'utf8'),initial);
  assert.equal(fs.readFileSync(path.join(root,'out','new-brief','MODEL_RESPONSE_REVISED.txt'),'utf8'),original);
  assert.equal(report.worldWrites,0);
  assert.equal(report.visualDiversity,'NOT_REVIEWED');
  assert.equal(parseR125BatchArgs(['--model','qwen3:14b','--briefs','briefs.json',
   '--out','out','--repair-once']).repairOnce,true);
  assert.throws(()=>parseR125BatchArgs(['--model','qwen3:14b',
   '--pilot-three','--out','out','--repair-once']),/REPAIR_ONLY_EXPLICIT_SINGLE_BRIEF/);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});
