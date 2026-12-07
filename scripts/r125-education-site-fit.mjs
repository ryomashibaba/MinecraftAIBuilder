/** Fixed B143 draft -> optional exact offline MakeCode candidate.
 * Dimensions are what the user measured on a copy, never facts about a world.
 * Nothing here contacts Minecraft or approves construction.
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileDesign,MATERIALS} from '../source/ai/b143-building-dsl.mjs';
import {exportB143EducationMakeCode,reviewB143EducationMaterials,rotateB143Placement} from '../source/ai/r125-education-makecode-export.mjs';

import {renderEducationSections} from './r125-education-site-sections.mjs';

const axes=['width','height','depth'];
const valid=v=>Number.isSafeInteger(v)&&v>0&&v<=2048;
export function prepareEducationSite({design,site,verifiedPalette=null,rotationDegrees=0,includeSitePreview=false}={}){
 if(!site||typeof site!=='object'||Object.keys(site).sort().join(',')!=='depth,height,width'||!axes.every(a=>valid(site[a])))
  throw Error('R125_EDUCATION_SITE_INVALID_DIMENSIONS');
 if(![0,90,180,270].includes(rotationDegrees))throw Error('R125_EDUCATION_SITE_INVALID_ROTATION');
 const scene=compileDesign(design);
 const b=scene.bounds;
 const originalNeeded={width:b.maxX-b.minX+1,height:b.maxY-b.minY+1,depth:b.maxZ-b.minZ+1};
 const sideways=rotationDegrees===90||rotationDegrees===270;
 const needed=sideways?{width:originalNeeded.depth,height:originalNeeded.height,depth:originalNeeded.width}:originalNeeded;
 const alternate=sideways?originalNeeded:{width:originalNeeded.depth,height:originalNeeded.height,depth:originalNeeded.width};
 const alternateRotationDegrees=(rotationDegrees+90)%360;
 const spare=Object.fromEntries(axes.map(a=>[a,site[a]-needed[a]]));
 const blockers=axes.filter(a=>spare[a]<0).map(a=>({axis:a,shortBy:-spare[a]}));
 const coverage=reviewB143EducationMaterials({design,scene,verifiedPalette});
 const report={schema:'r125-education-site-fit-v1',
  status:blockers.length||coverage.missingCells?'HOLD':'OFFLINE_CANDIDATE_ONLY',
  needed,spare,dimensionBlockers:blockers,materialCoverage:coverage,rotationDegrees,originalNeeded,
  alternate:{rotationDegrees:alternateRotationDegrees,needed:alternate,fitsDimensions:axes.every(a=>site[a]>=alternate[a])},
  siteDimensionsAreUserInput:true,siteMinimumCornerOffsetFromAnchor:[8,0,8],
  flatSupportRequiredBelowOccupiedColumns:true,
  worldIdentityVerified:false,worldContacts:0,worldWrites:0,
  constructionApproved:false};
 const render=next=>includeSitePreview?{preview:sitePreview(next,site,scene),sections:renderEducationSections(next,site,scene)}:{};
 if(report.status==='HOLD')return {report,code:null,...render(report)};
 let packet;
 try{
  packet=exportB143EducationMakeCode({
   design,scene,verifiedPalette,groundLowestLayer:true,tightVoxelEnvelope:true,columnClearance:true,rotationDegrees,verifyInteriorAir:true
  });
 }catch(error){
  const limit=/^R125_EDUCATION_EXPORT_(PILOT_SIZE|VOXEL_LIMIT|TOO_MANY_CUBOIDS|MAKECODE_SOURCE_SIZE)$/.exec(error.message);
  if(!limit)throw error;
  const held={...report,status:'HOLD',exportLimit:limit[1]};
  return {report:held,code:null,...render(held)};
 }
 const {code,...metadata}=packet;
 return {report:{...report,offlineExport:metadata},code,...render(report)};
}

// Orthographic material views share the actual exporter coordinate convention.
// A blocked site still gets a geometry preview, never executable output.
const layoutColors=['#606b75','#e9e6dc','#89949e','#92d8e6','#a97247','#e78d38','#e9c54e'];
function sitePreview(report,site,{bounds,primitives}){
 const {needed:{width,height,depth},rotationDegrees,originalNeeded,dimensionBlockers,materialCoverage,status}=report;
 const layers=Object.fromEntries(['top','from-south','from-east','from-north','from-west'].map(key=>[key,new Map()]));
 const put=(layer,u,v,h,m)=>{
  const k=u+','+v, previous=layer.get(k);
  if(!previous||h>previous.h)layer.set(k,{u,v,h,m});
 };
 for(const [sx,sy,sz,m] of primitives){
  const [x,z]=rotateB143Placement(sx-bounds.minX,sz-bounds.minZ,originalNeeded.width,originalNeeded.depth,rotationDegrees);
  const y=sy-bounds.minY;
  put(layers.top,x,z,y,m);
  put(layers['from-south'],x,height-1-y,z,m);
  put(layers['from-east'],depth-1-z,height-1-y,x,m);
  put(layers['from-north'],width-1-x,height-1-y,-z,m);
  put(layers['from-west'],z,height-1-y,-x,m);
 }
 const size=Math.min(14,520/Math.max(width,height,depth));
 const panel=(name,label,cols,rows,left,top)=>{
  const paths=layoutColors.map(()=>[]);
  for(const {u,v,m} of layers[name].values())paths[m].push(`M${u},${v}h1v1h-1z`);
  const visibleWidth=Math.min(cols,name==='from-east'||name==='from-west'?site.depth:site.width);
  const visibleHeight=Math.min(rows,name==='top'?site.depth:site.height);
  const flip=name==='from-north'||name==='from-east';
  const overlay=visibleWidth<cols||visibleHeight<rows?
   `<rect data-site-extent="true" x="${flip?cols-visibleWidth:0}" y="${name==='top'?0:rows-visibleHeight}" width="${visibleWidth}" height="${visibleHeight}" fill="none" stroke="#b42318" stroke-width="0.35" stroke-dasharray="1 0.6"/>`:'';
  return [`<g data-view="${name}" transform="translate(${left} ${top})">`,
   `<text y="-8">${label} | ${cols} × ${rows}</text>`,
   `<g transform="scale(${size})" shape-rendering="crispEdges">`,
   `<rect width="${cols}" height="${rows}" fill="#eef1f2" stroke="#263647" stroke-width="0.12"/>`,
   ...paths.flatMap((segments,m)=>segments.length?[`<path d="${segments.join('')}" fill="${layoutColors[m]}"/>`]:[]),overlay,'</g>','</g>'];
 };
 const yTop=102,ySide=yTop+depth*size+48,yBack=ySide+height*size+42,yNotes=yBack+height*size+36;
 const axisLabel={width:'Width',height:'Height',depth:'Depth'};
 const notes=[
  'Top-left of the plan is 8 blocks east and 8 south of the anchor.',
  ...dimensionBlockers.map(({axis,shortBy})=>axisLabel[axis]+' short by '+shortBy+' block'+(shortBy===1?'':'s')+' / 入力寸法不足'),
  ...(dimensionBlockers.length?['Red dashed line: entered site limits / 入力した敷地の範囲']:[]),
  ...materialCoverage.unverifiedMaterials.map(({material})=>material+': mapped block not verified / 施工素材は未確認'),
  ...(report.exportLimit?['MakeCode limit: '+report.exportLimit]:[]),
  'Blank cells are not part of the projected design. Exterior views do not verify interior access.',
 ];
 const present=new Set(primitives.map(p=>p[3]));
 const legend=MATERIALS.map((name,m)=>({name,m})).filter(x=>present.has(x.m));
 const svgWidth=Math.max(820,(width+depth)*size+95);
 return [
  `<svg xmlns="http://www.w3.org/2000/svg" role="img" data-status="${status==='HOLD'?'hold':'draft'}" viewBox="0 0 ${svgWidth} ${yNotes+notes.length*22+58}">`,
  '<title>MAB Education: offline placement preview</title>',
  '<style>text{font:13px system-ui,sans-serif;fill:#172534}</style>',
  '<rect width="100%" height="100%" fill="#fff"/>',
  `<text x="20" y="25">Minecraft Education | ${width} × ${height} × ${depth} | rotation ${rotationDegrees}°</text>`,
  '<text x="20" y="48">Draft only. No world survey, no approval. / オフラインの未承認案</text>',
  `<text x="20" y="70">${status==='HOLD'?'HOLD: MakeCode not exported / 施工コード出力なし':'Geometry preview only / 形状見本'}</text>`,
  ...panel('top','真上 (right = E, down = S)',width,depth,24,yTop),
  ...panel('from-south','南から (right = E)',width,height,24,ySide),
  ...panel('from-east','東から (right = N)',depth,height,64+width*size,ySide),
  ...panel('from-north','北から (right = W)',width,height,24,yBack),
  ...panel('from-west','西から (right = S)',depth,height,64+width*size,yBack),
  ...notes.map((note,i)=>`<text x="20" y="${yNotes+i*22}">${note}</text>`),
  ...legend.flatMap(({name,m},i)=>[
   `<rect x="${24+i*106}" y="${yNotes+notes.length*22+9}" width="13" height="13" fill="${layoutColors[m]}"/>`,
   `<text x="${44+i*106}" y="${yNotes+notes.length*22+21}">${name}</text>`]),
  '</svg>',''
 ].join('\n');
}

function readBounded(filename,limit){
 const stat=fs.lstatSync(filename);
 if(!stat.isFile()||stat.size<1||stat.size>limit)throw Error('R125_EDUCATION_SITE_INVALID_INPUT');
 const raw=fs.readFileSync(filename);
 if(raw.length>limit)throw Error('R125_EDUCATION_SITE_INVALID_INPUT');
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
}
function main([source,width,height,depth,output,rotation],length){
 if(![5,6].includes(length)||![width,height,depth].every(x=>/^[1-9][0-9]{0,3}$/.test(x))||
    (rotation!==undefined&&!/^--rotate=(0|90|180|270)$/.test(rotation)))
  throw Error('Usage: node scripts/r125-education-site-fit.mjs DESIGN.json WIDTH HEIGHT DEPTH NEW_OUTPUT_DIRECTORY [--rotate=0|90|180|270]');
 const profile=new URL('../configs/r125-education-verified-palette-v26.33.json',import.meta.url);
 const {report,code,preview,sections}=prepareEducationSite({design:readBounded(source,512*1024),includeSitePreview:true,
  site:{width:Number(width),height:Number(height),depth:Number(depth)},verifiedPalette:readBounded(profile,16384),rotationDegrees:rotation?Number(rotation.slice(9)):0});
 // Refuse any existing output, including symlinks. Never alter the source.
 fs.mkdirSync(output);
 if(code)fs.writeFileSync(path.join(output,'MAKECODE_EDUCATION_UNAPPROVED.ts'),code,{flag:'wx'});
 if(sections)fs.writeFileSync(path.join(output,'SITE_SECTIONS.html'),sections,{flag:'wx'});
 if(preview)fs.writeFileSync(path.join(output,'SITE_FOOTPRINT_PREVIEW.svg'),preview,{flag:'wx'});
 fs.writeFileSync(path.join(output,'SITE_FIT.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 const count=report.materialCoverage;
 const lines=['Minecraft Education 施工前のオフライン確認（実施工なし）',
  '向き: 真上から時計回り '+report.rotationDegrees+'°（幅=東西・奥行=南北）',
  '必要な横×高さ×奥行: '+axes.map(a=>report.needed[a]).join('×'),
  ...(report.dimensionBlockers.length&&report.alternate.fitsDimensions?
   ['寸法のみなら '+report.alternate.rotationDegrees+'° で収まります。自動回転はしていません。'] : []),
  '入力した寸法との差: '+axes.map(a=>report.spare[a]).join(' / '),
  '素材確認済みセル: '+count.verifiedCells+' / '+count.totalCells,
  ...count.unverifiedMaterials.map(m=>m.material+' '+m.plannedCount+'セルは未確認。候補名: '+m.suggestedBlockName),
  'SITE_SECTIONS.html をブラウザーで開くと、設計を各階・東西・南北の断面で確認できます。',
  '基準位置から東に8・南に8の角を起点とし、その下に平坦な支持面が必要です。',
  ...(report.exportLimit?['現行MakeCode出力の上限: '+report.exportLimit]:[]),
  code?'寸法と素材の確認を通過した未承認候補。施工後検査は配置ブロックと対象列の空気を別々に照合します。ワールドの空き・床・復元方法は未確認。':'不足があるため施工用コードを作っていません。',
  '別途承認なしに Minecraft Education で実行しないでください。'];
 fs.writeFileSync(path.join(output,'結果.txt'),lines.join('\n')+'\n',{flag:'wx'});
 console.log(JSON.stringify({status:report.status,worldWrites:0}));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
 main(process.argv.slice(2),process.argv.length-2);
