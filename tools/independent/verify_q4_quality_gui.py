from pathlib import Path
import json,os,sys,time,tkinter as tk
from unittest.mock import patch
root=Path(__file__).parent
from app import core,main,q4_completed as completed
engine=Path(os.environ['LOCALAPPDATA'])/'DotIsolated/MAB-Studio-0814/product-journey-v25/compiler'
prior=root.parent/'chat_q4_result_20261205'
for kind in ('housing','terrain'):
    get=lambda r:json.loads((next((r/('final-state-'+kind)/'q4-jobs').iterdir())/'wire.json').read_bytes())
    a,b=get(prior),get(root)
    assert {k:v for k,v in a.items() if k!='messages'}=={k:v for k,v in b.items() if k!='messages'}
    assert a['messages'][1]==b['messages'][1]
for name,expected in [('library-civic','244/244'),('valley-refined','2種')]:
    fixture=root/(name+'-review')
    receipt=json.loads((fixture/'offline-review.json').read_bytes())
    # Deliberately invalid test marker; no claim or execution evidence is fabricated.
    (fixture/completed.RECEIPT).write_bytes(b'OFFLINE_GUI_TEST_ONLY')
    # GUI expects job/reviewed/reviewed-source.json; use new isolated test directory.
    import shutil
    job=root/(name+'-gui-fixture');job.mkdir()
    shutil.copytree(fixture,job/'reviewed')
    (job/completed.RECEIPT).write_bytes(b'OFFLINE_GUI_TEST_ONLY')
    src=(job/'reviewed/reviewed-source.json').read_bytes()
    marker=completed.sha((job/completed.RECEIPT).read_bytes())
    state=root/(name+'-gui-state');state.mkdir()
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
    with patch.object(tk.Tk,'__init__',quiet):s=main.Studio()
    s.after_cancel(s._startup_after)
    try:
        prompt='offline fixture'
        s.prompt.delete('1.0','end');s.prompt.insert('1.0',prompt)
        s._q4_waiting=(job,'0'*64,engine,None,None,prompt)
        with patch.object(completed,'load_completed',return_value=(receipt,src,marker)):
            s._q4_check_ready()
            deadline=time.monotonic()+30
            while s.busy and time.monotonic()<deadline:s.update();time.sleep(.02)
            s.update()
            assert not errors and s.pending_revision is not None,(errors,s.status.get())
            assert expected in s.status.get(),s.status.get()
            assert s.history.head() is None
            assert not list(job.glob('*.claim'))
            print(name,'GUI_DIAGNOSTIC_PASS',expected,flush=True)
    finally:
        for ident in s.tk.call('after','info'):s.after_cancel(ident)
        s.destroy()
print('UNCHANGED_WIRE_SETTINGS_AND_GUI_PASS')
