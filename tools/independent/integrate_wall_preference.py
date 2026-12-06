from pathlib import Path
import json
root=Path(__file__).parent
def edit(n,a,b):
 p=root/n;s=p.read_text(encoding='utf-8-sig')
 assert s.count(a)==1,(n,a,s.count(a))
 p.write_text(s.replace(a,b),encoding='utf-8')
edit('candidate/review.mjs',"import {deriveWallInserts} from './wall-insert.mjs';","import {deriveWallInserts} from './wall-insert.mjs';\nimport {allocateWallInserts} from './wall-preference.mjs';")
edit('candidate/review.mjs',' const apertures=deriveWallInserts(doc,facade,itinerary);',' const preferred=Array.isArray(network.sequence)&&network.facadePlacement==="preferred";\n const allocated=preferred?allocateWallInserts(doc,facade,itinerary):null;\n const apertures=allocated?allocated.ops:deriveWallInserts(doc,facade,itinerary);')
edit('candidate/review.mjs','report:{route,verifiedCrossings,...(Array.isArray(network.sequence)?{verifiedBranches}:{}),daylightColumns','report:{route,verifiedCrossings,...(Array.isArray(network.sequence)?{verifiedBranches}:{}),...(allocated?{facadeAllocation:allocated.report}:{}),daylightColumns')
edit('candidate/ordered-network.mjs',"assert.ok(keys(net,'material,sequence,width')||keys(net,'branches,material,sequence,width'),'ORDERED_FIELDS');","assert.ok(keys(net,'material,sequence,width')||keys(net,'branches,material,sequence,width')||keys(net,'facadePlacement,material,sequence,width')||keys(net,'branches,facadePlacement,material,sequence,width'),'ORDERED_FIELDS');\n assert.ok(!Object.hasOwn(net,'facadePlacement')||net.facadePlacement==='preferred','ORDERED_FACADE_PLACEMENT');")
# Explicit opt-in in new schema. Historic raw network remains exact.
p=root/'candidate/ordered.schema.json';j=json.loads(p.read_bytes())
net=j['properties']['network']
net['properties']['facadePlacement']={'const':'preferred'}
net['required'].append('facadePlacement')
p.write_text(json.dumps(j,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
p=root/'candidate/ordered-prompt.json';j=json.loads(p.read_bytes())
j['system']=j['system'].replace('"branches":[]}', '"branches":[],"facadePlacement":"preferred"}')
j['system']+='\nFor facade windows, percentage is a preferred location on the specified wall. MAB can move the opening along that wall to the nearest legal free span, while retaining exact width, sill, height, fill and relief. Specify each aperture once; if the same aperture is repeated with identical position, size and fill, MAB combines compatible relief. Conflicting fills or relief are invalid. Do not put a large aperture on a face without enough free wall. Use glass explicitly for glazing. Use lightwells only when you have specified a real glass strip in the roof above the room.'
p.write_text(json.dumps(j,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
edit('app/q4_building_prepare.py','"ordered-network.mjs")','"ordered-network.mjs","wall-preference.mjs")')
edit('app/q4_runtime/bounded_facade_to_source.mjs','if(spec.body.response_format.json_schema.schema.properties.network.properties.sequence)assert.ok(Array.isArray(design.network?.sequence),"ORDERED_RESPONSE_REQUIRED");','if(spec.body.response_format.json_schema.schema.properties.network.properties.sequence)assert.ok(Array.isArray(design.network?.sequence),"ORDERED_RESPONSE_REQUIRED");\n if(spec.body.response_format.json_schema.schema.properties.network.properties.facadePlacement)assert.equal(design.network?.facadePlacement,"preferred","FACADE_PLACEMENT_REQUIRED");')
print('PREFERRED_WALL_PLACEMENT_EXPLICIT')
