/** Offline cross-section intent -> fixed B143 terrain. No model, world, fallback,
 * coordinate clipping, prompt changes or overrides of an authored profile. */
import {compileDesign,SCHEMA,MATERIALS} from './b143-building-dsl.mjs';

export const RIBBON_SCHEMA='mab-contour-ribbon-v1';
const fail=reason=>{throw Error('MAB_CONTOUR_RIBBON_'+reason);};
const int=(n,a,b)=>Number.isSafeInteger(n)&&n>=a&&n<=b;
const fields=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&
 Object.keys(o).sort().join(',')===keys.slice().sort().join(',');
const lerp=(a,b,t)=>Math.round(a+(b-a)*t);
const mix=(a,b,t)=>a+(b-a)*t;
const bankFields=['width','rise','brow'];
const stationFields=['at','center','bed','width','left','right'];

// Exact rectangle cover per layer, then merge identical rectangles across Y.
// Try both scan axes; every variant has the same occupied cells and materials.
function pack(columns,w,d,layerMaterials,transpose){
 const boxes=[];
 const U=transpose?d:w,V=transpose?w:d;
 const height=(u,v)=>transpose?columns[u*w+v]:columns[v*w+u];
 let previous=new Map();
 for(let y=0;y<layerMaterials.length;y++){
  const seen=new Uint8Array(U*V),next=new Map();
  for(let v=0;v<V;v++)for(let u=0;u<U;u++){
   if(seen[v*U+u]||height(u,v)<y)continue;
   let du=1,dv=1;
   while(u+du<U&&!seen[v*U+u+du]&&height(u+du,v)>=y)du++;
   expand:while(v+dv<V){
    for(let i=0;i<du;i++)if(seen[(v+dv)*U+u+i]||height(u+i,v+dv)<y)break expand;
    dv++;
   }
   for(let j=0;j<dv;j++)seen.fill(1,(v+j)*U+u,(v+j)*U+u+du);
   const material=layerMaterials[y],key=[u,v,du,dv,material].join('/');
   const old=previous.get(key);
   if(old){old.size[1]++;next.set(key,old);}
   else{
    const b={origin:transpose?[v,y,u]:[u,y,v],size:transpose?[dv,1,du]:[du,1,dv],material};
    boxes.push(b);next.set(key,b);
   }
  }
  previous=next;
 }
 return boxes;
}

// All boxes are disjoint, so packing runs into B143 translation arrays cannot
// change material precedence. Select the longest equally-spaced run first.
function encode(boxes){
 const pool=new Map();
 for(const b of boxes){
  const key=b.material+'/'+b.size.join(',');
  if(!pool.has(key))pool.set(key,new Map());
  pool.get(key).set(b.origin.join(','),b);
 }
 const elements=[];
 for(const same of pool.values()){
  const key=(xyz)=>xyz.join(',');
  for(const [origin,b] of same){
   let best=[origin],offset=null;
   let examined=0;
   for(const other of same.values()){
    if(other===b)continue;
    if(++examined>128)break;
    const delta=other.origin.map((v,i)=>v-b.origin[i]);
    const points=[origin];
    for(let i=1;i<32;i++){
     const next=key(b.origin.map((v,k)=>v+i*delta[k]));
     if(!same.has(next))break;
     points.push(next);
    }
    if(points.length>best.length){best=points;offset=delta;}
   }
   const e={id:'band-'+(elements.length+1),shape:'box',mode:'add',...b};
   if(offset)e.repeat={count:best.length,offset};
   for(const pair of best)same.delete(pair);
   elements.push(e);
  }
 }
 return elements;
}

export function compileContourRibbon(a){
 const required=['schema','id','title','brief','bounds','axis','minWalkWidth','material','stations'];
 const hasLayers=a&&Object.hasOwn(a,'strata');
 if(!fields(a,hasLayers?[...required,'strata']:required)||
    a.schema!==RIBBON_SCHEMA||!fields(a.bounds,['width','height','depth'])||
    !['x','z'].includes(a.axis)||!MATERIALS.includes(a.material))fail('INPUT');
 const {width:w,height:h,depth:d}=a.bounds;
 if(!int(w,8,128)||!int(h,8,96)||!int(d,8,128)||w*h*d>500000)fail('BOUNDS');
 const layerMaterials=Array(h).fill(a.material);
 if(hasLayers){
  if(!Array.isArray(a.strata)||!int(a.strata.length,1,3))fail('STRATA');
  let last=0;
  for(const layer of a.strata){
   if(!fields(layer,['bottom','thickness','material'])||!int(layer.bottom,last,h-1)||
      !int(layer.thickness,1,h-layer.bottom)||!MATERIALS.includes(layer.material)||
      layer.material===a.material)fail('STRATA');
   last=layer.bottom+layer.thickness;
   layerMaterials.fill(layer.material,layer.bottom,last);
  }
 }
 const across=a.axis==='x'?d:w,along=a.axis==='x'?w:d;
 if(!int(a.minWalkWidth,2,12)||!Array.isArray(a.stations)||!int(a.stations.length,2,12))fail('PLAN');
 const bank=b=>fields(b,b&&Object.hasOwn(b,'runout')?[...bankFields,'runout']:bankFields)&&
  int(b.width,1,across)&&int(b.rise,0,h-1)&&int(b.brow,1,99)&&(!Object.hasOwn(b,'runout')||int(b.runout,0,across));
 for(let i=0;i<a.stations.length;i++){
  const s=a.stations[i];
  if(!fields(s,stationFields)||!int(s.at,0,along-1)||(i&&s.at<=a.stations[i-1].at)||
     !int(s.center,0,across-1)||!int(s.bed,0,h-3)||!int(s.width,a.minWalkWidth,across)||
     !bank(s.left)||!bank(s.right))fail('STATION');
 }
 if(a.stations[0].at!==0||a.stations.at(-1).at!==along-1)fail('ENDPOINTS');
 const columns=new Int16Array(w*d).fill(-1),sections=[];
 let cursor=0;
 for(let i=0;i<along;i++){
  if(i>a.stations[cursor+1].at)cursor++;
  const l=a.stations[cursor],r=a.stations[cursor+1],t=(i-l.at)/(r.at-l.at);
  const center=lerp(l.center,r.center,t),bed=lerp(l.bed,r.bed,t),width=lerp(l.width,r.width,t);
  const lo=center-Math.floor((width-1)/2),hi=lo+width-1;
  const interpolateBank=(b,c)=>({width:lerp(b.width,c.width,t),rise:mix(b.rise,c.rise,t),brow:mix(b.brow,c.brow,t)/100,runout:lerp(b.runout??0,c.runout??0,t)});
  const left=interpolateBank(l.left,r.left),right=interpolateBank(l.right,r.right);
  if(lo-left.width-left.runout<0||hi+right.width+right.runout>=across||bed+Math.round(Math.max(left.rise,right.rise))>=h)fail('SITE_EXTENT');
  const p=sections.at(-1);
  if(p&&(Math.abs(p.bed-bed)>1||
     Math.min(p.hi,hi)-Math.max(p.lo,lo)+1<a.minWalkWidth))fail('WALK_CONTINUITY');
  sections.push({at:i,lo,hi,bed});
  for(let j=lo-left.width-left.runout;j<=hi+right.width+right.runout;j++){
   const b=j<lo?left:right,dist=j<lo?lo-j:j>hi?j-hi:0;
   const u=dist/b.width;
   // At the authored brow, reach half of the relief. Interpolating the
   // brow continuously lets one bank vary from bluff to laid-back talus.
   const norm=u>1?1-(dist-b.width)/b.runout:
    u<=b.brow?u/(2*b.brow):0.5+0.5*(u-b.brow)/(1-b.brow);
   const y=bed+Math.round(norm*b.rise),x=a.axis==='x'?i:j,z=a.axis==='x'?j:i;
   columns[z*w+x]=y;
  }
 }
 // The authored geometry is not simplified on overflow. Try both exact covers.
 const encodeColumns=transpose=>encode(pack(columns,w,d,layerMaterials,transpose));
 const aBoxes=encodeColumns(false),bBoxes=encodeColumns(true);
 const elements=aBoxes.length<=bBoxes.length?aBoxes:bBoxes;
 if(elements.length>160)fail('B143_ELEMENT_BUDGET_'+elements.length);
 const design={schema:SCHEMA,id:a.id,title:a.title,brief:a.brief,bounds:{...a.bounds},elements,designOnly:true};
 const scene=compileDesign(design);
 // Prove the fixed compiler covered exactly the authored stratified volume,
 // not merely the expected top height or a matching block count.
 const expected=columns.reduce((n,height)=>n+height+1,0);
 if(scene.primitives.length!==expected||scene.primitives.some(([x,y,z,m])=>y>columns[z*w+x]||MATERIALS[m]!==layerMaterials[y]))
  fail('B143_VOXEL_MISMATCH');
 return {design,scene,sections,heights:[...columns],offlineOnly:true};
}
