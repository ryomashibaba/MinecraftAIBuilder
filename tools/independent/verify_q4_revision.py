from pathlib import Path
import os,sys,json,hashlib,subprocess,time,tkinter as tk,copy
from unittest.mock import patch
root=Path(__file__).parent
base=root.parent
from app import core,main,q4_completed as completed
from app.revisions import _cells
dot=Path(os.environ['LOCALAPPDATA'])/'DotIsolated'
engine=dot/'MAB-Studio-0814/product-journey-v25/compiler'
fixed=engine/core.ENGINE_FILE
candidate_root=dot/'MAB-IntegratedComparison-1205'
state=root/('revision-state-'+str(time.time_ns()));state.mkdir()
class Manager:
    root=state
    active_sha=core.V11_ENGINE_SHA
    active_path=engine
    state={'tracked_branch':core.DEFAULT_BRANCH}
main.EngineManager=Manager
def blocked(*a,**kw):raise AssertionError('inference/world blocked')
main.ask_llm=main.verify_loaded_model=main.run_prepared_generic=main.run_education_build=blocked
main.EducationBuildSession.ensure_started=blocked
main.Studio.refresh_models=lambda self:None
orig=tk.Tk.__init__
def quiet(self,*a,**kw):orig(self,*a,**kw);self.withdraw()
errors=[];infos=[]
main.messagebox.showerror=lambda a,b,**kw:errors.append(str(b))
main.messagebox.showinfo=lambda a,b,**kw:infos.append(str(b))
with patch.object(tk.Tk,'__init__',quiet):s=main.Studio()
s.after_cancel(s._startup_after)
def finish():
    until=time.monotonic()+40
    while s.busy and time.monotonic()<until:s.update();time.sleep(.02)
    s.update()
    assert not s.busy and not errors,(errors,s.status.get())
sha=lambda b:hashlib.sha256(b).hexdigest()
folder=base/'chat_library_quality_20261205/civic'
try:
    with patch.object(main.filedialog,'askopenfilename',return_value=str(folder/'source.json')):
        s.import_external_v11_source()
    finish()
    before=copy.deepcopy(s.pending_revision['scene'])
    scope={'selected':[9,5,21],'radius':1,'min':[8,4,20],'max':[10,6,22]}
    s.edit_scope=scope
    prompt='閲覧室の選択した照明を金属に変更して。'
    s.prompt.delete('1.0','end');s.prompt.insert('1.0',prompt)
    with patch.object(main.messagebox,'askyesnocancel',return_value=False),patch.object(main.filedialog,'askdirectory',return_value=str(candidate_root)):
        s.revise_btn.invoke()
    finish()
    job=next((state/'q4-jobs').iterdir())
    req=sha((job/'request.json').read_bytes())
    spec=json.loads((job/'request.json').read_bytes())
    user=json.loads(spec['body']['messages'][1]['content'])
    assert user['mode']=='revision' and user['previousGeometrySha256']==before['geometrySha256'] and user['editScope']==scope
    assert json.loads(user['previousDesign'])==s.pending_revision['design']
    assert infos and req in infos[-1] and not list(job.glob('*.claim')),(infos,s.status.get(),s.edit_scope,s.pending_revision['scene']['geometrySha256'],getattr(s,'_q4_waiting',None))
    print('GUI_REVISION_FREEZE_PASS',req,flush=True)
    doc=json.loads((folder/'authored.json').read_bytes())
    doc['details'][4][3]='metal'
    brief=root/'brief.txt';brief.write_text(prompt,encoding='utf-8')
    def convert(name,d,reqsha=req):
        raw=json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(d)}}]}).encode()
        response=root/(name+'.json');response.write_bytes(raw)
        output=state/(name+'-review')
        cmd=['node',str(root/'app/q4_runtime/bounded_facade_to_source.mjs'),str(candidate_root/'connected-courtyards-0014/review.mjs'),str(fixed),str(response),sha(raw),str(brief),str(output),'32,20,32','housing',str(job/'request.json'),reqsha]
        return subprocess.run(cmd,capture_output=True,text=True,encoding='utf-8',timeout=60),output
    result,output=convert('valid',doc)
    assert result.returncode==0,result.stderr
    receipt=json.loads(result.stdout)
    invalid=copy.deepcopy(doc);invalid['details'][5][3]='metal'
    for name,data,h,code in [('outside',invalid,req,'REVISION_OUTSIDE_CHANGED'),('wrong-request',doc,'0'*64,'REVISION_REQUEST_SHA')]:
        r,o=convert(name,data,h)
        assert r.returncode!=0 and code in r.stderr and not o.exists(),(name,r.stderr)
        print(name,'REJECT',flush=True)
    # Move only offline reviewed geometry to the job. No executable claim or valid receipt.
    import shutil
    shutil.copytree(output,job/'reviewed')
    (job/completed.RECEIPT).write_bytes(b'OFFLINE_TEST_ONLY')
    marker=sha((job/completed.RECEIPT).read_bytes())
    raw_source=(job/'reviewed/reviewed-source.json').read_bytes()
    with patch.object(completed,'load_completed',side_effect=AssertionError('stale scope was accepted')):
        s.edit_scope=None;s._q4_check_ready();assert not s.busy
    s.edit_scope=scope
    with patch.object(completed,'load_completed',return_value=(receipt,raw_source,marker)):
        s._q4_check_ready();finish()
    after=s.pending_revision['scene']
    b,a=_cells(before),_cells(after)
    changed={p for p in a.keys()|b.keys() if a.get(p)!=b.get(p)}
    assert changed=={(9,5,21),(9,5,22)},changed
    assert s.pending_revision['previousDraft']['scene']['geometrySha256']==before['geometrySha256']
    catalogs=[]
    s._show_saved_draft_catalog=lambda *a:catalogs.append(a)
    with patch.object(main.messagebox,'askyesno',return_value=True):s.switch_draft_btn.invoke()
    finish()
    draft=next((state/'unapproved-drafts').glob('*.json'))
    saved=draft.read_bytes()
    assert s._open_saved_unapproved_filename(draft)
    finish()
    assert s.pending_revision['scene']['geometrySha256']==after['geometrySha256']
    s.undo_unapproved_draft();finish()
    assert s.pending_revision['scene']['geometrySha256']==before['geometrySha256']
    assert draft.read_bytes()==saved and s.history.head() is None
    assert not list(job.glob('*.claim'))
    print(json.dumps({'changedCells':len(changed),'saveReopenUndo':True,'outsideRejected':True,'originalGeometryRestored':True,'modelPosts':0,'worldContacts':0,'preflight':infos[-1].splitlines()[-2] if infos else None}),flush=True)
finally:
    for ident in s.tk.call('after','info'):s.after_cancel(ident)
    s.destroy()
