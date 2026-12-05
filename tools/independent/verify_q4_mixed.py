from pathlib import Path
import os,sys,json,hashlib,subprocess
root=Path(__file__).parent
base=root.parent
prior=base/'chat_q4_quality_feedback_20261205'
dot=Path(os.environ['LOCALAPPDATA'])/'DotIsolated'
candidate=dot/'MAB-IntegratedComparison-1205'
mixed=candidate/'connected-courtyards-0014'
from app.core import ENGINE_FILE
from app.q4_building_prepare import quality_system,prompt_path,schema_path
engine=dot/'MAB-Studio-0814/product-journey-v25/compiler'/ENGINE_FILE
sha=lambda b:hashlib.sha256(b).hexdigest()
for kind in ('housing','terrain'):
    test=(prior/(kind+'-gui-test.py')).read_text(encoding='utf-8-sig')
    p=root/(kind+'-gui-test.py');p.write_text(test,encoding='utf-8')
    subprocess.run([sys.executable,str(p)],check=True,timeout=90)
    job=next((root/('final-state-'+kind)/'q4-jobs').iterdir())
    wire=json.loads((job/'wire.json').read_bytes())
    system=wire['messages'][0]['content']
    draft=json.loads((candidate/prompt_path(kind)).read_bytes())
    assert system==quality_system(draft['system'],kind) and 'Final design check:' in system
    assert wire['max_tokens']==6144 and wire['reasoning_effort']=='low'
    assert not list(job.glob('*.claim'))
    if kind=='housing':
        assert 'For an outdoor-to-outdoor connection' in system
        assert 'anyOf' in wire['response_format']['json_schema']['schema']['properties']['network']['properties']['links']['items']
    print(kind,'GUI_MIXED_FREEZE_PASS',flush=True)
# Extract only Dot's hand-authored fixture literal. Do not run the test's exporter.
t=(mixed/'courtyard.test.mjs').read_text(encoding='utf-8')
literal=t[t.index('const design='):t.index('const run=')]
p=root/'courtyard-fixture.mjs'
p.write_text("import fs from 'node:fs';\n"+literal+"\nconst [grade]=d.design.ops; d.design.ops=d.design.ops.slice(1,3); d.landforms=[[grade[3],0,grade[2],grade[5].map(([at,x,y,w,h])=>[at,x,w,y+h])]]; d.facade=[[0,'-x',25,3,2,2,'glass'],[1,'+x',50,5,2,2,'glass']]; fs.writeFileSync(process.argv[2],JSON.stringify(d),{flag:'wx'});",encoding='utf-8')
subprocess.run(['node',str(p),str(root/'courtyard-design.json')],check=True,timeout=30)
cases=[
 ('library-baseline','housing',base/'chat_library_quality_20261205/baseline'),
 ('library-canopy','housing',base/'chat_library_quality_20261205/canopy'),
 ('library-civic','housing',base/'chat_library_quality_20261205/civic'),
 ('valley-refined','terrain',base/'chat_terrain_quality_20261205/refined'),
 ('courtyard','housing',None)
]
for name,kind,folder in cases:
    doc=json.loads((folder/'authored.json' if folder else root/'courtyard-design.json').read_bytes())
    raw=json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(doc)}}]}).encode()
    response=root/(name+'-offline-fixture.json');response.write_bytes(raw)
    brief=root/(name+'-brief.txt')
    old_source=json.loads((folder/'source.json').read_bytes()) if folder else None
    brief.write_text(old_source['brief'] if folder else 'Offline open courtyard between offset buildings',encoding='utf-8')
    output=root/(name+'-review')
    cmd=['node',str(root/'app/q4_runtime/bounded_facade_to_source.mjs'),str(mixed/'review.mjs'),str(engine),str(response),sha(raw),str(brief),str(output),'32,20,32',kind]
    p=subprocess.run(cmd,capture_output=True,text=True,encoding='utf-8',timeout=60)
    if p.returncode:
        print(name,'FAIL',p.stderr,flush=True)
        raise SystemExit(1)
    receipt=json.loads(p.stdout);r=receipt['report'];g=receipt['qualityDiagnostics']['glazing']
    assert receipt['constructionApproved'] is False
    old_geo=json.loads((folder/'report.json').read_bytes()).get('geometrySha256') or json.loads((folder/'report.json').read_bytes()).get('geometry') if folder else '9129b03c518412934b3a815209d92fde03bcceec80c6cedc4e57ef32cfe7f789'
    assert receipt['geometrySha256']==old_geo,(name,old_geo,receipt['geometrySha256'])
    if name=='courtyard':
        assert r['spaceOrder']==['entry','gallery','court','walkway','studio','lookout']
        assert r['verifiedCrossings']==4 and all(x['filled']==0 for x in r['rooms'])
    print(json.dumps({'name':name,'geometry':receipt['geometrySha256'],'voxels':receipt['voxels'],'routeSteps':r['route']['steps'],'crossings':r['verifiedCrossings'],'glazing':{k:g[k] for k in ('declared','intact','adjacentAir')},'geometryUnchanged':True}),flush=True)
    if name=='courtyard':
        for phase in ('save','reopen'):
            subprocess.run([sys.executable,str(base/'chat_facade_studio_20261205/studio_roundtrip.py'),phase,'--studio',str(root),'--engine',str(engine.parents[2]),'--source',str(output/'reviewed-source.json'),'--state',str(root/'courtyard-roundtrip'),'--geometry',receipt['geometrySha256']],check=True,timeout=60)
print('MIXED_INTEGRATION_PASS')
