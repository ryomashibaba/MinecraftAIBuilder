from pathlib import Path
import os,sys,json,hashlib,subprocess
root=Path(__file__).parent
base=root.parent
previous=base/'chat_q4_result_20261205'
site=Path(os.environ['LOCALAPPDATA'])/'DotIsolated/MAB-IntegratedComparison-1205/site-massing-2314'
from app.core import ENGINE_FILE
engine=Path(os.environ['LOCALAPPDATA'])/'DotIsolated/MAB-Studio-0814/product-journey-v25/compiler'/ENGINE_FILE
from app.q4_building_prepare import quality_system
sha=lambda b:hashlib.sha256(b).hexdigest()
for kind in ('housing','terrain'):
    test=(previous/(kind+'-gui-test.py')).read_text(encoding='utf-8-sig')
    p=root/(kind+'-gui-test.py');p.write_text(test,encoding='utf-8')
    subprocess.run([sys.executable,str(p)],check=True,timeout=90)
    job=next((root/('final-state-'+kind)/'q4-jobs').iterdir())
    wire=json.loads((job/'wire.json').read_bytes())
    system=wire['messages'][0]['content']
    draft=json.loads((site/(kind+'-prompt-draft.json')).read_bytes())
    assert system==quality_system(draft['system'],kind) and 'Final design check:' in system
    assert wire['max_tokens']==6144 and wire['reasoning_effort']=='low'
    assert not list(job.glob('*.claim'))
    print(json.dumps({'kind':kind,'systemCharsBefore':len(draft['system']),'systemCharsAfter':len(system),'wireSha':sha((job/'wire.json').read_bytes()),'schemaUnchanged':True}),flush=True)
cases=[
 ('library-baseline','housing',base/'chat_library_quality_20261205/baseline',184,184),
 ('library-canopy','housing',base/'chat_library_quality_20261205/canopy',202,200),
 ('library-civic','housing',base/'chat_library_quality_20261205/civic',244,244),
 ('valley-refined','terrain',base/'chat_terrain_quality_20261205/refined',0,0),
]
for name,kind,folder,declared,actual in cases:
    doc=json.loads((folder/'authored.json').read_bytes())
    raw=json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(doc)}}]}).encode()
    response=root/(name+'-offline-fixture.json');response.write_bytes(raw)
    brief=root/(name+'-brief.txt')
    old_source=json.loads((folder/'source.json').read_bytes())
    brief.write_text(old_source['brief'],encoding='utf-8')
    output=root/(name+'-review')
    p=subprocess.run(['node',str(root/'app/q4_runtime/bounded_facade_to_source.mjs'),str(site/'review-landform.mjs'),str(engine),str(response),sha(raw),str(brief),str(output),'32,20,32',kind],check=True,capture_output=True,text=True,encoding='utf-8',timeout=60)
    receipt=json.loads(p.stdout);q=receipt['qualityDiagnostics'];g=q['glazing']
    assert g['declared']==declared and g['intact']==actual and g['adjacentAir']==actual,(name,g)
    assert json.loads((output/'reviewed-source.json').read_bytes())==old_source,'diagnostics changed SOURCE'
    if name=='valley-refined':assert q['exposedMaterialCells']['concrete']==193,q
    assert receipt['constructionApproved'] is False
    print(json.dumps({'name':name,'geometry':receipt['geometrySha256'],'voxels':receipt['voxels'],'glazing':{k:g[k] for k in ('declared','intact','adjacentAir')},'exposed':q['exposedMaterialCells'],'sourceUnchanged':True}),flush=True)
print('QUALITY_FEEDBACK_PASS')
