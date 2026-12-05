from pathlib import Path
import os,sys,json,hashlib,subprocess
root=Path(__file__).parent
old=root.parent/'chat_q4_gui_freeze_20261205'
dot=Path(os.environ['LOCALAPPDATA'])/'DotIsolated'
candidate=dot/'MAB-IntegratedComparison-1205'
site=candidate/'site-massing-2314'
engine=dot/'MAB-Studio-0814/product-journey-v25/compiler'
from app.core import ENGINE_FILE
fixed=engine/ENGINE_FILE
sha=lambda b:hashlib.sha256(b).hexdigest()
# Execute the existing, no-model GUI test for both newly supported modes.
base=(old/'verify_gui_freeze.py').read_text(encoding='utf-8-sig')
for kind in ('housing','terrain'):
    script=base.replace('state=root/"test-state"',f'state=root/"test-state-{kind}"')
    if kind=='terrain':
        script=script.replace('s.q4_prepare_btn.invoke()','s.q4_terrain_btn.invoke()')
        script=script.replace('斜面に小さな図書館を作り、道路から閲覧室を通って庭へ出られるようにする。','岩層のある侵食谷を作り、谷底から岩棚の展望地点へ歩けるようにする。')
    script=script.replace('assert r["bounds"]','assert r["generationKind"]=="'+kind+'"\n    assert "landforms" in json.loads(wire)["response_format"]["json_schema"]["schema"]["properties"]\n    assert r["bounds"]')
    p=root/(kind+'-gui-test.py')
    p.write_text(script,encoding='utf-8')
    subprocess.run([sys.executable,str(p)],check=True,timeout=90)
# Use exactly the authored valley object already present in Dot's tested script.
# Extract the local literal only, no runtime runner, model, or original script execution.
v=(site/'valley.mjs').read_text(encoding='utf-8')
literal=v.split('const d=',1)[1].split('\nconst b=',1)[0].rstrip(';')
fixture=root/'valley-fixture.mjs'
fixture.write_text("import fs from 'node:fs';\nconst d="+literal+";\nfs.writeFileSync(process.argv[2],JSON.stringify(d),{flag:'wx'});\n",encoding='utf-8')
subprocess.run(['node',str(fixture),str(root/'valley-design.json')],check=True,timeout=30)
for kind in ('housing','terrain'):
    doc=json.loads((site/'design-authored.json' if kind=='housing' else root/'valley-design.json').read_bytes())
    if kind=='housing':doc['landforms']=[]
    raw=json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(doc)}}]}).encode()
    response=root/(kind+'-offline-fixture.json')
    response.write_bytes(raw)
    brief=root/(kind+'-brief.txt')
    brief.write_text('Offline authored fixture; no model provenance.',encoding='utf-8')
    reviewed=root/(kind+'-reviewed')
    command=['node',str(root/'app/q4_runtime/bounded_facade_to_source.mjs'),str(site/'review-landform.mjs'),str(fixed),str(response),sha(raw),str(brief),str(reviewed),'32,20,32',kind]
    r=subprocess.run(command,check=True,capture_output=True,text=True,encoding='utf-8',timeout=60)
    receipt=json.loads(r.stdout)
    print(json.dumps({k:receipt[k] for k in ('generationKind','origin','geometrySha256','voxels','constructionApproved')}),flush=True)
    test=root.parent/'chat_facade_studio_20261205/studio_roundtrip.py'
    for phase in ('save','reopen'):
        subprocess.run([sys.executable,str(test),phase,'--studio',str(root),'--engine',str(engine),'--source',str(reviewed/'reviewed-source.json'),'--state',str(root/(kind+'-roundtrip')),'--geometry',receipt['geometrySha256']],check=True,timeout=60)
    # Negative caps, wrong SHA, and wrong mode must fail before creating output.
    for suffix,idx,value in [('small-cap',8,'8,8,8'),('bad-sha',5,'0'*64),('wrong-mode',9,'terrain' if kind=='housing' else 'housing')]:
        c=command.copy();c[7]=str(root/(kind+'-'+suffix));c[idx]=value
        failure=subprocess.run(c,capture_output=True,text=True,encoding='utf-8',timeout=60)
        assert failure.returncode!=0 and not Path(c[7]).exists(),suffix
        print(kind,suffix,'REJECT',flush=True)
print('SITE_INTEGRATION_PASS',flush=True)
