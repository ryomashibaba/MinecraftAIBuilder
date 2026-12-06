from pathlib import Path
import os,json,hashlib,subprocess,sys
root=Path(__file__).parent;base=root.parent
dot=Path(os.environ['LOCALAPPDATA'])/'DotIsolated'
candidate=dot/'MAB-IntegratedComparison-1205'
latest=candidate/'MAB-0914-source-budget'
from app.core import ENGINE_FILE
engine=dot/'MAB-Studio-0814/product-journey-v25/compiler'/ENGINE_FILE
sha=lambda b:hashlib.sha256(b).hexdigest()
cases=[]
for name,kind,folder in [('library','housing',base/'chat_library_quality_20261205/civic'),('valley','terrain',base/'chat_terrain_quality_20261205/refined')]:
    cases.append((name,kind,json.loads((folder/'authored.json').read_bytes()),json.loads((folder/'source.json').read_bytes())['brief'],json.loads((folder/'source.json').read_bytes())))
home=json.loads((latest/'raised-home-wire.json').read_bytes())
home['lightwells']=[1]
home['banked']=[['z',0,'stone',[[25,2],[27,3],[29,5],[31,4]],[[18,0],[25,1],[31,0]],['accent',1]]]
cases.append(('graded-lightwell','housing',home,'Hand-authored valley bank comparison',json.loads((latest/'home-graded.json').read_bytes())))
rows=[]
for name,kind,doc,brief,expected in cases:
    raw=json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(doc)}}]}).encode()
    response=root/(name+'-fixture.json');response.write_bytes(raw)
    b=root/(name+'-brief.txt');b.write_text(brief,encoding='utf-8')
    o=root/(name+'-review')
    r=subprocess.run(['node',str(root/'app/q4_runtime/bounded_facade_to_source.mjs'),str(latest/'review.mjs'),str(engine),str(response),sha(raw),str(b),str(o),'32,20,32',kind],capture_output=True,text=True,encoding='utf-8',timeout=60)
    assert r.returncode==0,(name,r.stderr)
    receipt=json.loads(r.stdout);source=json.loads((o/'reviewed-source.json').read_bytes())
    # Compare actual fixed-compiler primitives, not the authoring metadata.
    from app.core import run_bridge
    a=run_bridge(engine.parents[2],expected);c=run_bridge(engine.parents[2],source)
    assert a['primitives']==c['primitives'],name
    assert receipt['constructionApproved'] is False
    q=receipt['qualityDiagnostics']
    row={'name':name,'voxels':receipt['voxels'],'elements':len(source['elements']),'daylightColumns':receipt['report']['daylightColumns'],'crossings':receipt['report']['verifiedCrossings'],'voxelPayloadSha256':q['voxelPayloadSha256'],'exactCells':True}
    rows.append(row);print(json.dumps(row),flush=True)
    if name=='graded-lightwell':
        for phase in ('save','reopen'):
            subprocess.run([sys.executable,str(base/'chat_facade_studio_20261205/studio_roundtrip.py'),phase,'--studio',str(root),'--engine',str(engine.parents[2]),'--source',str(o/'reviewed-source.json'),'--state',str(root/'graded-roundtrip'),'--geometry',receipt['geometrySha256']],check=True,timeout=60)
(root/'integration-results.json').write_text(json.dumps(rows,indent=2),encoding='utf-8')
print('FOLDED_INTEGRATION_PASS')
