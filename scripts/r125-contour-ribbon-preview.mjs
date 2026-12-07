/** Compile authored stations and save an offline fixed-B143 3D review gallery. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileContourRibbon} from '../source/ai/r125-contour-ribbon.mjs';
import {compileB143Gallery,renderB143Html} from './b143-gallery-core.mjs';

const template=new URL('../source/ai/b143-viewer-template.html',import.meta.url);
const pretty=x=>JSON.stringify(x,null,2)+'\n';
export function previewContourRibbon({inputs,out}){
 if(!Array.isArray(inputs)||!inputs.length||inputs.length>4||typeof out!=='string')
  throw Error('MAB_CONTOUR_RIBBON_PREVIEW_ARGS');
 const results=inputs.map(compileContourRibbon);
 const html=renderB143Html(compileB143Gallery(results.map(x=>x.design)),fs.readFileSync(template,'utf8'));
 const reviews=results.map(({design,scene,sections})=>({
  id:design.id,elements:design.elements.length,cells:scene.primitives.length,
  sourceSha256:scene.sourceSha256,geometrySha256:scene.geometrySha256,sections
 }));
 // Never replace a saved work. Outputs have neither construction code nor
 // the ability to claim model provenance or user approval.
 fs.mkdirSync(out);
 fs.writeFileSync(path.join(out,'CONTOUR_REVIEW.html'),html,{flag:'wx'});
 fs.writeFileSync(path.join(out,'REVIEW.json'),pretty({
  status:'OFFLINE_AUTHOR_INTENT_PREVIEW',genuineGenerationVerified:false,
  worldContacts:0,worldWrites:0,constructionApproved:false,designs:reviews
 }),{flag:'wx'});
 for(const {design} of results)
  fs.writeFileSync(path.join(out,design.id+'.b143.json'),pretty(design),{flag:'wx'});
 return reviews;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [out,...files]=process.argv.slice(2);
 if(!files.length||files.length>4||!out)throw Error('Usage: node scripts/r125-contour-ribbon-preview.mjs NEW_DIRECTORY intent.json [comparison.json]');
 previewContourRibbon({inputs:files.map(p=>JSON.parse(fs.readFileSync(p,'utf8'))),out});
}
