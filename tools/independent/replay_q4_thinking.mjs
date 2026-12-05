import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const [root,fixed,out]=process.argv.slice(2);
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(sha(fs.readFileSync(fixed)),'477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d');
process.env.Q4_FIXED_B143=fixed;
const rows=[];
for(const name of ['courtyard-house-space-derived','courtyard-house-space-derived-high','courtyard-house-space-derived-xhigh-same-settings-retry']){
 const dir=path.join(root,name), read=f=>fs.readFileSync(path.join(dir,f));
 const manifest=JSON.parse(read('qwen4-frozen-request-desktop.json'));
 const raw=read('qwen4-original-response.json'), packet=JSON.parse(raw);
 const row={name,effort:manifest.body.reasoning_effort,budget:manifest.body.reasoning_budget_tokens,usage:packet.usage,responseSha:sha(raw)};
 try{
  for(const [field,file] of [['shapeExpansionSha256','section-sweeps.mjs'],['compactDecoderSha256','compact-decode.mjs'],['offlineReviewSha256','review.mjs'],['closedStepsSha256','closed-steps.mjs'],['routeReviewSha256','route-review.mjs'],['explicitSpacesSha256','explicit-spaces.mjs'],['layoutSha256','layout.mjs']]) assert.equal(sha(read(file)),manifest[field],'PIN '+file);
  const {check}=await import(pathToFileURL(path.join(dir,'review.mjs')));
  const brief=JSON.parse(manifest.body.messages[1].content).creative_request;
  const {source,report}=check(raw,sha(raw),brief);
  row.compilerPass=true;row.report=report;
  fs.writeFileSync(path.join(out,name+'-replayed-source.json'),JSON.stringify(source,null,2),{flag:'wx'});
 }catch(e){row.compilerPass=false;row.error=String(e)}
 rows.push(row);console.log(JSON.stringify(row));
}
fs.writeFileSync(path.join(out,'historical-thinking-replay.json'),JSON.stringify(rows,null,2),{flag:'wx'});
