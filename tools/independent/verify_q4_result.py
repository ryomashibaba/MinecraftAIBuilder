from pathlib import Path
import os,sys,json,hashlib,shutil,subprocess,time,tkinter as tk
from unittest.mock import patch
root=Path(__file__).parent
prior=root.parent/'chat_site_integration_20261205'
from app import core,main,q4_completed as completed
engine=Path(os.environ['LOCALAPPDATA'])/'DotIsolated/MAB-Studio-0814/product-journey-v25/compiler'
fixed=engine/core.ENGINE_FILE
# Fresh GUI requests with the new implementation, never execute them.
for kind in ('housing','terrain'):
    test=(prior/(kind+'-final-gui-test.py')).read_text(encoding='utf-8')
    p=root/(kind+'-gui-test.py');p.write_text(test,encoding='utf-8')
    subprocess.run([sys.executable,str(p)],check=True,timeout=90)
def reject(fn,label):
    try:fn()
    except (ValueError,OSError,KeyError,IndexError):print(label,'REJECT',flush=True)
    else:raise AssertionError(label)
for kind in ('housing','terrain'):
    state=root/('final-state-'+kind)
    job=next((state/'q4-jobs').iterdir())
    req=completed.sha((job/'request.json').read_bytes())
    reject(lambda:completed.load_completed(job,req,fixed),kind+' unexecuted job')
    assert not list(job.glob('*.claim'))
    # Fixture is not an execution record. No claims or approvals created.
    fixture=root/('offline-'+kind);fixture.mkdir()
    shutil.copyfile(prior/(kind+'-offline-fixture.json'),fixture/'qwen4-original-response.json')
    shutil.copytree(prior/(kind+'-reviewed'),fixture/'reviewed')
    raw_sha=completed.sha((fixture/'qwen4-original-response.json').read_bytes())
    spec={'generationKind':kind,'bounds':{'width':32,'height':20,'depth':32}}
    review,source,rsha=completed.validate_review(fixture,req,raw_sha,spec)
    reject(lambda:completed.validate_review(fixture,req,'0'*64,spec),kind+' wrong response')
    reject(lambda:completed.validate_review(fixture,req,raw_sha,{**spec,'bounds':{'width':8,'height':8,'depth':8}}),kind+' bounds')
    # Pure evidence checks; synthetic dictionaries only, no on-disk run evidence.
    records=[{'requestSha':req,'responseSha':raw_sha,'modelPosts':1},{'modelPosts':1,'retryCount':0,'locksReleased':True,'guardStop':None,'worldWrites':0}]
    completed.runner_evidence(records,req,raw_sha)
    reject(lambda:completed.runner_evidence([records[0],{**records[1],'locksReleased':False}],req,raw_sha),kind+' cleanup failed')
    reject(lambda:completed.runner_evidence([records[0],{**records[1],'guardStop':'fixture-stop'}],req,raw_sha),kind+' guard stop')
    reject(lambda:completed.runner_evidence([records[0],{**records[1],'modelPosts':2}],req,raw_sha),kind+' extra post')
    # Exercise real GUI import and compiler after a mocked evidence boundary.
    # Marker is deliberately not a valid completed receipt.
    (fixture/completed.RECEIPT).write_bytes(b'OFFLINE_GUI_TEST_ONLY')
    marker_sha=completed.sha((fixture/completed.RECEIPT).read_bytes())
    class Manager:
        root=state
        active_sha=core.V11_ENGINE_SHA
        active_path=engine
        state={'tracked_branch':core.DEFAULT_BRANCH}
    main.EngineManager=Manager
    def blocked(*a,**kw):raise AssertionError('model/world blocked')
    main.ask_llm=main.verify_loaded_model=main.run_prepared_generic=main.run_education_build=blocked
    main.EducationBuildSession.ensure_started=blocked
    main.Studio.refresh_models=lambda self:None
    orig=tk.Tk.__init__
    def quiet(self,*a,**kw):orig(self,*a,**kw);self.withdraw()
    errors=[]
    main.messagebox.showerror=lambda a,b,**kw:errors.append(str(b))
    main.messagebox.showinfo=lambda *a,**kw:None
    with patch.object(tk.Tk,'__init__',quiet):
        s=main.Studio()
    s.after_cancel(s._startup_after)
    try:
        prompt='offline fixture'
        s.prompt.delete('1.0','end');s.prompt.insert('1.0',prompt)
        s._q4_waiting=(fixture,req,engine,None,None,'different prompt')
        with patch.object(completed,'load_completed',side_effect=AssertionError('stale context read')):
            s._q4_check_ready()
        assert not s.busy and s.pending_revision is None
        s._q4_waiting=(fixture,req,engine,None,None,prompt)
        with patch.object(completed,'load_completed',return_value=(review,source,marker_sha)) as evidence:
            s._q4_check_ready()
            deadline=time.monotonic()+30
            while s.busy and time.monotonic()<deadline:s.update();time.sleep(.02)
            s.update()
            assert not errors and s.pending_revision is not None and evidence.call_count==1,(errors,s.status.get())
            scene=s.pending_revision['scene']
            assert scene['geometrySha256']==review['geometrySha256']==s.preview.scene['geometrySha256']
            assert s.history.head() is None and not scene['BuildPlan']['operations'] and scene['worldContacts']==0
            s._q4_check_ready()
            assert evidence.call_count==1
        assert not list(fixture.glob('*.claim')) and not list(job.glob('*.claim'))
        print(json.dumps({'kind':kind,'guiImportWithMockedEvidence':True,'voxels':scene['stats']['voxels'],'stalePromptProtected':True,'singleImport':True,'modelPosts':0,'worldContacts':0}),flush=True)
    finally:
        for ident in s.tk.call('after','info'):s.after_cancel(ident)
        s.destroy()
print('RESULT_PATH_OFFLINE_PASS')
