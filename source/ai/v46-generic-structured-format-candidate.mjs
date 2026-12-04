import {createHash} from 'node:crypto';
import {SCHEMA,MATERIALS} from './b143-building-dsl.mjs';
import {effectiveB143Bounds} from './b198g-local-model-adapter.mjs';
import {prepareGenericReviewRequest} from './v46-generic-review.mjs';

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

// Flat discriminated variants avoid conditional subschemas; one local repeat
// reference lets the verified grammar converter share the repeat rules.
export function genericB143ResponseSchema(boundsLimit,{revisionId=null,fixedBounds=null}={}){
 const requested=effectiveB143Bounds(boundsLimit);
 if(revisionId!==null&&(typeof revisionId!=='string'||!/^[a-z][a-z0-9-]{2,47}$/.test(revisionId)))
  throw Error('GENERIC_FORMAT_REVISION_ID_INVALID');
 if(fixedBounds!==null&&(revisionId===null||!fixedBounds||typeof fixedBounds!=='object'||
    Object.keys(fixedBounds).length!==3||!Object.keys(requested).every(k=>
      Object.hasOwn(fixedBounds,k)&&Number.isSafeInteger(fixedBounds[k])&&fixedBounds[k]>=8&&fixedBounds[k]<=requested[k])))
  throw Error('GENERIC_FORMAT_REVISION_BOUNDS_INVALID');
 const {width,height,depth}=fixedBounds??requested;
 const caps=[width,height,depth];
 const axes=['x','y','z'];
 const origin=point(caps,()=>[0,0]);
 const forms=[
  ['box',{origin,size:tuple(caps.map(n=>integer(1,n)))}],
  ['ellipsoid',{center:point(caps,()=>[1,1]),radii:tuple(caps.map(n=>integer(1,Math.floor((n-1)/2))))}]
 ];
 // Each bound is necessary, not sufficient, against the requested envelope.
 // The smallest permitted radius/flight supplies the positional margin, not
 // a fixed placement. The compiler still checks all actual dimensions together.
 for(const [along,axis] of axes.entries()){
  const transverse=Math.min(...caps.filter((_,i)=>i!==along));
  forms.push(['cylinder',{
   origin:point(caps,i=>i===along?[0,0]:[1,1]),axis:values(axis),
   radius:integer(1,Math.floor((transverse-1)/2)),length:integer(1,caps[along])
  }]);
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
 const variant=(shape,mode,fields,maxShell=null)=>object({
   id,shape:values(shape),mode:values(mode),...(mode==='add'?{material}:{}),...fields,
   ...(maxShell===null?{}:{shell:integer(0,maxShell)}),repeat},['shell','repeat']);
 const variants=forms.flatMap(([shape,fields,maxShell=4])=>
  (shape==='staircase'?['add']:['add','cut']).map(mode=>
   variant(shape,mode,fields,mode==='add'&&shape!=='staircase'?maxShell:null)));
 // Every beam is thick in all three axes even when both endpoints appear
 // legal. Request maxima are safe *outer* caps; the selected design can be
 // smaller and repeats can still change extents. B143 checks both exactly.
 for(const thickness of [1,2,3]){
  const endpoints=point(caps,()=>[thickness,thickness]);
  for(const mode of ['add','cut'])variants.push(variant('beam',mode,
   {start:endpoints,end:endpoints,thickness:values(thickness)}));
 }
 // Compiler remains authoritative on coordinate arithmetic, repeat offsets,
 // thickness margins, occupied cells and work budgets. These constraints only
 // shape the model output; do not use them for source acceptance or repair.
 return {...object({design:object({
   schema:values(SCHEMA),id:revisionId===null?text(3,48,'^[a-z][a-z0-9-]{2,47}$'):values(revisionId),
   title:text(1,100),brief:text(1,500),
   bounds:object({width:integer(fixedBounds?width:8,width),height:integer(fixedBounds?height:8,height),
     depth:integer(fixedBounds?depth:8,depth)}),
   elements:array({anyOf:variants},1,160),designOnly:values(true)
  }),explanation:text(3,800),assumptions:array(text(0,250),0,12)}),$defs:{repeat:repeatWithin(caps)}};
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
