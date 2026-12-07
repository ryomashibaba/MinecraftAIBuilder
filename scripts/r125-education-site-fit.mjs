/** Fixed B143 draft -> optional exact offline MakeCode candidate.
 * Dimensions are what the user measured on a copy, never facts about a world.
 * Nothing here contacts Minecraft or approves construction.
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileDesign} from '../source/ai/b143-building-dsl.mjs';
import {exportB143EducationMakeCode,reviewB143EducationMaterials} from '../source/ai/r125-education-makecode-export.mjs';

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
 if(report.status==='HOLD')return {report,code:null};
 let packet;
 try{
  packet=exportB143EducationMakeCode({
   design,scene,verifiedPalette,groundLowestLayer:true,tightVoxelEnvelope:true,columnClearance:true,rotationDegrees,includeSitePreview,verifyInteriorAir:true
  });
 }catch(error){
  const limit=/^R125_EDUCATION_EXPORT_(PILOT_SIZE|VOXEL_LIMIT|TOO_MANY_CUBOIDS|MAKECODE_SOURCE_SIZE)$/.exec(error.message);
  if(!limit)throw error;
  return {report:{...report,status:'HOLD',exportLimit:limit[1]},code:null};
 }
 const {code,topSurface,...metadata}=packet;
 return {report:{...report,offlineExport:metadata},code,...(topSurface?{preview:sitePreview(report,topSurface)}:{})};
}

// Draw the exact uppermost material in each planned column. The image
// includes holes/empty portions and is not a survey of the Minecraft world.
const layoutColors=['#606b75','#e9e6dc','#89949e','#92d8e6','#a97247','#e78d38','#e9c54e'];
function sitePreview({needed:{width,depth},rotationDegrees},topSurface){
 const size=Math.min(14,640/Math.max(width,depth)), w=width*size,h=depth*size;
 const paths=layoutColors.map(()=>[]);
 for(const [x,z,,m] of topSurface)paths[m].push(`M${x},${z}h1v1h-1z`);
 return [
  `<svg xmlns="http://www.w3.org/2000/svg" role="img" viewBox="0 0 ${Math.max(470,w+75)} ${h+129}">`,
  '<title>MAB Education: offline placement preview</title>',
  '<style>text{font:13px system-ui,sans-serif;fill:#172534}</style>',
  `<text x="20" y="21">Minecraft Education | ${width} × ${depth} | rotation ${rotationDegrees}°</text>`,
  '<text x="20" y="42">Draft only. No world survey, no approval.</text>',
  `<g transform="translate(24 62) scale(${size})" shape-rendering="crispEdges">`,
  `<rect width="${width}" height="${depth}" fill="#eef1f2"/>`,
  ...paths.flatMap((segments,m)=>segments.length?[`<path d="${segments.join('')}" fill="${layoutColors[m]}"/>`]:[]),
  '</g>',
  `<rect x="24" y="62" width="${w}" height="${h}" fill="none" stroke="#263647"/>`,
  `<text x="${w+30}" y="74">E →</text>`,
  `<text x="24" y="${h+81}">S ↓</text>`,
  `<text x="24" y="${h+101}">Top-left: anchor +8 east and +8 south.</text>`,
  `<text x="24" y="${h+118}">Blank = outside the planned columns.</text>`,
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
 const {report,code,preview}=prepareEducationSite({design:readBounded(source,512*1024),includeSitePreview:true,
  site:{width:Number(width),height:Number(height),depth:Number(depth)},verifiedPalette:readBounded(profile,16384),rotationDegrees:rotation?Number(rotation.slice(9)):0});
 // Refuse any existing output, including symlinks. Never alter the source.
 fs.mkdirSync(output);
 if(code)fs.writeFileSync(path.join(output,'MAKECODE_EDUCATION_UNAPPROVED.ts'),code,{flag:'wx'});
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
  '基準位置から東に8・南に8の角を起点とし、その下に平坦な支持面が必要です。',
  ...(report.exportLimit?['現行MakeCode出力の上限: '+report.exportLimit]:[]),
  code?'寸法と素材の確認を通過した未承認候補。施工後検査は配置ブロックと対象列の空気を別々に照合します。ワールドの空き・床・復元方法は未確認。':'不足があるため施工用コードを作っていません。',
  '別途承認なしに Minecraft Education で実行しないでください。'];
 fs.writeFileSync(path.join(output,'結果.txt'),lines.join('\n')+'\n',{flag:'wx'});
 console.log(JSON.stringify({status:report.status,worldWrites:0}));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
 main(process.argv.slice(2),process.argv.length-2);
