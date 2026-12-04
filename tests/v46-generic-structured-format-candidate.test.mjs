import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {prepareGenericReviewRequest,runGenericReviewUnderOwner} from '../source/ai/v46-generic-review.mjs';
import {genericB143ResponseSchema,prepareGenericStructuredFormatCandidate} from '../source/ai/v46-generic-structured-format-candidate.mjs';

const options={model:'qwen3:14b',prompt:'Design a lakeside observation centre.',boundsLimit:{width:40,height:24,depth:40},maxOutputTokens:4096};
const digest=body=>createHash('sha256').update(body).digest('hex');
// Inspect effective rules without coupling shape assertions to factoring.
function expandedSchema(schema){
 const expand=node=>{
  if(Array.isArray(node))return node.map(expand);
  if(node&&typeof node==='object'){
   if(node.$ref){
    assert.match(node.$ref,/^#\/\$defs\/[a-zA-Z0-9]+$/);
    const target=schema.$defs[node.$ref.slice('#/$defs/'.length)];
    assert.ok(target,node.$ref);
    return expand(target);
   }
   return Object.fromEntries(Object.entries(node).filter(([key])=>key!=='$defs')
    .map(([key,value])=>[key,expand(value)]));
  }
  return node;
 };
 return expand(schema);
}
test('offline constrained form binds new bytes while the operational request remains unchanged',async()=>{
 let original;
 const base=await prepareGenericReviewRequest(options,{onWireBody:b=>{original=b;}});
 let attempts=0;
 const candidate=await prepareGenericStructuredFormatCandidate({...options,fetcher:()=>{attempts++;throw Error('UNEXPECTED_IO');}});
 const before=JSON.parse(original), after=JSON.parse(candidate.body);
 assert.equal(candidate.referenceRequestSha256,base.requestSha256);
 assert.equal(digest(original),base.requestSha256);
 assert.equal(digest(candidate.body),candidate.requestSha256);
 assert.notEqual(candidate.requestSha256,base.requestSha256);
 assert.deepEqual({...after,response_format:before.response_format},before);
 assert.equal(after.response_format.type,'json_schema');
 assert.equal(candidate.dispatchAllowed,false);
 assert.equal(attempts,0);
 assert.equal(candidate.modelPostCount,0);
});
test('structured candidate SHA cannot pass the current owner and makes zero transport calls',async()=>{
 const candidate=await prepareGenericStructuredFormatCandidate(options);
 const base=await prepareGenericReviewRequest(options);
 let called=0;
 await assert.rejects(runGenericReviewUnderOwner(options,{
  request:{...base,requestSha256:candidate.requestSha256},
  projectLease:{assertHeld:()=>true},verifyExactRequestApproval:()=>true,
  fetcher:()=>{called++;throw Error('UNEXPECTED_IO');}
 }),/V46_GENERIC_EXACT_REQUEST_MISMATCH/);
 assert.equal(called,0);
});
test('shape, material and beam thickness rules reflect declared request limits',()=>{
 const schema=expandedSchema(genericB143ResponseSchema(options.boundsLimit));
 const branches=schema.properties.design.properties.elements.items.anyOf;
 const stairs=branches.filter(v=>v.properties.shape.enum[0]==='staircase');
 assert.equal(stairs.length,12);
 const solidBranches=branches.filter(v=>!v.required.includes('shell'));
 assert.equal(solidBranches.filter(v=>!['torus','staircase'].includes(v.properties.shape.enum[0])).length,16);
 const depth3=stairs.find(v=>v.properties.axis.enum[0]==='z'&&
  v.properties.direction.enum[0]===1&&v.properties.treadDepth.enum[0]===3);
 assert.equal(depth3?.properties.origin.prefixItems[2].maximum,34);
 assert.equal(depth3?.properties.steps.maximum,13);
 const select=(s,m)=>branches.find(v=>v.properties.shape.enum[0]===s&&v.properties.mode.enum[0]===m);
 for(const v of branches){
  assert.equal(v.additionalProperties,false);
  assert.equal(v.required.includes('material'),v.properties.mode.enum[0]==='add');
  if(v.properties.mode.enum[0]==='cut')assert(!Object.hasOwn(v.properties,'material'));
 }
 const selectedAxes=shape=>solidBranches.filter(v=>v.properties.shape.enum[0]===shape&&
  v.properties.mode.enum[0]==='add').flatMap(v=>v.properties.axis.enum);
 assert.deepEqual([...new Set(selectedAxes('staircase'))],['x','z']);
 assert.deepEqual(selectedAxes('cylinder'),['x','y','z']);
 assert.equal(select('staircase','cut'),undefined);
 assert.equal(schema.properties.design.properties.bounds.properties.height.maximum,24);
 const wide=branches.find(v=>v.properties.shape.enum[0]==='beam'&&v.properties.mode.enum[0]==='add'&&v.properties.thickness.enum[0]===2);
 assert.deepEqual(wide?.properties.start.prefixItems.map(v=>[v.minimum,v.maximum]),[[2,37],[2,21],[2,37]]);
});

test('positive shells require sufficient dimensions and cannot be omitted from a hollow branch',()=>{
 const cap={width:8,height:9,depth:11};
 const forms=expandedSchema(genericB143ResponseSchema(cap)).properties.design.properties.elements.items.anyOf;
 const shells=shape=>forms.filter(v=>v.properties.shape.enum[0]===shape&&v.required.includes('shell'));
 assert.deepEqual(shells('box').map(v=>v.properties.shell.enum[0]),[1,2,3]);
 assert.deepEqual(shells('ellipsoid').map(v=>v.properties.shell.enum[0]),[1,2]);
 assert.deepEqual(shells('cylinder').filter(v=>v.properties.axis.enum[0]==='x')
  .map(v=>v.properties.shell.enum[0]),[1,2,3]);
 assert.deepEqual(shells('cylinder').filter(v=>v.properties.axis.enum[0]==='z')
  .map(v=>v.properties.shell.enum[0]),[1,2]);
 for(const shape of ['box','ellipsoid','cylinder'])for(const branch of shells(shape)){
  const p=branch.properties,s=p.shell.enum[0];
  assert.deepEqual(p.mode.enum,['add']);
  if(shape==='box')assert.ok(p.size.prefixItems.every(v=>v.minimum===2*s+1));
  if(shape==='ellipsoid')assert.ok(p.radii.prefixItems.every(v=>v.minimum===s+1));
  if(shape==='cylinder')assert.equal(p.radius.minimum,s+1);
 }
});

test('minimum and asymmetric envelopes retain only possible axis variants',()=>{
 const forms=cap=>expandedSchema(genericB143ResponseSchema(cap)).properties.design.properties.elements.items.anyOf;
 const torusAxes=cap=>forms(cap).filter(v=>v.properties.shape.enum[0]==='torus'&&v.properties.mode.enum[0]==='add')
  .flatMap(v=>v.properties.axis.enum);
 assert.deepEqual(torusAxes({width:8,height:8,depth:8}),[]);
 assert.deepEqual(torusAxes({width:8,height:9,depth:9}),['x']);
 assert.deepEqual(torusAxes({width:9,height:8,depth:9}),['y']);
 assert.deepEqual(torusAxes({width:9,height:9,depth:8}),['z']);
 for(const v of forms({width:8,height:8,depth:8})){
  for(const field of Object.values(v.properties)){
   if(field.prefixItems)for(const coordinate of field.prefixItems)
    assert.ok(coordinate.minimum<=coordinate.maximum);
  }
 }
});


test('torus wire variants couple major radius, center margin and optional shell to tube radius',()=>{
 const forms=(cap,axis,mode)=>expandedSchema(genericB143ResponseSchema(cap)).properties.design.properties.elements.items.anyOf
  .filter(v=>v.properties.shape.enum[0]==='torus'&&v.properties.axis.enum[0]===axis&&v.properties.mode.enum[0]===mode);
 // Along X there are only 9 cells for the tube; Y and Z cap its sweep independently.
 const cap={width:9,height:19,depth:21};
 const add=forms(cap,'x','add');
 assert.deepEqual(add.map(v=>v.properties.tubeRadius.enum[0]),[1,2,3]);
 const t3=add[2].properties;
 assert.deepEqual(t3.majorRadius,{type:'integer',minimum:5,maximum:6});
 assert.deepEqual(t3.center.prefixItems.map(({minimum,maximum})=>[minimum,maximum]),[[3,5],[8,10],[8,12]]);
 assert.equal(t3.shell.maximum,2);
 assert.equal(add[0].properties.shell.maximum,0);
 assert.ok(forms(cap,'x','cut').every(v=>!Object.hasOwn(v.properties,'shell')));
});

test('wide structured bounds reject impossible volume buckets without excluding legal dimensions',()=>{
 const cap={width:128,height:96,depth:128};
 const schema=genericB143ResponseSchema(cap);
 assert.match(schema.properties.design.properties.elements.items.$ref,/^#\/\$defs\//);
 assert.match(schema.properties.design.properties.bounds.$ref,/^#\/\$defs\//);
 const rule=expandedSchema(schema).properties.design.properties.bounds;
 assert.ok(rule.anyOf.length>=2&&rule.anyOf.length<=8);
 const allows=(w,h,d)=>rule.anyOf.some(({properties})=>
  [[w,properties.width],[h,properties.height],[d,properties.depth]].every(([n,r])=>n>=r.minimum&&n<=r.maximum));
 assert.equal(allows(128,96,128),false);
 assert.equal(allows(128,96,71),false);
 assert.equal(allows(96,96,95),false);
 assert.equal(allows(125,80,50),true);
 assert.equal(allows(128,8,128),true);
 assert.equal(allows(8,96,128),true);
 // For every width/height there is a continuous depth interval starting at 8.
 // Proving that its upper B143-valid endpoint remains proves all valid depths.
 for(let w=8;w<=128;w++)for(let h=8;h<=96;h++){
  const highestLegalDepth=Math.min(128,Math.floor(500000/(w*h)));
  assert.ok(allows(w,h,highestLegalDepth),`valid bounds lost: ${w},${h},${highestLegalDepth}`);
 }
 assert.throws(()=>genericB143ResponseSchema(cap,{revisionId:'old-building',fixedBounds:cap}),
  /GENERIC_FORMAT_REVISION_BOUNDS_INVALID/);
});

const originalDesign={
 schema:'minecraftaibuilder-b143-building-dsl-v1',id:'old-building',title:'旧案',brief:'試験の元案',
 bounds:{width:12,height:10,depth:14},designOnly:true,elements:[
  {id:'floor',shape:'box',mode:'add',material:'stone',origin:[0,0,0],size:[7,1,7]}
 ]
};
test('scope-aware wire grammar locks reviewed identity and envelope without changing the live preparation',async()=>{
 const editBox={min:[1,1,1],max:[2,2,2]};
 const opts={...options,previousDesign:structuredClone(originalDesign),editBox};
 let live;
 const reference=await prepareGenericReviewRequest(opts,{onWireBody:x=>{live=x}});
 const draft=await prepareGenericStructuredFormatCandidate(opts);
 const body=JSON.parse(draft.body);
 const schema=expandedSchema(body.response_format.json_schema.schema).properties.design.properties;
 assert.deepEqual(schema.id.enum,['old-building']);
 assert.deepEqual(schema.bounds.properties,{
  width:{type:'integer',minimum:12,maximum:12},height:{type:'integer',minimum:10,maximum:10},
  depth:{type:'integer',minimum:14,maximum:14}
 });
 const box=schema.elements.items.anyOf.find(x=>x.properties.shape.enum[0]==='box');
 assert.deepEqual(box.properties.origin.prefixItems.map(x=>x.maximum),[11,9,13]);
 assert.equal(draft.referenceRequestSha256,reference.requestSha256);
 assert.deepEqual(body.messages,JSON.parse(live).messages);
 assert.equal(JSON.parse(live).response_format.type,'json_object');
 assert.equal(draft.dispatchAllowed,false);
 assert.equal(draft.modelPostCount,0);
 let posted=0;
 await assert.rejects(runGenericReviewUnderOwner(opts,{
  request:{...reference,requestSha256:draft.requestSha256},
  projectLease:{assertHeld:()=>true},verifyExactRequestApproval:()=>true,
  fetcher:()=>{posted++;throw Error('UNEXPECTED_IO')}
 }),/V46_GENERIC_EXACT_REQUEST_MISMATCH/);
 assert.equal(posted,0);
});
test('unscoped revisions may still enlarge the envelope but cannot rename the original',async()=>{
 const draft=await prepareGenericStructuredFormatCandidate({...options,previousDesign:originalDesign});
 const design=JSON.parse(draft.body).response_format.json_schema.schema.properties.design.properties;
 assert.deepEqual(design.id.enum,['old-building']);
 assert.deepEqual(design.bounds.properties.width,{type:'integer',minimum:8,maximum:40});
 const next=await prepareGenericStructuredFormatCandidate({...options,previousDesign:{...originalDesign,id:'next-building'}});
 assert.notEqual(next.requestSha256,draft.requestSha256);
 assert.notEqual(next.referenceRequestSha256,draft.referenceRequestSha256);
});
