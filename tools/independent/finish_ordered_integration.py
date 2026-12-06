from pathlib import Path
import os
root=Path(__file__).parent
def replace(name,a,b):
 p=root/name;s=p.read_text(encoding='utf-8-sig');assert s.count(a)==1,(name,a);p.write_text(s.replace(a,b),encoding='utf-8')
replace('candidate/connection-graph.mjs','export function resolveConnectionGraph(rooms,graph,bounds){','export function resolveConnectionGraph(rooms,graph,bounds,{enforceShell=false}={}){')
replace('candidate/connection-graph.mjs','(mixed||paired.size)?candidate=>keepAuthoredShell','(enforceShell||mixed||paired.size)?candidate=>keepAuthoredShell')
replace('candidate/review.mjs','lowerOrderedNetwork(network,creative.design.rooms,creative.design.bounds),creative.design.bounds);','lowerOrderedNetwork(network,creative.design.rooms,creative.design.bounds),creative.design.bounds,{enforceShell:Array.isArray(network.sequence)});')
replace('app/q4_runtime/bounded_facade_to_source.mjs',' const spec=JSON.parse(requestBytes), user=JSON.parse(spec.body.messages[1].content);',' const spec=JSON.parse(requestBytes), user=JSON.parse(spec.body.messages[1].content);\n if(spec.body.response_format.json_schema.schema.properties.network.properties.sequence)assert.ok(Array.isArray(design.network?.sequence),\"ORDERED_RESPONSE_REQUIRED\");')
replace('app/main.py',"        runner = candidate_root / 'graph-massing-2203' / 'qwen4-owned-desktop-replay-once.py'","        runner = candidate_root / 'graph-massing-2203' / 'qwen4-owned-desktop-replay-once.py'\n        if not runner.is_file():\n            runner = Path(os.environ['LOCALAPPDATA']) / 'DotIsolated/MAB-IntegratedComparison-1205/graph-massing-2203/qwen4-owned-desktop-replay-once.py'")
# The existing SHA check still gates the runner, and preparation pins every imported module.
for n in ('housing-gui-regression.py','terrain-gui-regression.py'):
 p=root.parent/'chat_folded_integration_20261206'/n
 s=p.read_text(encoding='utf-8')
 s=s.replace('candidate=dot/"MAB-IntegratedComparison-1205"','candidate=root')
 s=s.replace('assert r["generationKind"]==','assert "sequence" in r["body"]["response_format"]["json_schema"]["schema"]["properties"]["network"]["properties"]\n    assert r["generationKind"]==')
 (root/n).write_text(s,encoding='utf-8')
print('SHELL_AND_STUDIO_PINNED')
