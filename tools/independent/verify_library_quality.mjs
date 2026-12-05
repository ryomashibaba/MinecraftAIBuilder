import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const [root,fixed,out]=process.argv.slice(2);
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(sha(fs.readFileSync(fixed)),'477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d');
const {compileDesign}=await import(pathToFileURL(fixed));
const {assessGeometry}=await import(pathToFileURL(path.join(root,'graph-aperture-2214/route-review.mjs')));
const results=[];
for(const name of ['baseline','canopy','civic']){
 const dir=path.join(out,name), read=f=>JSON.parse(fs.readFileSync(path.join(dir,f)));
 const design=read('authored.json'), report=read('report.json'), source=read('source.json'), scene=compileDesign(source);
 assert.equal(scene.geometrySha256,report.geometrySha256);
 const markers=report.route.landmarks;
 const selected=[markers[0],markers[3],markers[6],markers[9],markers.at(-1)];
 const route=assessGeometry(scene.primitives,selected,source.bounds);
 assert.equal(route.route,'connected-markers');assert.equal(route.floating,0);
 const cells=new Map(scene.primitives.map(([x,y,z,m])=>[[x,y,z].join(','),m]));
 const get=(x,y,z)=>cells.get([x,y,z].join(','));
 const glazing=[];
 for(const [room,face,pct,width,sill,height,material] of design.facade){
  if(material!=='glass')continue;
  const [o,size]=design.design.rooms[room],a=face.endsWith('x')?0:2,c=2-a;
  const sign=face.startsWith('+')?1:-1, pos=[...o];
  pos[a]+=sign===1?size[a]-1:0;pos[c]+=1+Math.round((size[c]-2-width)*pct/100);pos[1]+=sill;
  let visible=0,intact=0;
  for(let i=0;i<width;i++)for(let j=0;j<height;j++){
   const p=[...pos];p[c]+=i;p[1]+=j;
   if(get(...p)!==3)continue;
   intact++;
   const q=[...p],r=[...p];q[a]+=sign;r[a]-=sign;
   if(get(...q)===undefined&&get(...r)===undefined)visible++;
  }
  glazing.push({room,face,sill,declared:width*height,intact,openBothSides:visible});
 }
 const total=key=>glazing.reduce((n,x)=>n+x[key],0);
 const result={name,fullRoute:route.route,declaredGlass:total('declared'),actualGlass:total('intact'),glassWithAdjacentAirOnBothSides:total('openBothSides'),glazing};
 results.push(result);console.log(JSON.stringify(result));
}
fs.writeFileSync(path.join(out,'facade-route-check.json'),JSON.stringify(results,null,2),{flag:'wx'});
