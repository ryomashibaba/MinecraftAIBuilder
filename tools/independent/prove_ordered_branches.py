from pathlib import Path
root=Path(__file__).parent
p=root/'candidate/ordered-network.mjs'
s=p.read_text(encoding='utf-8')
old='  link(main[br[0]],node(br[1]));'
assert s.count(old)==1
s=s.replace(old,'''  const parent=sequence[br[0]],child=br[1];
  assert.ok(Number.isInteger(parent)&&rooms[child]&&rooms[parent][0][1]===rooms[child][0][1],'ORDERED_BRANCH_LEVEL_ROOM');
  const [o,t]=rooms[parent],[q,u]=rooms[child];
  assert.ok([0,2].some(a=>o[a]+t[a]-1===q[a]||q[a]+u[a]-1===o[a]),'ORDERED_BRANCH_SHARED_WALL');
  link(main[br[0]],node(br[1]));''')
s+='''
 // Secondary rooms have no separately carved corridor. Prove their existing
 // shared-wall opening and access on the actual finished floor.
export function proveOrderedBranches(net,rooms,itinerary,scene){
 if(!Array.isArray(net?.sequence))return 0;
 const branches=net.branches??[],solid=new Set(scene.primitives.map(p=>p.slice(0,3).join(',')));
 const key=p=>p.join(','),walkable=p=>solid.has(key(p))&&[1,2,3].every(h=>!solid.has(key([p[0],p[1]+h,p[2]])));
 const inRoom=(p,r)=>p[1]===r[0][1]&&[0,2].every(i=>p[i]>=r[0][i]+1&&p[i]<r[0][i]+r[1][i]-1);
 const seeds=itinerary.reservation.path;
 for(const [seqIndex,child] of branches){
  const parent=net.sequence[seqIndex],a=rooms[parent],b=rooms[child], candidates=[];
  for(const [room,face,off,w] of itinerary.doors){
   if(room!==parent)continue;
   const axis=face[1]==='x'?0:2,cross=2-axis,sign=face[0]==='+'?1:-1;
   const [o,s]=a,wall=o[axis]+(sign>0?s[axis]-1:0);
   if(wall!==b[0][axis]+(sign<0?b[1][axis]-1:0))continue;
   const cells=[];
   for(let j=0;j<w;j++){
    const p=[...o];p[axis]=wall;p[cross]+=off+j;
    const before=[...p],after=[...p];before[axis]-=sign;after[axis]+=sign;
    if(!inRoom(before,a)||!inRoom(after,b))break;
    cells.push([before,p,after]);
   }
   if(cells.length===w&&w>=net.width)candidates.push(cells);
  }
  assert.equal(candidates.length,1,'ORDERED_BRANCH_APERTURE');
  const aperture=candidates[0];
  assert.ok(aperture.every(row=>row.every(walkable)),'ORDERED_BRANCH_BLOCKED');
  const queue=seeds.filter(p=>inRoom(p,a)&&walkable(p)),seen=new Set(queue.map(key));
  const target=aperture[Math.floor(aperture.length/2)][0];
  for(let i=0;i<queue.length;i++){
   const [x,y,z]=queue[i];
   for(const p of [[x-1,y,z],[x+1,y,z],[x,y,z-1],[x,y,z+1]]){
    if(inRoom(p,a)&&walkable(p)&&!seen.has(key(p))){seen.add(key(p));queue.push(p)}
   }
  }
  assert.ok(seen.has(key(target)),'ORDERED_BRANCH_UNREACHABLE');
 }
 return branches.length;
}
'''
p.write_text(s,encoding='utf-8')
p=root/'candidate/review.mjs'
s=p.read_text(encoding='utf-8').replace('import {lowerOrderedNetwork}','import {lowerOrderedNetwork,proveOrderedBranches}')
old=' const verifiedCrossings=proveCompiledCrossings(scene,itinerary);'
assert s.count(old)==1
s=s.replace(old,old+'\n const verifiedBranches=proveOrderedBranches(network,creative.design.rooms,itinerary,scene);')
# Preserve legacy report exactly; new report includes the branch proof.
s=s.replace('report:{route,verifiedCrossings,daylightColumns','report:{route,verifiedCrossings,...(Array.isArray(network.sequence)?{verifiedBranches}:{}),daylightColumns')
p.write_text(s,encoding='utf-8')
p=root/'candidate/ordered-prompt.json'
import json
j=json.loads(p.read_bytes())
j['system']=j['system'].replace('in a branch [sequenceIndex,roomIndex].','in a branch [sequenceIndex,roomIndex]. A branch connects from a main-sequence room to a same-level room sharing a wall. Put stepped rooms on the main sequence.')
p.write_text(json.dumps(j,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
p=root/'ordered.test.mjs'
s=p.read_text(encoding='utf-8').replace('steps:r.report.route.steps,crossings:r.report.verifiedCrossings,','steps:r.report.route.steps,crossings:r.report.verifiedCrossings,branches:r.report.verifiedBranches,')
s=s.replace("assert.equal(inspect(d,'branch').crossings,4);","const r=inspect(d,'branch');assert.equal(r.crossings,4);assert.equal(r.branches,1);\n const blocked=structuredClone(d);blocked.details=[[0,[0,0,1],[1,3,5],'wood']];assert.throws(()=>review(blocked),/DETAIL_BLOCKS_OR_OVERWRITES|ORDERED_BRANCH_BLOCKED|ORDERED_BRANCH_UNREACHABLE/);\n const high=structuredClone(d);high.design.rooms[2][0][1]++;assert.throws(()=>review(high),/ORDERED_BRANCH_LEVEL_ROOM/);")
p.write_text(s,encoding='utf-8')
print('BRANCH_PROOF_ADDED')
