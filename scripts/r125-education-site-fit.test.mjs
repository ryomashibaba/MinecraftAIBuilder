import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {exportSavedPlan} from './r125-japanese-makecode.mjs';
import {spawnSync} from 'node:child_process';
import {SIMPLE_HOUSE} from './r125-education-makecode-demo.mjs';
import {prepareEducationSite} from './r125-education-site-fit.mjs';
import {compileDesign} from '../source/ai/b143-building-dsl.mjs';

const verifiedPalette=JSON.parse(fs.readFileSync(new URL('../configs/r125-education-verified-palette-v26.33.json',import.meta.url)));
const exact={width:12,height:7,depth:12};
test('exact occupied bounds fit without trimming declared size, substituting materials or altering the input',()=>{
 const design=structuredClone(SIMPLE_HOUSE),before=JSON.stringify(design),scene=compileDesign(design);
 const {report,code}=prepareEducationSite({design,site:exact,verifiedPalette});
 assert.equal(report.status,'OFFLINE_CANDIDATE_ONLY');
 assert.deepEqual(report.needed,exact);
 assert.deepEqual(report.spare,{width:0,height:0,depth:0});
 assert.equal(report.materialCoverage.geometrySha256,scene.geometrySha256);
 assert.equal(report.materialCoverage.verifiedCells,scene.primitives.length);
 assert.equal(report.offlineExport.plannedVoxelCount,scene.primitives.length);
 assert.deepEqual(report.offlineExport.sourceHorizontalOffset,[-3,-3]);
 assert.equal(report.offlineExport.clearanceMode,'SOURCE_FOOTPRINT_GROUND_TO_COLUMN_TOP');
 assert.equal(report.constructionApproved,false);
 assert.equal(report.worldIdentityVerified,false);
 assert.equal(report.worldWrites,0);
 assert.equal(JSON.stringify(design),before);
 assert.match(code,/FillOperation\.Keep/);
});
test('shows all independent measured fit and material blockers in one result; produces no program',()=>{
 const design=structuredClone(SIMPLE_HOUSE);
 design.elements.push({id:'light',shape:'box',mode:'add',material:'glow',origin:[6,5,6],size:[1,1,1]});
 const {report,code}=prepareEducationSite({design,site:{width:11,height:6,depth:9}});
 assert.equal(report.status,'HOLD');
 assert.deepEqual(report.dimensionBlockers,[{axis:'width',shortBy:1},{axis:'height',shortBy:1},{axis:'depth',shortBy:3}]);
 assert.deepEqual(report.materialCoverage.unverifiedMaterials.map(m=>m.material),['wood','glow']);
 assert.equal(report.materialCoverage.missingCells,145);
 assert.equal(report.materialCoverage.totalCells,report.materialCoverage.verifiedCells+145);
 assert.equal(code,null);
 assert.equal('offlineExport' in report,false);
});
test('fixed B143 rejects invalid extended material instead of collapsing it to stone',()=>{
 const design=structuredClone(SIMPLE_HOUSE);design.elements[0].material='dark_oak_planks';
 assert.throws(()=>prepareEducationSite({design,site:exact,verifiedPalette}),/MATERIAL/);
 assert.throws(()=>prepareEducationSite({design,site:{...exact,width:12.5},verifiedPalette}),/INVALID_DIMENSIONS/);
});
test('CLI writes a review-only report when short and refuses existing output untouched',()=>{
 const t=fs.mkdtempSync(path.join(os.tmpdir(),'mab-site-fit-'));
 try{
  const input=path.join(t,'design.json'),output=path.join(t,'out'),bytes=JSON.stringify(SIMPLE_HOUSE);
  fs.writeFileSync(input,bytes);
  const run=width=>spawnSync(process.execPath,[fileURL, input,String(width),'7','12',output],{encoding:'utf8'});
  const result=run(11);
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/"HOLD"/);
  assert.deepEqual(fs.readdirSync(output),['SITE_FIT.json','SITE_FOOTPRINT_PREVIEW.svg','SITE_SECTIONS.html','結果.txt']);
  assert.equal(run(12).status,1);
  assert.equal(fs.readFileSync(input,'utf8'),bytes);
  assert.equal(JSON.parse(fs.readFileSync(path.join(output,'SITE_FIT.json'))).status,'HOLD');
 }finally{fs.rmSync(t,{recursive:true,force:true});}
});
const fileURL=fileURLToPath(new URL('./r125-education-site-fit.mjs',import.meta.url));

test('previously saved genuine Qwen plan replays offline into the fit review with identical geometry',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-real-site-fit-'));
 try{
  const original=fileURLToPath(new URL('../evidence/r125-real-l-corner-20261101/MODEL_RESPONSE_ORIGINAL.txt',import.meta.url));
  const prior=fs.readFileSync(original);
  const out=path.join(root,'preview');
  const previous=exportSavedPlan(original,out,'UNVERIFIED_DESIGN',null,true);
  assert.equal(previous.status,'OFFLINE_CODE_GENERATED_ONLY');
  const design=JSON.parse(fs.readFileSync(path.join(out,'B143_SOURCE.json')));
  const {report,code}=prepareEducationSite({design,site:{width:128,height:96,depth:128},verifiedPalette});
  assert.equal(report.materialCoverage.geometrySha256,previous.geometrySha256);
  assert.equal(report.materialCoverage.totalCells,previous.plannedVoxelCount);
  assert.equal(report.status,'OFFLINE_CANDIDATE_ONLY');
  assert.ok(code);assert.equal(report.worldContacts,0);
  assert.deepEqual(fs.readFileSync(original),prior);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('when the design fits but exceeds the exporter budget it is held with no executable output',()=>{
 const design=structuredClone(SIMPLE_HOUSE);
 design.bounds={width:50,height:12,depth:50};
 design.elements=[{id:'large-solid',shape:'box',mode:'add',material:'stone',origin:[0,0,0],size:[50,10,50]}];
 const {report,code}=prepareEducationSite({design,site:design.bounds,verifiedPalette});
 assert.equal(report.status,'HOLD');
 assert.deepEqual(report.dimensionBlockers,[]);
 assert.equal(report.exportLimit,'PILOT_SIZE');
 assert.equal(code,null);
});

test('rotation is explicit and retains exact dimensions, materials, and clearance on all four headings',()=>{
 const design=structuredClone(SIMPLE_HOUSE);
 design.elements=[
  {id:'main',shape:'box',mode:'add',material:'stone',origin:[3,2,4],size:[5,1,2]},
  {id:'tip',shape:'box',mode:'add',material:'glass',origin:[6,4,5],size:[2,1,1]},
  {id:'chimney',shape:'box',mode:'add',material:'stone',origin:[3,3,4],size:[1,1,1]}
 ];
 const scene=compileDesign(design), original=JSON.stringify(design);
 const width=5, depth=2, height=3;
 const tight={width:2,height:3,depth:5};
 const denied=prepareEducationSite({design,site:tight,verifiedPalette});
 assert.equal(denied.code,null);
 assert.deepEqual(denied.report.dimensionBlockers,[{axis:'width',shortBy:3}]);
 assert.deepEqual(denied.report.alternate,{rotationDegrees:90,needed:tight,fitsDimensions:true});
 for(const rotationDegrees of [0,90,180,270]){
  const swap=rotationDegrees===90||rotationDegrees===270;
  const site={width:swap?depth:width,height,depth:swap?width:depth};
  const {report,code,preview}=prepareEducationSite({design,site,verifiedPalette,rotationDegrees,includeSitePreview:true});
  assert.deepEqual(report.needed,site);
  assert.deepEqual(report.offlineExport.bounds,site);
  assert.equal(report.offlineExport.geometrySha256,scene.geometrySha256);
  assert.equal(report.worldWrites,0);
  assert.equal(report.constructionApproved,false);
  const previewCells=[...preview.split('data-view="from-south"')[0].matchAll(/M(\d+),(\d+)h1v1h-1z/g)].map(([,x,z])=>x+','+z);
  assert.match(preview,/No world survey, no approval/);
  const expected=new Map(), tops=new Map();
  for(const [sx,sy,sz,m] of scene.primitives){
   const x=sx-3, z=sz-4, y=sy-2;
   const [px,pz]=[[x,z],[depth-1-z,x],[width-1-x,depth-1-z],[z,width-1-x]][rotationDegrees/90];
   expected.set([px,y,pz].join(','),m);
   const column=[px,pz].join(',');
   tops.set(column,Math.max(tops.get(column)??0,y));
  }
  const rendered=new Map();
  const rows=JSON.parse(code.match(/let mabRows: number\[\]\[\] = ([^\n]+)/)[1]);
  for(const [x0,y0,z0,x1,y1,z1,m] of rows){
   assert.ok(x0<=x1&&y0<=y1&&z0<=z1);
   for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)for(let z=z0;z<=z1;z++){
    const key=[x,y,z].join(',');
    assert.ok(!rendered.has(key));
    rendered.set(key,m);
   }
  }
  assert.deepEqual(rendered,expected);
  const columns=JSON.parse(code.match(/let columns: number\[\]\[\] = ([^\n]+)/)[1]);
  assert.deepEqual(new Map(columns.map(([x,z,y])=>[[x,z].join(','),y])),tops);
  assert.equal(previewCells.length,tops.size);
  assert.deepEqual(new Set(previewCells),new Set(tops.keys()));
  assert.equal(report.offlineExport.clearanceCells,[...tops.values()].reduce((n,y)=>n+1+y,0));
  assert.equal(report.offlineExport.plannedAirChecks,report.offlineExport.clearanceCells-expected.size);
  if(rotationDegrees)assert.match(report.offlineExport.placementGeometrySha256,/^[a-f0-9]{64}$/);
  if(rotationDegrees===90){
   const run=(obstacle,missingSupport,lateObstacle=false)=>{
    const events={},messages=[],world=new Map(),fills=[];
    const pos=(x,y,z)=>({x,y,z}), anchor=pos(44,70,-12);
    const abs=(x,y,z)=>[anchor.x+8+x,anchor.y+y,anchor.z+8+z].join(',');
    for(const [x,z] of columns)world.set(abs(x,-1,z),'grass');
    if(missingSupport)world.delete(abs(1,-1,0));
    if(obstacle)world.set(abs(0,1,3),'stone');
    const player={position:()=>anchor,onChat:(n,fn)=>events[n]=fn,say:s=>messages.push(s)};
    const blocks={blockByName:n=>n,testForBlock:(m,p)=>(world.get([p.x,p.y,p.z].join(','))??'air')===m,
     fill:(m,a,b,mode)=>{
      assert.equal(mode,'keep');fills.push(m);
      for(let x=a.x;x<=b.x;x++)for(let y=a.y;y<=b.y;y++)for(let z=a.z;z<=b.z;z++)world.set([x,y,z].join(','),m);
     }};
    vm.runInNewContext(code.replace(/: number\[\]\[\]|: number\[\]|: number|: Position/g,''),{
     AIR:'air',FillOperation:{Keep:'keep'},player,blocks,pos,
     positions:{add:(a,b)=>pos(a.x+b.x,a.y+b.y,a.z+b.z)}
    });
    events.mabset();events.mabbuild();
    if(obstacle||missingSupport){assert.equal(fills.length,0);assert.match(messages.at(-1),/Wrote zero blocks/);return;}
    if(lateObstacle)world.set(abs(0,1,4),'stone');
    events.mabverify();
    if(lateObstacle){assert.match(messages.at(-1),/HOLD: 0 positions, 0 material counts, 1 planned air mismatch/);return;}
    assert.match(messages.at(-1),/Positions and material counts match.*Planned interior air matches/);
    for(const [key,m] of expected)assert.equal(world.get(abs(...key.split(',').map(Number))),report.offlineExport.materialMapping[m]);
    assert.equal([...world.keys()].filter(k=>!k.includes(',69,')).length,expected.size);
   };
   run(true,false);run(false,true);run(false,false);run(false,false,true);
  }
 }
 assert.equal(JSON.stringify(design),original);
 assert.throws(()=>prepareEducationSite({design,site:tight,rotationDegrees:45}),/INVALID_ROTATION/);
});

test('CLI rotation places a previously captured Qwen design without rewriting it',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mab-rotate-capture-'));
 try{
  const original=fileURLToPath(new URL('../evidence/r125-real-l-corner-20261101/MODEL_RESPONSE_ORIGINAL.txt',import.meta.url));
  const raw=fs.readFileSync(original), priorOut=path.join(root,'source');
  const previous=exportSavedPlan(original,priorOut,'UNVERIFIED_DESIGN',null,true);
  const source=path.join(priorOut,'B143_SOURCE.json');
  const sourceBytes=fs.readFileSync(source);
  const design=JSON.parse(sourceBytes);
  const {report:baseline}=prepareEducationSite({design,verifiedPalette,site:{width:128,height:96,depth:128}});
  const {width,height,depth}=baseline.needed;
  const target=path.join(root,'rotated');
  const result=spawnSync(process.execPath,[fileURL,source,String(depth),String(height),String(width),target,'--rotate=90'],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  const report=JSON.parse(fs.readFileSync(path.join(target,'SITE_FIT.json')));
  assert.equal(report.status,'OFFLINE_CANDIDATE_ONLY');
  assert.equal(report.offlineExport.geometrySha256,previous.geometrySha256);
  assert.equal(report.offlineExport.plannedVoxelCount,previous.plannedVoxelCount);
  assert.equal(report.offlineExport.rotationDegrees,90);
  assert.deepEqual(report.spare,{width:0,height:0,depth:0});
  assert.match(fs.readFileSync(path.join(target,'SITE_FOOTPRINT_PREVIEW.svg'),'utf8'),/rotation 90°/);
  assert.notEqual(fs.readFileSync(path.join(target,'MAKECODE_EDUCATION_UNAPPROVED.ts'),'utf8'),prepareEducationSite({design,verifiedPalette,site:baseline.needed}).code);
  assert.deepEqual(fs.readFileSync(source),sourceBytes);
  assert.deepEqual(fs.readFileSync(original),raw);
  console.log('saved capture dimensions ' + width + 'x' + height + 'x' + depth + ' -> ' + depth + 'x' + height + 'x' + width + '; ' + previous.plannedVoxelCount + ' voxels');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('held orientation exposes an exact plan and four offline elevations without a MakeCode program',()=>{
 const design=structuredClone(SIMPLE_HOUSE);
 design.bounds={width:12,height:12,depth:12};
 design.elements=[
  {id:'floor',shape:'box',mode:'add',material:'stone',origin:[3,2,4],size:[6,1,4]},
  {id:'glass',shape:'box',mode:'add',material:'glass',origin:[7,3,5],size:[1,1,1]},
  {id:'tower',shape:'box',mode:'add',material:'glow',origin:[7,3,6],size:[1,3,1]},
 ];
 const result=prepareEducationSite({design,site:{width:3,height:6,depth:6},rotationDegrees:90,includeSitePreview:true,verifiedPalette});
 assert.equal(result.code,null);
 assert.equal(result.report.status,'HOLD');
 assert.match(result.preview,/data-view="top"/);
 assert.match(result.preview,/data-view="from-south"/);
 assert.match(result.preview,/data-view="from-east"/);
 assert.match(result.preview,/data-view="from-north"/);
 assert.match(result.preview,/data-view="from-west"/);
 assert.match(result.preview,/data-status="hold"/);
 assert.match(result.preview,/Width short by 1 block/);
 assert.match(result.preview,/glow.*mapped block not verified/);
 // In the east-facing panel both accents share the same projected z.
 // The nearer glass occludes only the lower voxel of the glow tower.
 const east=result.preview.split('data-view="from-east"')[1].split('</g>')[0];
 const pathOf=color=>east.match(new RegExp('<path d="([^"]+)" fill="'+color+'"/>'))[1];
 assert.equal(pathOf('#92d8e6'),'M1,2h1v1h-1z');
 assert.doesNotMatch(pathOf('#e78d38'),/M1,2/);
 assert.match(pathOf('#e78d38'),/M1,1/);
 assert.match(pathOf('#e78d38'),/M1,0/);
 assert.deepEqual(result.report.needed,{width:4,height:4,depth:6});
 assert.equal(result.report.worldWrites,0);
 assert.equal(result.report.materialCoverage.geometrySha256,compileDesign(design).geometrySha256);
});

test('interactive sections retain exact rotated air and materials without relying on a facades projection',()=>{
 const design=structuredClone(SIMPLE_HOUSE),scene=compileDesign(design);
 const hold=prepareEducationSite({design,site:{width:11,height:6,depth:7},verifiedPalette,
  rotationDegrees:90,includeSitePreview:true});
 assert.equal(hold.report.status,'HOLD');assert.equal(hold.code,null);
 const html=hold.sections;
 assert.match(html,/保留：施工コード出力なし/);
 assert.match(html,/default-src 'none'/);
 assert.doesNotMatch(html,/<script src|fetch\(|iframe|http[s]?:\/\/(?!www\.w3\.org)/);
 const nodes=new Map();
 const fake=()=>({listeners:{}, attrs:{},value:'',append(){},style:{},
  setAttribute(k,v){this.attrs[k]=v},replaceChildren(){},addEventListener(k,fn){this.listeners[k]=fn}});
 for(const key of ['axis','layer','section','prev','next','position','legend']) nodes.set(key,fake());
 nodes.get('axis').value='y';
 vm.runInNewContext(html.match(/<script>([\s\S]+)<\/script>/)[1],{document:{getElementById:i=>nodes.get(i),createElement:fake,createTextNode:s=>s}});
 const selection=nodes.get('axis'),range=nodes.get('layer'),section=nodes.get('section'),text=nodes.get('position');
 assert.match(text.textContent,/上 \+2/);
 let n=0;
 for(const axis of ['x','y','z']){
  selection.value=axis;selection.listeners.change();
  for(let layer=0;layer<=Number(range.max);layer++){
   range.value=String(layer);range.listeners.input();
   const positioned=scene.primitives.map(([x,y,z,m])=>[
    scene.bounds.maxZ-z,y-scene.bounds.minY,x-scene.bounds.minX,m
   ]);
   const expected=positioned.filter(row=>row[{x:0,y:1,z:2}[axis]]===layer).map(([x,y,z,m])=>
    (axis==='x'?z:x)+','+(axis==='y'?z:hold.report.needed.height-1-y)+','+m).sort();
   const cells=[...section.innerHTML.matchAll(/data-material="(\d+)"[^>]+d="([^"]+)"/g)].flatMap(([,m,path])=>
    [...path.matchAll(/M(\d+),(\d+)h1v1h-1z/g)].map(([,u,v])=>u+','+v+','+m)).sort();
   assert.deepEqual(cells,expected,axis+' '+layer);
   assert.equal(nodes.get('prev').disabled,layer===0);
   assert.equal(nodes.get('next').disabled,layer===Number(range.max));
   n++;
  }
 }
 assert.equal(n,31);
 assert.match(text.textContent,/入力敷地の外/);
 assert.match(text.textContent,/南 \+19/);
 assert.doesNotMatch(section.innerHTML,/data-site="true"/);
});
