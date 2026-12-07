/** Inspect exact, rotated placement layers offline; never export or touch a world. */
import {MATERIALS} from '../source/ai/b143-building-dsl.mjs';
import {rotateB143Placement} from '../source/ai/r125-education-makecode-export.mjs';

const colors = ['#606b75','#e9e6dc','#89949e','#92d8e6','#a97247','#e78d38','#e9c54e'];

// The returned page contains no source titles, descriptions or arbitrary markup.
// All embedded data is numeric, fixed labels, or fixed B143 material identifiers.
export function renderEducationSections(report, site, {bounds,primitives}) {
 const {needed,originalNeeded,rotationDegrees,status}=report;
 const voxels=primitives.map(([sx,sy,sz,material])=>{
  const [x,z]=rotateB143Placement(sx-bounds.minX,sz-bounds.minZ,originalNeeded.width,originalNeeded.depth,rotationDegrees);
  return [x,sy-bounds.minY,z,material];
 });
 const design={size:[needed.width,needed.height,needed.depth],site:[site.width,site.height,site.depth],rotationDegrees,voxels,
  colors,materials:MATERIALS,
  unverified:report.materialCoverage.unverifiedMaterials.map(({material})=>MATERIALS.indexOf(material))};
 return `<!doctype html>
<html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>MAB | 施工前の断面レビュー</title>
<style>
:root{color-scheme:light;font:16px/1.55 system-ui,sans-serif;color:#172534;background:#edf3f4}
main{box-sizing:border-box;max-width:1050px;margin:0 auto;padding:24px}
h1{font-size:1.65rem;margin:.3em 0} p{margin:.45em 0} small{color:#374151}
.card{margin-top:16px;background:white;border:1px solid #b7c7cf;border-radius:12px;padding:16px}
.controls{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
input,select,button{font:inherit} input{min-width:145px;flex:auto}
svg{display:block;width:100%;height:min(60vh,620px);min-height:230px;margin-top:8px}
#legend{display:flex;gap:8px 15px;flex-wrap:wrap} #legend span{white-space:nowrap}
i{display:inline-block;width:.9em;height:.9em;margin-right:.3em;border:1px solid #465566;vertical-align:middle}
.hold{color:#a22517;font-weight:700}
</style>
<main>
<h1>施工前の断面レビュー</h1>
<p class="${status==='HOLD'?'hold':'draft'}">${status==='HOLD'?'保留：施工コード出力なし':'寸法・素材のオフライン確認用。施工は未承認です。'}</p>
<small>設計を切った断面です。Minecraftの現地計測や、通行可能性・施工結果の確認ではありません。</small>
<div class="card">
<div class="controls"><label>切る方向
<select id="axis"><option value="y">水平（各階の見取り）</option><option value="z">南北方向に移動（東西の縦断面）</option><option value="x">東西方向に移動（南北の縦断面）</option></select></label>
<button id="prev" type="button" aria-label="前の断面">−</button>
<input id="layer" type="range" min="0" aria-label="断面の位置">
<button id="next" type="button" aria-label="次の断面">＋</button></div>
<p id="position" role="status"></p>
<svg id="section" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="設計の材料別断面"></svg>
<div id="legend"></div>
<p><small>白地はこの断面の設計上の空き。赤枠は入力した敷地の範囲（設計より狭い場合）。座標の目安は基準から東に8、南に8を起点とします。</small></p>
</div>
</main>
<script>
const data=${JSON.stringify(design)};
(${runEducationSections.toString()})(data);
</script>
</html>\n`;
}

function runEducationSections(data) {
 const axes={x:0,y:1,z:2};
 const headings={x:'東',y:'上',z:'南'};
 const labels={x:'右＝南、上＝高い',y:'右＝東、下＝南',z:'右＝東、上＝高い'};
 const node=id=>document.getElementById(id);
 const select=node('axis'), range=node('layer'), svg=node('section'), previous=node('prev'), next=node('next');
 const buckets=data.size.map(n=>Array.from({length:n},()=>[]));
 for(const cell of data.voxels) for(let a=0;a<3;a++) buckets[a][cell[a]].push(cell);
 const selected=[Math.floor(data.size[0]/2),Math.min(2,data.size[1]-1),Math.floor(data.size[2]/2)];
 function draw(){
  const axis=select.value, a=axes[axis], layer=Number(range.value);
  if(!Number.isInteger(layer)||layer<0||layer>=data.size[a]) return;
  selected[a]=layer;
  const horizontal=axis==='x'?2:0, vertical=axis==='y'?2:1;
  const width=data.size[horizontal],height=data.size[vertical];
  const sx=Math.min(width,data.site[horizontal]),sy=Math.min(height,data.site[vertical]);
  const paths=data.colors.map(()=>[]);
  const cells=buckets[a][layer];
  for(const row of cells){
   const u=row[horizontal], v=axis==='y'?row[vertical]:height-1-row[vertical];
   paths[row[3]].push('M'+u+','+v+'h1v1h-1z');
  }
  svg.setAttribute('viewBox','-1 -1 '+(width+2)+' '+(height+2));
  svg.setAttribute('aria-label',labels[axis]+'、'+cells.length+'ブロック');
  const short=sx<width||sy<height;
  const outside=layer>=data.site[a];
  const site=outside?'':short?`<rect data-site="true" x="0" y="${axis==='y'?0:height-sy}" width="${sx}" height="${sy}" fill="none" stroke="#a22517" stroke-width=".25" stroke-dasharray=".6 .4"/>`:'';
  svg.innerHTML=`<g shape-rendering="crispEdges"><rect width="${width}" height="${height}" fill="#fff" stroke="#52657a" stroke-width=".12"/>`+
   paths.map((parts,i)=>parts.length?`<path data-material="${i}" fill="${data.colors[i]}" d="${parts.join('')}"/>`:'').join('')+site+'</g>';
  node('position').textContent=headings[axis]+' +'+(layer+(axis==='y'?0:8))+
   '（設計内 '+(layer+1)+' / '+data.size[a]+'） | '+labels[axis]+' | '+cells.length+'ブロック | '+data.rotationDegrees+'°'+
   (outside?' | この断面は入力敷地の外です':'');
  node('legend').replaceChildren(...paths.flatMap((parts,i)=>{
   if(!parts.length)return [];
   const swatch=document.createElement('span'), square=document.createElement('i');
   square.style.background=data.colors[i];
   swatch.append(square, document.createTextNode(data.materials[i]+(data.unverified.includes(i)?'（施工素材未確認）':'')));
   return [swatch];
  }));
  previous.disabled=layer===0;next.disabled=layer===data.size[a]-1;
 }
 function changeAxis(){
  const a=axes[select.value];
  range.max=String(data.size[a]-1);
  range.value=String(selected[a]);
  draw();
 }
 function move(delta){range.value=String(Number(range.value)+delta);draw();}
 range.addEventListener('input',draw);
 select.addEventListener('change',changeAxis);
 previous.addEventListener('click',()=>move(-1));
 next.addEventListener('click',()=>move(1));
 changeAxis();
}
