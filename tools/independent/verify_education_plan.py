from pathlib import Path
import os,json,copy,time,tkinter as tk,subprocess
from unittest.mock import patch
from app import core,main,education_plan as ep,education_build as eb
root=Path(__file__).parent;base=root.parent
engine=Path(os.environ['LOCALAPPDATA'])/'DotIsolated/MAB-Studio-0814/product-journey-v25/compiler'
fixtures={
 'library':base/'chat_library_quality_20261205/civic/source.json',
 'valley':base/'chat_terrain_quality_20261205/refined/source.json',
 'courtyard':base/'chat_q4_mixed_20261206/courtyard-review/reviewed-source.json',
}
def reject(f,name):
    try:f()
    except (core.StudioError,ValueError,KeyError,IndexError):print(name,'REJECT',flush=True)
    else:raise AssertionError(name)
def blocked(*a,**kw):raise AssertionError('inference/world forbidden')
main.ask_llm=main.verify_loaded_model=main.run_prepared_generic=main.run_education_build=blocked
eb.run_education_build=blocked
main.EducationBuildSession.ensure_started=blocked
assert eb.FORMAL_ART_ADOPTION_VERIFIED is False
reject(eb.require_formal_art_adoption,'formal gate')
rows=[]
for name,source in fixtures.items():
    design=json.loads(source.read_bytes());scene=core.run_bridge(engine,design)
    r=ep.inspect_plan(engine,design,scene,(-37,64,81))
    assert r['blocks']==scene['stats']['voxels'] and r['worldContacts']==r['worldWrites']==0
    rows.append({'name':name,**r});print(json.dumps(rows[-1]),flush=True)
    if name=='library':
        reject(lambda:ep.inspect_plan(engine,design,scene,(0,319,0)),'height overflow')
        reject(lambda:ep.inspect_plan(engine,design,{**scene,'geometrySha256':'0'*64},(0,64,0)),'geometry mismatch')
# Adversarial commands: total count alone must not permit a misplaced or duplicated cell.
p={'sourceSha256':'a'*64,'geometrySha256':'b'*64,'origin':{'x':0,'y':64,'z':0},'layerNames':list(ep.LAYERS),'voxels':2,'primitives':[[0,0,0,0,0],[1,0,0,4,0]]}
r={'sourceSha256':p['sourceSha256'],'geometrySha256':p['geometrySha256'],'origin':p['origin'],'blocks':2,'commands':[{'command':'setblock 0 64 0 minecraft:stone','blocks':1},{'command':'setblock 1 64 0 minecraft:oak_planks','blocks':1}]}
assert ep.verify_plan(p,r)['commands']==2
for name,cmd in [('wrong material','setblock 1 64 0 minecraft:stone'),('outside','setblock 2 64 0 minecraft:oak_planks'),('duplicate','setblock 0 64 0 minecraft:stone'),('extra syntax','setblock 1 64 0 minecraft:oak_planks replace')]:
    bad=copy.deepcopy(r);bad['commands'][1]['command']=cmd
    reject(lambda:ep.verify_plan(p,bad),name)
# Exercise the actual Studio button without any model/world or transport.
state=root/'gui-state';state.mkdir()
class Manager:
    root=state
    active_sha=core.V11_ENGINE_SHA
    active_path=engine
    state={'tracked_branch':core.DEFAULT_BRANCH}
main.EngineManager=Manager
main.Studio.refresh_models=lambda self:None
orig=tk.Tk.__init__
def quiet(self,*a,**kw):orig(self,*a,**kw);self.withdraw()
errors=[];infos=[]
main.messagebox.showerror=lambda a,b,**kw:errors.append(str(b))
main.messagebox.showinfo=lambda a,b,**kw:infos.append(str(b))
with patch.object(tk.Tk,'__init__',quiet):s=main.Studio()
s.after_cancel(s._startup_after)
def finish():
    end=time.monotonic()+40
    while s.busy and time.monotonic()<end:s.update();time.sleep(.02)
    s.update()
    assert not s.busy and not errors,(errors,s.status.get())
try:
    with patch.object(main.filedialog,'askopenfilename',return_value=str(fixtures['library'])):s.import_external_v11_source()
    finish()
    assert str(s.edu_btn.cget('state'))=='disabled'
    assert str(s.edu_plan_btn.cget('state'))=='normal'
    s.use_player_position.set(False);s.place_xyz.set('-37 64 81')
    s.edu_plan_btn.invoke();finish()
    assert infos and '5,106' in infos[-1] and str(rows[0]['commands']) in infos[-1],infos
    assert s.history.head() is None
    assert str(s.edu_btn.cget('state'))=='disabled'
    print('GUI_OFFLINE_PLAN_PASS',flush=True)
finally:
    for ident in s.tk.call('after','info'):s.after_cancel(ident)
    s.destroy()
(root/'results.json').write_text(json.dumps(rows,indent=2),encoding='utf-8')
print('EDUCATION_PLAN_PASS',flush=True)
