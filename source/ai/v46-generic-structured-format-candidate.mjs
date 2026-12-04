import {createHash} from 'node:crypto';
import {SCHEMA,MATERIALS} from './b143-building-dsl.mjs';
import {effectiveB143Bounds} from './b198g-local-model-adapter.mjs';
import {prepareGenericReviewRequest} from './v46-generic-review.mjs';

const B143_MAX_BOUNDS_VOLUME=500000;
const integer=(minimum,maximum)=>({type:'integer',minimum,maximum});
const values=(...valid)=>({enum:valid});
const text=(minLength,maxLength,pattern)=>({type:'string',minLength,maxLength,...(pattern?{pattern}:{})});
const array=(items,minItems,maxItems)=>({type:'array',items,minItems,maxItems});
const tuple=items=>({type:'array',prefixItems:items,minItems:3,maxItems:3});
const point=(caps,margin)=>tuple(caps.map((n,i)=>{
 const [before,after]=margin(i);
 return integer(before,n-1-after);
}));
const object=(properties,optional=[])=>({type:'object',properties,
 required:Object.keys(properties).filter(key=>!optional.includes(key)),additionalProperties:false});

// llama.cpp derives nested rule names from the containing schema path. Use
// shallow local refs for the large unions and share identical field rules.
// Keep every alternative's property order and required keys intact: the
// converter emits ordered object syntax even though JSON Schema does not.
function compactAlternatives(variants,repeats,bounds){
 const definitions={};
 const alternatives=[...variants,...Object.values(repeats).flatMap(rule=>rule.anyOf),...(bounds.anyOf??[])];
 const refTo=(key,value)=>{
  definitions[key]=value;
  return {$ref:'#/$defs/'+key};
 };
 const keys=new Map();
 // Short integer literals are smaller inline than converter ref aliases.
 // Frequently repeated shape names benefit from the same factoring as enum sets.
 const factoredKey=field=>
  field.type==='array'||field.type==='string'||
   (field.type==='integer'&&(field.minimum<=-10||field.maximum>=10))||
   field.enum?.length>1||(typeof field.enum?.[0]==='string'&&field.enum[0].length>=5)||
   field.anyOf ? JSON.stringify(field) : null;
 // Intern sub-rules as well as whole tuple/union rules. Children strictly
 // descend in the schema tree, so local references cannot introduce cycles.
 const visit=(field,fn)=>{
  let out=field;
  for(const key of ['anyOf','prefixItems'])if(field[key])out={...out,[key]:field[key].map(fn)};
  return out;
 };
 const count=field=>{
  const key=factoredKey(field);
  if(key!==null)keys.set(key,(keys.get(key)??0)+1);
  visit(field,count);
 };
 for(const {properties} of alternatives)Object.values(properties).forEach(count);
 const shared=new Map();
 const factor=field=>{
  const signature=factoredKey(field);
  if((keys.get(signature)??0)<2)return visit(field,factor);
  if(!shared.has(signature)){
   const value=visit(field,factor);
   shared.set(signature,refTo('f'+shared.size,value));
  }
  return shared.get(signature);
 };
 const forms=new Map();
 const compact=(branch,index)=>{
  const signature=JSON.stringify(branch);
  if(forms.has(signature))return forms.get(signature);
  const properties=Object.fromEntries(Object.entries(branch.properties).map(([key,field])=>[key,factor(field)]));
  const rule=refTo('e'+index.toString(36),{...branch,properties});
  forms.set(signature,rule);
  return rule;
 };
 const compactVariants=variants.map(compact);
 let index=variants.length;
 for(const [name,rule] of Object.entries(repeats))
  definitions[name]={anyOf:rule.anyOf.map(branch=>compact(branch,index++))};
 // Converter emits aliases for every union member. Inlining this union
 // gives each alias a long "design-elements-item-N" path, even though
 // the individual element rules have short local names.
 definitions.elements={anyOf:compactVariants};
 if(bounds.anyOf){
  definitions.bounds={anyOf:bounds.anyOf.map(branch=>compact(branch,index++))};
 }

 // llama.cpp repeats each $defs name in all rules under that schema.
 // Give the busiest definitions the shortest collision-free names. This
 // changes references only, not property order or the admitted JSON.
 const weight=new Map(Object.keys(definitions).map(key=>[key,1]));
 const score=node=>{
  if(!node||typeof node!=='object')return 0;
  if(node.$ref){
   const key=node.$ref.slice('#/$defs/'.length);
   weight.set(key,(weight.get(key)??0)+1);
   return 1;
  }
  if(node.properties)return 2+Object.values(node.properties).reduce((sum,field)=>sum+4+score(field),0);
  return 1+(node.anyOf??node.prefixItems??[]).reduce((sum,child)=>sum+2+score(child),0);
 };
 for(const [key,value] of Object.entries(definitions))weight.set(key,(weight.get(key)??0)+score(value));
 const alphabet='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
 const compactKey=index=>{
  let key='';
  for(let i=index+1;i>0;i=Math.floor((i-1)/alphabet.length))
   key=alphabet[(i-1)%alphabet.length]+key;
  return key;
 };
 const renames=new Map([...weight].sort((a,b)=>b[1]-a[1]).map(([key],i)=>[key,compactKey(i)]));
 const rewire=node=>{
  if(!node||typeof node!=='object')return node;
  if(Array.isArray(node))return node.map(rewire);
  if(node.$ref)return {$ref:'#/$defs/'+renames.get(node.$ref.slice('#/$defs/'.length))};
  return Object.fromEntries(Object.entries(node).map(([key,value])=>[key,rewire(value)]));
 };
 return {elementVariants:rewire({$ref:'#/$defs/elements'}),
  bounds:bounds.anyOf?rewire({$ref:'#/$defs/bounds'}):bounds,definitions:Object.fromEntries(
  Object.entries(definitions).map(([key,value])=>[renames.get(key),rewire(value)]))};
}


function structuredBounds(caps,fixed) {
 const [w,h,d]=caps;
 const branch=(minW,maxW,minH,maxH,minD,maxD)=>object({
  width:integer(minW,maxW),height:integer(minH,maxH),depth:integer(minD,maxD)
 });
 if(fixed)return branch(w,w,h,h,d,d);
 const volume=B143_MAX_BOUNDS_VOLUME;
 if(w*h*d<=volume)return branch(8,w,8,h,8,d);
 // Every width/height bucket uses its *minimum* area to derive the
 // necessary ceiling for depth, never dropping a compiler-valid design.
 // Coarse tiers keep llama.cpp expansion below the offline grammar budget.
 const widths=[...new Set([60,72,96,w].map(v=>Math.min(v,w)))];
 const heights=[...new Set([48,72,h].map(v=>Math.min(v,h)))];
 const variants=[];
 let minW=8;
 for(const maxW of widths){
  let minH=8;
  let prior=null;
  for(const maxH of heights){
   const maxD=Math.min(d,Math.floor(volume/(minW*minH)));
   if(prior?.maxD===maxD)prior.maxH=maxH;
   else {
    prior={minW,maxW,minH,maxH,maxD};
    variants.push(prior);
   }
   minH=maxH+1;
  }
  minW=maxW+1;
 }
 return {anyOf:variants.map(({minW,maxW,minH,maxH,maxD})=>branch(minW,maxW,minH,maxH,8,maxD))};
}

// Repetitions are translations, so even a one-cell element needs the last
// origin to be at most cap-1 cells from the first. Group adjacent counts
// with identical limits, and require the first nonzero offset on one axis.
// This is a necessary bound only; B143 still checks the full shape/position.
function repeatWithin(caps){
 const groups=new Map();
 for(let count=2;count<=32;count++){
  const limits=caps.map(n=>Math.floor((n-1)/(count-1)));
  if(!limits.some(Boolean))break;
  const key=limits.join(',');
  if(groups.has(key))groups.get(key).last=count;
  else groups.set(key,{limits,first:count,last:count});
 }
 return {anyOf:[...groups.values()].map(({limits,first,last})=>{
  const directions=limits.flatMap((limit,axis)=>limit===0?[]:[tuple(
   limits.map((n,i)=>i<axis||n===0?values(0):i===axis
    ?{anyOf:[integer(-n,-1),integer(1,n)]}:integer(-n,n))
  )]);
  return object({count:first===last?values(first):integer(first,last),
    offset:directions.length===1?directions[0]:{anyOf:directions}});
 })};
}

// Flat discriminated variants avoid conditional subschemas.
export function genericB143ResponseSchema(boundsLimit,{revisionId=null,fixedBounds=null}={}){
 const requested=effectiveB143Bounds(boundsLimit);
 if(revisionId!==null&&(typeof revisionId!=='string'||!/^[a-z][a-z0-9-]{2,47}$/.test(revisionId)))
  throw Error('GENERIC_FORMAT_REVISION_ID_INVALID');
 if(fixedBounds!==null&&(revisionId===null||!fixedBounds||typeof fixedBounds!=='object'||
    Object.keys(fixedBounds).length!==3||!Object.keys(requested).every(k=>
      Object.hasOwn(fixedBounds,k)&&Number.isSafeInteger(fixedBounds[k])&&fixedBounds[k]>=8&&fixedBounds[k]<=requested[k])||
    fixedBounds.width*fixedBounds.height*fixedBounds.depth>B143_MAX_BOUNDS_VOLUME))
  throw Error('GENERIC_FORMAT_REVISION_BOUNDS_INVALID');
 const {width,height,depth}=fixedBounds??requested;
 const caps=[width,height,depth];
 const axes=['x','y','z'];
 const origin=point(caps,()=>[0,0]);
 const forms=[
  ['box',{origin,size:tuple(caps.map(n=>integer(1,n)))},0],
  ['ellipsoid',{center:point(caps,()=>[1,1]),radii:tuple(caps.map(n=>integer(1,Math.floor((n-1)/2))))},0]
 ];
 // A positive shell needs a strictly larger solid cross-section. Keep
 // omission/zero in the ordinary branch and share the same source shape.
 // Minimum-size margins reject coordinates that cannot fit even the smallest
 // solid of the selected shell; B143 still checks the concrete tuple.
 const hollow=[];
 const minCap=Math.min(...caps);
 for(let shell=1;shell<=4;shell++){
  const diameter=2*shell+1,radius=shell+1;
  if(diameter<=minCap)hollow.push(['box',{
   origin:point(caps,()=>[0,diameter-1]),size:tuple(caps.map(n=>integer(diameter,n)))
  },shell]);
  if(2*radius+1<=minCap)hollow.push(['ellipsoid',{
   center:point(caps,()=>[radius,radius]),radii:tuple(caps.map(n=>integer(radius,Math.floor((n-1)/2))))
  },shell]);
 }
 // Each bound is necessary, not sufficient, against the requested envelope.
 // The smallest permitted radius/flight supplies the positional margin, not
 // a fixed placement. The compiler still checks all actual dimensions together.
 for(const [along,axis] of axes.entries()){
  const transverse=Math.min(...caps.filter((_,i)=>i!==along));
  forms.push(['cylinder',{
   origin:point(caps,i=>i===along?[0,0]:[1,1]),axis:values(axis),
   radius:integer(1,Math.floor((transverse-1)/2)),length:integer(1,caps[along])
  },0]);
  for(let shell=1;shell<Math.floor((transverse-1)/2)&&shell<=4;shell++){
   const radius=shell+1;
   hollow.push(['cylinder',{
    origin:point(caps,i=>i===along?[0,0]:[radius,radius]),axis:values(axis),
    radius:integer(radius,Math.floor((transverse-1)/2)),length:integer(1,caps[along])
   },shell]);
  }
  const radialSpan=Math.floor((transverse-1)/2);
  // A torus must leave a hole and have space for at least its minimum sweep.
  // Group by tube radius to reject impossible radii/shell combinations
  // without enumerating a branch for every major radius or center.
  const maxTube=Math.min(9,Math.floor((radialSpan-2)/2),Math.floor((caps[along]-1)/2));
  for(let tube=1;tube<=maxTube;tube++){
   const minMajor=tube+2,maxMajor=Math.min(45,radialSpan-tube);
   const minSweep=minMajor+tube;
   forms.push(['torus',{
    center:point(caps,i=>i===along?[tube,tube]:[minSweep,minSweep]),axis:values(axis),
    majorRadius:integer(minMajor,maxMajor),tubeRadius:values(tube)
   },Math.min(4,tube-1)]);
  }
  if(along!==1){
   const across=along===0?2:0;
   // Two is the minimum step count. Tie each tread depth to its
   // minimum flight margin and maximum feasible number of steps.
   for(const direction of [1,-1])for(const treadDepth of [1,2,3]){
    const minRun=2*treadDepth-1;
    const maxSteps=Math.min(32,height,Math.floor(caps[along]/treadDepth));
    if(maxSteps<2)continue;
    forms.push(['staircase',{
     origin:point(caps,i=>i===along?(direction===1?[0,minRun]:[minRun,0]):[0,1]),
     axis:values(axis),direction:values(direction),
     width:integer(2,Math.min(12,caps[across])),
     steps:integer(2,maxSteps),treadDepth:values(treadDepth)
    }]);
   }
  }
 }
 const id=text(1,40,'^[a-zA-Z][a-zA-Z0-9_-]{0,39}$');
 const repeat={$ref:'#/$defs/repeat'};
 const material=values(...MATERIALS);
 const minThreeRepeat={$ref:'#/$defs/br'};
 const variant=(shape,mode,fields,maxShell=null,exactShell=null)=>object({
   id,shape:values(shape),mode:values(mode),...(mode==='add'?{material}:{}),...fields,
   ...(exactShell!==null?{shell:values(exactShell)}:
    maxShell===null?{}:{shell:integer(0,maxShell)}),
   repeat:['beam','ellipsoid','torus'].includes(shape)||shape==='box'&&exactShell!==null?minThreeRepeat:repeat},
   exactShell!==null?['repeat']:['shell','repeat']);
 const variants=forms.flatMap(([shape,fields,maxShell=4])=>
  (shape==='staircase'?['add']:['add','cut']).map(mode=>
   variant(shape,mode,fields,mode==='add'&&shape!=='staircase'?maxShell:null)));
 for(const [shape,fields,shell] of hollow)variants.push(variant(shape,'add',fields,null,shell));
 // Every beam is thick in all three axes even when both endpoints appear
 // legal. Request maxima are safe *outer* caps; the selected design can be
 // smaller and repeats can still change extents. B143 checks both exactly.
 for(const thickness of [1,2,3]){
  const endpoints=point(caps,()=>[thickness,thickness]);
  for(const mode of ['add','cut'])variants.push(variant('beam',mode,
   {start:endpoints,end:endpoints,thickness:values(thickness)}));
 }
 // Beams, ellipsoids, tori and positive box shells each occupy at least
 // three cells on every axis, before their first repeated translation.
 // Reserve this minimum envelope before admitting repeated translations.
 const {elementVariants,bounds,definitions}=compactAlternatives(variants,{
  repeat:repeatWithin(caps),br:repeatWithin(caps.map(n=>n-2))
 },structuredBounds(caps,fixedBounds!==null));
 // Compiler remains authoritative on coordinate arithmetic, repeat offsets,
 // thickness margins, occupied cells and work budgets. These constraints only
 // shape the model output; do not use them for source acceptance or repair.
 return {...object({design:object({
   schema:values(SCHEMA),id:revisionId===null?text(3,48,'^[a-z][a-z0-9-]{2,47}$'):values(revisionId),
   title:text(1,100),brief:text(1,500),
   bounds,
   elements:array(elementVariants,1,160),designOnly:values(true)
  }),explanation:text(3,800),assumptions:array(text(0,250),0,12)}),$defs:definitions};
}

/**
 * Offline-only candidate bytes built from the existing request builder. Its SHA
 * is not an approval, an accepted session scope, or a ready-to-send request.
 * The actual owned path remains pinned to json_object until an explicit format
 * calibration/evidence/approval protocol exists.
 */
export async function prepareGenericStructuredFormatCandidate(options={}){
 let original;
 const base=await prepareGenericReviewRequest(options,{onWireBody:bytes=>{original=bytes;}});
 const payload=JSON.parse(original);
 if(payload.response_format?.type!=='json_object')throw Error('GENERIC_FORMAT_BASE_UNEXPECTED');
 // Freeze against the validated original actually rendered in the request.
 // Plain revisions may resize; a scoped edit cannot.
 const user=JSON.parse(payload.messages[1].content);
 if(base.mode!=='creation'&&(!user.previousDesign||typeof user.previousDesign.id!=='string'))
  throw Error('GENERIC_FORMAT_REVISION_CONTEXT_MISSING');
 const scope={revisionId:user.previousDesign?.id??null,
  fixedBounds:base.editBox?user.previousDesign.bounds:null};
 payload.response_format={type:'json_schema',json_schema:{
  name:'mab_b143_generic_review',strict:true,schema:genericB143ResponseSchema(base.effectiveBoundsLimit,scope)
 }};
 const body=JSON.stringify(payload);
 return {schema:'mab-generic-structured-format-offline-candidate-v1',
  body,requestSha256:createHash('sha256').update(body).digest('hex'),
  referenceRequestSha256:base.requestSha256,effectiveBoundsLimit:base.effectiveBoundsLimit,
  modelPostCount:0,dispatchAllowed:false};
}
