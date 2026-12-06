from pathlib import Path
import json
root=Path(__file__).parent
c=root/'candidate'
p=c/'review.mjs'
s=p.read_text(encoding='utf-8')
s=s.replace("import {resolveConnectionGraph} from './connection-graph.mjs';","import {resolveConnectionGraph} from './connection-graph.mjs';\nimport {lowerOrderedNetwork} from './ordered-network.mjs';")
old='const itinerary=resolveConnectionGraph(creative.design.rooms,network,creative.design.bounds);'
assert s.count(old)==1
p.write_text(s.replace(old,'const itinerary=resolveConnectionGraph(creative.design.rooms,lowerOrderedNetwork(network,creative.design.rooms,creative.design.bounds),creative.design.bounds);'),encoding='utf-8')
schema=json.loads((c/'folded.schema.json').read_bytes())
old=schema['properties']['network']
vec=old['properties']['envelope']['items']
room={'type':'integer','minimum':0,'maximum':3}
schema['properties']['network']={'type':'object','properties':{
    'width':old['properties']['width'],'material':old['properties']['material'],
    'sequence':{'type':'array','items':{'anyOf':[vec,room]},'minItems':3,'maxItems':8},
    'branches':{'type':'array','items':{'type':'array','prefixItems':[{'type':'integer','minimum':0,'maximum':7},room],'minItems':2,'maxItems':2},'minItems':0,'maxItems':4}},
    'required':['width','material','sequence'],'additionalProperties':False}
(c/'ordered.schema.json').write_text(json.dumps(schema,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
draft=json.loads((c/'folded-prompt-experiment.json').read_bytes())
lines=draft['system'].split('\n')
assert lines[0].startswith('Define each spatial relationship once in network.')
lines[0]='Design one main walkable sequence. network = {"width":3,"material":"stone","sequence":[[x,y,z],0,1,[x,y,z]],"branches":[]}. A three-integer array is an actual outside floor anchor; an integer is a zero-based room index. Start and finish outdoors. Each room appears once, either in the sequence or in a branch [sequenceIndex,roomIndex]. The sequence itself defines every consecutive connection and its direction. MAB derives IDs, endpoints, the canvas envelope, portal faces, exact width, landing positions and step geometry; do not emit these fields. Place exterior anchors outside room shells; choose aligned adjacent room walls with enough overlapping span for width. Direct indoor links allow a shared wall at equal floor height or opposing wall planes one block apart with floor height difference at most one. Larger gaps or rises need an actual intervening outside space. Keep anchors and rooms within bounds. MAB verifies support and three blocks of headroom. Choose width 1 or 3 according to actual use.'
system='\n'.join(lines)
system=system.replace('Network links specify walkable crossings only.','The network sequence specifies walkable crossings only.').replace('Use exterior anchors and outdoor links,','Use an exterior-only sequence,')
system=system.replace('Each room automatically makes an empty shell.','Each room automatically makes an empty shell. Put roof profiles and surfaces intended to cover rooms at room-top, not at floor level.')
draft['system']=system
(c/'ordered-prompt.json').write_text(json.dumps(draft,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
p=root/'app/q4_building_prepare.py'
s=p.read_text(encoding='utf-8')
s=s.replace('"compact-source-boxes.mjs")','"compact-source-boxes.mjs","ordered-network.mjs")')
s=s.replace('"folded.schema.json","folded.gbnf","folded-prompt-experiment.json"','"ordered.schema.json","ordered-prompt.json"')
s=s.replace('/folded.schema.json','/ordered.schema.json').replace('/folded-prompt-experiment.json','/ordered-prompt.json')
start=s.index('    if kind=="housing":',s.index('def build_messages'))
end=s.index('    user=',start)
s=s[:start]+s[end:]
p.write_text(s,encoding='utf-8')
print('ORDERED_ROUTE_INTEGRATED')
