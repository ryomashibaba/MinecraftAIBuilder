/** Pure B143 -> Minecraft Education MakeCode pilot exporter. Never opens a world. */
import {createHash} from 'node:crypto';
import {verifyCompiled,MATERIALS} from './b143-building-dsl.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const fail=x=>{throw Error('R125_EDUCATION_EXPORT_'+x)};
const key=(x,y,z)=>x+','+y+','+z;
// Only stone/glass were observed in the protected Education v26.33 pilot.
// A new block name must have independent user-attested in-game evidence.
const KNOWN=Object.freeze({stone:'stone',glass:'glass'});
// Explicit PREVIEW-ONLY guesses for a disposable Education test world.
// None of these names is attested for the user's v26.33 installation.
export const PREVIEW=Object.freeze({
 stone:'stone',concrete:'white_concrete',metal:'iron_block',
 glass:'glass',wood:'oak_planks',glow:'glowstone',accent:'yellow_concrete'
});
const validName=s=>typeof s==='string'&&/^[a-z][a-z0-9_]{1,63}$/.test(s);
function resolvePalette(scene,profile,legacy,preview,allowMissing=false){
 if(typeof legacy!=='boolean'||typeof preview!=='boolean'||
    (legacy&&profile!==null)||(preview&&(legacy||profile!==null)))
  fail('PALETTE_MODE');
 let blocks={};
 if(profile!==null){
  if(!profile||typeof profile!=='object'||Array.isArray(profile)||
   Object.keys(profile).sort().join(',')!=='blocks,edition,schema,version'||
   profile.schema!=='r125-education-user-verified-palette-v1'||
   profile.edition!=='Minecraft Education'||profile.version!=='26.33'||
   !profile.blocks||typeof profile.blocks!=='object'||Array.isArray(profile.blocks))
   fail('PALETTE_PROFILE');
  blocks=profile.blocks;
  for(const [material,rec] of Object.entries(blocks)){
   if(!MATERIALS.includes(material)||Object.hasOwn(KNOWN,material)||
    !rec||typeof rec!=='object'||Array.isArray(rec)||
    Object.keys(rec).sort().join(',')!=='blockName,evidence'||
    !validName(rec.blockName)||typeof rec.evidence!=='string'||
    rec.evidence.trim().length<8||rec.evidence.length>300)
    fail('PALETTE_ENTRY');
  }
 }
 const materialCounts=Object.fromEntries(MATERIALS.map(n=>[n,0]));
 for(const row of scene.primitives)materialCounts[MATERIALS[row[3]]]++;
 const materialMapping=Array(MATERIALS.length).fill(null);
 const blockCounts={},used=[],missing=[];
 for(let i=0;i<MATERIALS.length;i++){
  const material=MATERIALS[i],count=materialCounts[material];if(!count)continue;
  const blockName=preview?PREVIEW[material]:
   KNOWN[material]??blocks[material]?.blockName??(legacy?'stone':null);
  if(!blockName){
   if(!allowMissing)fail('UNVERIFIED_MATERIAL_'+material.toUpperCase());
   missing.push({id:i,material,plannedCount:count,suggestedBlockName:PREVIEW[material]});
   continue;
  }
  if(!validName(blockName))fail('BAD_BLOCK_NAME');
  if(!legacy&&(materialMapping.includes(blockName)||
   (!Object.hasOwn(KNOWN,material)&&Object.values(KNOWN).includes(blockName))))
   fail('MATERIAL_COLLISION');
  materialMapping[i]=blockName;
  blockCounts[blockName]=(blockCounts[blockName]??0)+count;
  used.push({id:i,material,blockName,plannedCount:count});
 }
 return {materialCounts,materialMapping,blockCounts,used,missing,
  profileSha256:profile?sha(Buffer.from(JSON.stringify(profile))):null};
}
/**
 * Read-only coverage for an exact fixed-B143 submission. A suggested name
 * is not a verified mapping and is never used to generate code here.
 */
export function reviewB143EducationMaterials({design,scene,verifiedPalette=null}={}){
 if(!design||!scene||!verifyCompiled(design,scene))fail('SOURCE_GEOMETRY_SHA_MISMATCH');
 const palette=resolvePalette(scene,verifiedPalette,false,false,true);
 return {
  sourceSha256:scene.sourceSha256,geometrySha256:scene.geometrySha256,
  verifiedPaletteSha256:palette.profileSha256,
  verifiedMaterials:palette.used,unverifiedMaterials:palette.missing,
  totalCells:scene.primitives.length,
  verifiedCells:palette.used.reduce((n,m)=>n+m.plannedCount,0),
  missingCells:palette.missing.reduce((n,m)=>n+m.plannedCount,0)
 };
}
const int=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;

export function compactB143Cuboids(scene,{maxCuboids=2500}={}){
 if(!Array.isArray(scene?.primitives)||scene.primitives.length===0||scene.primitives.length>20000)fail('VOXEL_LIMIT');
 if(!int(maxCuboids,1,5000))fail('CUBOID_LIMIT');
 const materialAt=new Map();
 for(const p of scene.primitives){
  if(!Array.isArray(p)||p.length!==5||!p.every(Number.isSafeInteger)||
   p.slice(0,3).some(v=>v<0||v>128)||!int(p[3],0,6))fail('INVALID_VOXEL');
  const k=key(p[0],p[1],p[2]);if(materialAt.has(k))fail('DUPLICATE_VOXEL');
  materialAt.set(k,p[3]);
 }
 const all=scene.primitives.slice().sort((a,b)=>a[1]-b[1]||a[2]-b[2]||a[0]-b[0]);
 const used=new Set(),cuboids=[];
 const available=(x,y,z,m)=>materialAt.get(key(x,y,z))===m&&!used.has(key(x,y,z));
 for(const [x,y,z,m] of all){
  if(used.has(key(x,y,z)))continue;
  let x2=x,z2=z,y2=y;
  while(available(x2+1,y,z,m))x2++;
  let grow=true;
  while(grow){
   for(let i=x;i<=x2;i++)if(!available(i,y,z2+1,m)){grow=false;break;}
   if(grow)z2++;
  }
  grow=true;
  while(grow){
   for(let j=z;j<=z2&&grow;j++)
    for(let i=x;i<=x2;i++)if(!available(i,y2+1,j,m)){grow=false;break;}
   if(grow)y2++;
  }
  for(let k=y;k<=y2;k++)for(let j=z;j<=z2;j++)for(let i=x;i<=x2;i++)used.add(key(i,k,j));
  cuboids.push([x,y,z,x2,y2,z2,m]);
  if(cuboids.length>maxCuboids)fail('TOO_MANY_CUBOIDS');
 }
 if(used.size!==scene.primitives.length)fail('VOLUME_MISMATCH');
 return cuboids;
}

// Transform for the same clockwise placement shown in the review and used
// in MakeCode. Origin is the minimum corner of the rotated occupied box.
export function rotateB143Placement(x,z,width,depth,degrees){
 if(degrees===90)return [depth-1-z,x];
 if(degrees===180)return [width-1-x,depth-1-z];
 if(degrees===270)return [z,width-1-x];
 return [x,z];
}

export function exportB143EducationMakeCode({design,scene,originOffset=[8,0,8],provenance='UNVERIFIED_DESIGN',groundLowestLayer=false,tightVoxelEnvelope=false,columnClearance=false,rotationDegrees=0,includeSitePreview=false,verifyInteriorAir=false,verifiedPalette=null,legacyStoneFallback=false,unverifiedTestWorldPreview=false}={}){
 if(!design||!scene||!verifyCompiled(design,scene))fail('SOURCE_GEOMETRY_SHA_MISMATCH');
 if(!['UNVERIFIED_DESIGN','SYNTHETIC_TEST_FIXTURE','LOCAL_MODEL_CAPTURE','USER_AUTHORED'].includes(provenance))
  fail('PROVENANCE');
 if(!Array.isArray(originOffset)||originOffset.length!==3||
  !originOffset.every((v,i)=>int(v,i===1?0:5,i===1?10:64)))fail('ORIGIN_OFFSET');
 if(typeof groundLowestLayer!=='boolean'||typeof tightVoxelEnvelope!=='boolean'||
    typeof columnClearance!=='boolean'||(tightVoxelEnvelope&&!groundLowestLayer)||
    (columnClearance&&(!groundLowestLayer||!tightVoxelEnvelope)))fail('GROUND_OPTION');
 // Translate exact occupied source voxels, leaving B143 geometry and source
 // SHA immutable. This shrinks the preflight volume, not the architecture.
 const minX=tightVoxelEnvelope?Math.min(...scene.primitives.map(v=>v[0])):0;
 const minZ=tightVoxelEnvelope?Math.min(...scene.primitives.map(v=>v[2])):0;
 const baseY=groundLowestLayer?Math.min(...scene.primitives.map(v=>v[1])):0;
 const maxX=tightVoxelEnvelope?Math.max(...scene.primitives.map(v=>v[0])):design.bounds.width-1;
 const maxY=tightVoxelEnvelope?Math.max(...scene.primitives.map(v=>v[1])):design.bounds.height-1;
 const maxZ=tightVoxelEnvelope?Math.max(...scene.primitives.map(v=>v[2])):design.bounds.depth-1;
 const sourceWidth=maxX-minX+1,sourceDepth=maxZ-minZ+1;
 // Clockwise quarter turns in the top-down X/east, Z/south plane. The
 // measured site's minimum corner remains the origin. Rotate the draft,
 // not the user anchor or the sealed B143 source. No flip or resampling.
 const rotated=(x,z)=>rotateB143Placement(x-minX,z-minZ,sourceWidth,sourceDepth,rotationDegrees);
 const swap=rotationDegrees===90||rotationDegrees===270;
 const b={width:swap?sourceDepth:sourceWidth,height:maxY-baseY+1,depth:swap?sourceWidth:sourceDepth};
 // Opt-in footprint clearance: every occupied X/Z column from the grounded
 // floor through its highest voxel, including all intervening interior air.
 // Unused columns and air above the roof are outside this clearance scope.
 const columnTops=new Map();
 if(columnClearance)for(const [x,y,z,m] of scene.primitives){
  const [px,pz]=rotated(x,z);
  const k=key(px,0,pz);
  const prior=columnTops.get(k);
  if(!prior||y-baseY>prior[2])columnTops.set(k,[px,pz,y-baseY,m]);
 }
 const topSurface=[...columnTops.values()].sort((a,b)=>a[1]-b[1]||a[0]-b[0]);
 const columns=topSurface.map(row=>row.slice(0,3));
 const clearanceCells=columnClearance?columns.reduce((n,c)=>n+c[2]+1,0):b.width*b.height*b.depth;
 if([b.width,b.height,b.depth].some(n=>!int(n,1,128))||
    clearanceCells>40000||scene.primitives.length>20000)fail('PILOT_SIZE');
 const cuboids=compactB143Cuboids(scene).map(([x,y,z,X,Y,Z,m])=>{
  const [px,pz]=rotated(x,z),[qx,qz]=rotated(X,Z);
  return [Math.min(px,qx),y-baseY,Math.min(pz,qz),Math.max(px,qx),Y-baseY,Math.max(pz,qz),m];
 });
 const placementGeometrySha256=rotationDegrees===0?null:sha(JSON.stringify(
   scene.primitives.map(([x,y,z,m])=>{
    const [px,pz]=rotated(x,z);
    return [px,y-baseY,pz,m];
   }).sort((a,b)=>a[1]-b[1]||a[2]-b[2]||a[0]-b[0])));
 const palette=resolvePalette(scene,verifiedPalette,legacyStoneFallback,unverifiedTestWorldPreview);
 const expectedCounts=MATERIALS.map(n=>palette.materialCounts[n]);
 // The exact complement inside checked columns, independent of cuboid
 // packing. Save runs, not voxel lists, to keep MakeCode source bounded.
 const airRuns=[];
 if(verifyInteriorAir){
  const solid=new Set();
  for(const [x,y,z] of scene.primitives){
   const [px,pz]=rotated(x,z);
   solid.add(key(px,y-baseY,pz));
  }
  for(const [x,z,top] of columns){
   let start=-1;
   for(let y=0;y<=top;y++){
    if(!solid.has(key(x,y,z))){
     if(start<0)start=y;
    }else if(start>=0){
     airRuns.push([x,z,start,y-1]);
     start=-1;
    }
   }
  }
 }
 const lines=[
 '// Auto-generated B143 voxels. Not a live bridge. Test-world COPY ONLY.',
 ...(unverifiedTestWorldPreview?[
  '// UNVERIFIED PREVIEW MATERIALS: speculative blockByName mappings.',
  '// Use ONE dedicated flat TEST WORLD at an unused empty site, never a valuable world.',
  '// These mappings are not evidence or user-attested Education materials.'
 ]:[]),
 '// In Education: press C -> Code Builder -> MakeCode JavaScript -> paste -> Run.',
 '// Reuse the dedicated test world; for NEXT build, stand on ground then chat /tp @s ~256 ~ ~.',
 '// Check unused flat land BEFORE mabset. Then mabset, inspect location, mabbuild, mabverify.',
 '// Back up your test world first. There is NO automatic rollback or world-ID check.',
 'let mabAnchor = player.position()',
 'let mabReady = false',
 'let mabBuilt = false',
 'let mabBusy = false',
 'let mabRows: number[][] = '+JSON.stringify(cuboids),
 'let mabMaterials: number[] = []',
 'let mabExpectedCounts: number[] = '+JSON.stringify(expectedCounts),
 ...palette.used.map(m=>'mabMaterials['+m.id+'] = blocks.blockByName('+JSON.stringify(m.blockName)+')'),
 'function mabAt(x: number, y: number, z: number): Position {',
 '    return positions.add(mabAnchor, pos('+originOffset[0]+'+x,'+originOffset[1]+'+y,'+originOffset[2]+'+z))',
 '}',
 'player.onChat("mabset", function () {',
 '    if (mabBusy) { player.say("HOLD: operation in progress."); return }',
 '    if (mabBuilt) { player.say("Already built. No duplicate run."); return }',
 '    mabAnchor = player.position()',
 '    mabReady = true',
 '    player.say("Test-world anchor saved. Area '+b.width+'x'+b.height+'x'+b.depth+'; type mabbuild explicitly.")',
 '})',
 'player.onChat("mabbuild", function () {',
 '    if (mabBusy || !mabReady || mabBuilt) { player.say("HOLD: busy, not set, or already attempted."); return }',
 '    mabBusy = true',
 '    player.say("Checking '+(columnClearance?'source footprint columns':'empty area')+'. Please do not run mabverify until placement finishes.")',
 ...(columnClearance?[
 '    // Exact source-footprint columns; cavities below roofs must be air too.',
 '    let columns: number[][] = '+JSON.stringify(columns),
 '    for (let i = 0; i < columns.length; i++) {',
 '        let c = columns[i]',
 '        for (let y = 0; y <= c[2]; y++) {',
 '            if (!blocks.testForBlock(AIR, mabAt(c[0], y, c[1]))) {',
 '                mabBusy = false; player.say("HOLD: non-air in source footprint. Wrote zero blocks."); return',
 '            }',
 '        }',
 '        if (blocks.testForBlock(AIR, mabAt(c[0], -1, c[1]))) {',
 '            mabBusy = false; player.say("HOLD: no flat ground support. Wrote zero blocks."); return',
 '        }',
 '    }'
 ]:[
 '    for (let y = 0; y < '+b.height+'; y++) {',
 '        if (y % 2 == 0) player.say("Safety preflight layer " + (y + 1) + " / '+b.height+'")',
 '        for (let z = 0; z < '+b.depth+'; z++) {',
 '            for (let x = 0; x < '+b.width+'; x++) {',
 '                if (!blocks.testForBlock(AIR, mabAt(x, y, z))) {',
 '                    mabBusy = false; player.say("HOLD: non-air in proposed volume. Wrote zero blocks."); return',
 '                }',
 '            }',
 '        }',
 '    }',
 '    for (let z = 0; z < '+b.depth+'; z++) {',
 '        for (let x = 0; x < '+b.width+'; x++) {',
 '            if (blocks.testForBlock(AIR, mabAt(x, -1, z))) {',
 '                mabBusy = false; player.say("HOLD: no flat ground support. Wrote zero blocks."); return',
 '            }',
 '        }',
 '    }',
 ]),
 '    mabBuilt = true',
 '    player.say("Preflight passed. Placing planned blocks now.")',
 '    for (let i = 0; i < mabRows.length; i++) {',
 '        let r = mabRows[i]',
 '        blocks.fill(mabMaterials[r[6]], mabAt(r[0],r[1],r[2]),',
 '            mabAt(r[3],r[4],r[5]), FillOperation.Keep)',
 '    }',
 '    mabBusy = false',
 '    player.say("Placing attempted. Type mabverify; do not run mabbuild again.")',
 '})',
 'player.onChat("mabverify", function () {',
 '    if (mabBusy || !mabBuilt) { player.say("HOLD: busy or no build attempted."); return }',
 '    mabBusy = true',
 '    let mismatch = 0',
 '    let matchedCounts: number[] = [0,0,0,0,0,0,0]',
 '    for (let i = 0; i < mabRows.length; i++) {',
 '        let r = mabRows[i]',
 '        for (let y = r[1]; y <= r[4]; y++) {',
 '            for (let z = r[2]; z <= r[5]; z++) {',
 '                for (let x = r[0]; x <= r[3]; x++) {',
 '                    // A failed blockByName may resolve to AIR; do not count that as a pass.',
 '                    if (!blocks.testForBlock(AIR, mabAt(x,y,z)) && blocks.testForBlock(mabMaterials[r[6]], mabAt(x,y,z))) matchedCounts[r[6]]++',
 '                    else mismatch++',
 '                }',
 '            }',
 '        }',
 '    }',
 ...(verifyInteriorAir?[
 '    let airMismatch = 0',
 '    let airRuns: number[][] = '+JSON.stringify(airRuns),
 '    for (let i = 0; i < airRuns.length; i++) {',
 '        let r = airRuns[i]',
 '        for (let y = r[2]; y <= r[3]; y++) {',
 '            if (!blocks.testForBlock(AIR, mabAt(r[0], y, r[1]))) airMismatch++',
 '        }',
 '    }'
 ]:[]),
 '    mabBusy = false',
 '    let countMismatch = 0',
 '    for (let m = 0; m < 7; m++) if (matchedCounts[m] != mabExpectedCounts[m]) countMismatch++',
 ...(verifyInteriorAir?[
 '    if (mismatch == 0 && countMismatch == 0 && airMismatch == 0) player.say("Positions and material counts match. Planned interior air matches. Inspect access.")',
 '    else player.say("HOLD: " + mismatch + " positions, " + countMismatch + " material counts, " + airMismatch + " planned air mismatch. Inspect test world and its backup.")'
 ]:[
 '    if (mismatch == 0 && countMismatch == 0) player.say("Positions and material counts match. Inspect air/entrances/rooms.")',
 '    else player.say("HOLD: " + mismatch + " positions, " + countMismatch + " material counts mismatch. Restore world backup.")'
 ]),
 '})'
 ];
 const code=lines.join('\n')+'\n';
 if(Buffer.byteLength(code)>180000)fail('MAKECODE_SOURCE_SIZE');
 return {schema:'minecraftaibuilder-r125-education-makecode-pilot-v1',
  status:'OFFLINE_CODE_GENERATED_ONLY',provenance,
  sourceSha256:scene.sourceSha256,geometrySha256:scene.geometrySha256,
  makecodeSourceSha256:sha(Buffer.from(code)),bounds:structuredClone(b),
  ...(rotationDegrees===0?{}:{
   rotationDegrees,placementGeometrySha256,placementGeometryFrame:'SITE_MINIMUM_CORNER_X_EAST_Z_SOUTH',
   offsetFromAnchor:[...originOffset]
  }),
  ...(includeSitePreview?{topSurface}:{}),
  ...(verifyInteriorAir?{checksPlannedAirInFootprint:true,plannedAirChecks:clearanceCells-scene.primitives.length}:{}),
  ...(columnClearance?{clearanceMode:'SOURCE_FOOTPRINT_GROUND_TO_COLUMN_TOP',
   clearanceCells,supportCells:columns.length,
   clearanceScope:'Occupied X/Z columns only, including interior air below their highest voxel; unused columns and air above roofs are not checked'}:{}),
  plannedVoxelCount:scene.primitives.length,plannedCuboids:cuboids.length,
  sourceVerticalOffset:-baseY,
  ...(tightVoxelEnvelope?{sourceHorizontalOffset:[-minX,-minZ],
   envelopeTranslation:rotationDegrees===0?'EXACT_OCCUPIED_B143_VOXELS_ONLY':'EXACT_OCCUPIED_B143_VOXELS_THEN_ROTATED',
   originalDesignBounds:structuredClone(design.bounds)}:{}),
  materialMapping:palette.materialMapping,plannedMaterialCounts:palette.materialCounts,
  plannedBlockCounts:palette.blockCounts,usedMaterials:palette.used,
  verifiedPaletteSha256:palette.profileSha256,
  materialMode:unverifiedTestWorldPreview?'UNVERIFIED_TEST_WORLD_PREVIEW':
   legacyStoneFallback?'EXPLICIT_LEGACY_STONE_FALLBACK':'STRICT_USER_ATTESTED',
  materialWarning:unverifiedTestWorldPreview?
   'DEDICATED FLAT TEST WORLD, UNUSED SITE ONLY: candidate names are NOT verified for Education 26.33 and may be missing, air or wrong textures. Confirm visually and with screenshots. Not approved for valuable worlds.':
   legacyStoneFallback?
   'EXPLICIT LEGACY ONLY: materials collapse to stone. Not a faithful multi-material build.':
   'Extra materials are user-attested, not software-certified in game',
  actualEducationExecution:'NOT_TESTED',requiresUserPasteAndExplicitChat:true,
  backupVerifiedByProgram:false,worldIdentityVerifiedByProgram:false,
  worldContacts:0,worldWrites:0,programExecuted:false,readiness:'NOT_PREPARED',
  BuildPlan:{operations:[]},gates:Array(9).fill('BLOCKED'),
  constructionApproved:false,art:'ART_HOLD',code};
}

