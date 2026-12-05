// Offline bridge: a trusted local facade reviewer + a SHA-bound response -> B143 SOURCE.
// Does not start a model, prove response provenance, or authorize construction.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const sha=b=>createHash('sha256').update(b).digest('hex');
const [reviewer,engine,input,expected,briefFile,output,xyz]=process.argv.slice(2);
assert.equal(process.argv.length,9,'Usage: node facade_to_source.mjs reviewer.mjs fixed-b143.mjs response.json response-sha256 brief.txt new-output-directory X,Y,Z');
assert.match(expected,/^[0-9a-f]{64}$/,'RESPONSE_SHA_FORMAT');
const readBounded=(p,limit)=>{const fd=fs.openSync(p,'r');try{assert.ok(fs.fstatSync(fd).isFile(),'NOT_FILE');const buf=Buffer.alloc(limit+1);let n=0;while(n<buf.length){const k=fs.readSync(fd,buf,n,buf.length-n,null);if(!k)break;n+=k;}assert.ok(n<=limit,'FILE_LIMIT');return buf.subarray(0,n);}finally{fs.closeSync(fd);}};
const raw=readBounded(input,4194303);
assert.equal(sha(raw),expected,'RESPONSE_SHA_MISMATCH');
const brief=readBounded(briefFile,8192).toString('utf8').replace(/^\uFEFF/,'').trim();
assert.ok(brief.length>0&&brief.length<=500,'BRIEF_LIMIT');
const packet=JSON.parse(raw);
assert.ok(packet.choices?.length===1&&packet.choices[0].finish_reason==='stop','RESPONSE_INCOMPLETE');
const fixed=path.resolve(engine);
assert.equal(sha(fs.readFileSync(fixed)),'477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d','B143_SHA');
process.env.Q4_FIXED_B143=fixed;
const {reviewFacadeDraft}=await import(pathToFileURL(path.resolve(reviewer)).href);
const {compileDesign,verifyCompiled}=await import(pathToFileURL(fixed).href);
const {source,report}=reviewFacadeDraft(raw,expected,brief);
const cap=xyz.split(',').map(Number);
assert.ok(cap.length===3&&cap.every((v,i)=>Number.isSafeInteger(v)&&v>=8&&v<=[32,20,32][i]),'XYZ_CAP');
assert.ok(['width','height','depth'].every((k,i)=>Number.isSafeInteger(source.bounds[k])&&source.bounds[k]<=cap[i]),'SOURCE_EXCEEDS_REQUESTED_XYZ');
const scene=compileDesign(source);
assert.equal(verifyCompiled(source,scene),true);
assert.equal(scene.geometrySha256,report.geometrySha256);
assert.equal(scene.worldContacts,0);
assert.deepEqual(scene.BuildPlan.operations,[]);
assert.equal(sha(readBounded(input,4194303)),expected,'INPUT_CHANGED');
const sourceBytes=Buffer.from(JSON.stringify(source,null,2));
const receipt={schema:'mab-offline-facade-review-v1',origin:'RESPONSE_PROVENANCE_NOT_VERIFIED',responseSha256:expected,sourceFileSha256:sha(sourceBytes),sourceSha256:scene.sourceSha256,geometrySha256:scene.geometrySha256,voxels:scene.stats.voxels,report,constructionApproved:false};
fs.mkdirSync(output); // unique directory only, never overwrite an existing result
fs.writeFileSync(path.join(output,'reviewed-source.json'),sourceBytes,{flag:'wx'});
fs.writeFileSync(path.join(output,'offline-review.json'),JSON.stringify(receipt,null,2),{flag:'wx'});
console.log(JSON.stringify(receipt));
