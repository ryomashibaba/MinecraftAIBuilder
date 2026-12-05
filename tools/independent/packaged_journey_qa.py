"""Explicit QA-only frozen journey. Hand-authored response; no execution approval."""
from pathlib import Path
import argparse,os,sys,json,time,copy,hashlib,subprocess,traceback,shutil
from unittest.mock import patch
def run(studio,argv):
    p=argparse.ArgumentParser()
    for name in ('out','engine','candidate','fixture'):p.add_argument('--'+name,type=Path,required=True)
    a=p.parse_args(argv)
    a.out.mkdir(exist_ok=False)
    report={'result':'FAIL','frozen':bool(getattr(sys,'frozen',False)),'worldContacts':0,'worldWrites':0,'modelPosts':0,'checks':{}}
    root=None
    try:
        from app import core,education_build as eb,q4_completed as completed
        from app.release_runtime import verify_packaged_runtime
        from app.revisions import _cells
        from app.native_viewer import NativeVoxelPreview
        from app.native_selfcheck import _image_signature
        report['runtime']=verify_packaged_runtime()
        assert report['frozen'] and report['runtime']['packagedRuntimeVerified']
        m=sys.modules[studio.__module__]
        class Manager:
            root=a.out/'state'
            active_sha=core.V11_ENGINE_SHA
            active_path=a.engine
            state={'tracked_branch':core.DEFAULT_BRANCH}
        Manager.root.mkdir()
        m.EngineManager=Manager
        def blocked(*args,**kw):raise AssertionError('QA forbidden model or world action')
        for n in ('ask_llm','verify_loaded_model','run_prepared_generic','run_education_build','run_v11_studio_generation','run_education_readonly','sync_v11_github_ready_source'):
            setattr(m,n,blocked)
        eb.run_education_build=blocked
        eb.EducationBuildSession.ensure_started=blocked
        studio.refresh_models=lambda self:None
        errors=[];infos=[]
        m.messagebox.showerror=lambda x,y,**kw:errors.append(str(y))
        m.messagebox.showinfo=lambda x,y,**kw:infos.append(str(y))
        root=studio();root.after_cancel(root._startup_after)
        root.geometry('1100x850+-2100+-2100')
        root.update()
        assert isinstance(root.preview,NativeVoxelPreview)
        def finish():
            end=time.monotonic()+60
            while root.busy and time.monotonic()<end:root.update();time.sleep(.02)
            root.update()
            assert not root.busy and not errors,(errors,root.status.get())
        def prompt(s):
            root.prompt.delete('1.0','end');root.prompt.insert('1.0',s)
        sha=lambda b:hashlib.sha256(b).hexdigest()
        for kind,btn,brief,cap in [('housing',root.q4_prepare_btn,'斜面に小さな図書館を作り、道路から閲覧室を通って庭へ出られるようにする。','24,16,28'),('terrain',root.q4_terrain_btn,'侵食谷と歩道を作る。','32,20,32')]:
            prompt(brief);prev=set((Manager.root/'q4-jobs').glob('*'))
            with patch.object(m.simpledialog,'askstring',return_value=cap),patch.object(m.filedialog,'askdirectory',return_value=str(a.candidate)):btn.invoke()
            finish()
            jobs=set((Manager.root/'q4-jobs').glob('*'))-prev
            assert len(jobs)==1,(kind,jobs,infos)
            job=jobs.pop();raw=(job/'request.json').read_bytes();spec=json.loads(raw)
            assert spec['generationKind']==kind and spec['wireSha256']==sha((job/'wire.json').read_bytes())
            assert spec['status']=='AWAITING_INDIVIDUAL_APPROVAL' and sha(raw) in infos[-1] and not list(job.glob('*.claim'))
            report['checks'][kind]={'wireSha':spec['wireSha256'],'preflight':infos[-1].splitlines()[-2]}
        with patch.object(m.filedialog,'askopenfilename',return_value=str(a.fixture/'source.json')):root.import_external_v11_source()
        finish()
        before=copy.deepcopy(root.pending_revision['scene'])
        root.preview.draw();assert root.preview._visible_count==5106;_image_signature(root.preview)
        root.use_player_position.set(False);root.place_xyz.set('-37 64 81');root.edu_plan_btn.invoke();finish()
        assert '5,106' in infos[-1] and '112' in infos[-1] and str(root.edu_btn.cget('state'))=='disabled'
        report['checks']['education']={'blocks':5106,'commands':112,'gateClosed':True}
        scope={'selected':[9,5,21],'radius':1,'min':[8,4,20],'max':[10,6,22]}
        root.edit_scope=scope;brief='閲覧室の選択した照明を金属に変更して。';prompt(brief)
        prev=set((Manager.root/'q4-jobs').glob('*'))
        with patch.object(m.messagebox,'askyesnocancel',return_value=False),patch.object(m.filedialog,'askdirectory',return_value=str(a.candidate)):root.revise_btn.invoke()
        finish()
        job=(set((Manager.root/'q4-jobs').glob('*'))-prev).pop()
        req=sha((job/'request.json').read_bytes());spec=json.loads((job/'request.json').read_bytes())
        user=json.loads(spec['body']['messages'][1]['content'])
        assert user['mode']=='revision' and user['previousGeometrySha256']==before['geometrySha256'] and user['editScope']==scope
        doc=json.loads((a.fixture/'authored.json').read_bytes());doc['details'][4][3]='metal'
        briefpath=a.out/'brief.txt';briefpath.write_text(brief,encoding='utf-8')
        converter=Path(sys._MEIPASS)/'app/q4_runtime/bounded_facade_to_source.mjs'
        def convert(label,d):
            raw=json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(d)}}]}).encode()
            response=a.out/(label+'.json');response.write_bytes(raw)
            output=a.out/(label+'-review')
            cmd=[core.node_binary(),str(converter),str(a.candidate/'connected-courtyards-0014/review.mjs'),str(a.engine/core.ENGINE_FILE),str(response),sha(raw),str(briefpath),str(output),'32,20,32','housing',str(job/'request.json'),req]
            return subprocess.run(cmd,capture_output=True,text=True,encoding='utf-8',timeout=60,creationflags=0x08000000),output
        r,o=convert('valid',doc);assert r.returncode==0,r.stderr
        receipt=json.loads(r.stdout)
        invalid=copy.deepcopy(doc);invalid['details'][5][3]='metal'
        bad,bo=convert('outside',invalid);assert bad.returncode!=0 and 'REVISION_OUTSIDE_CHANGED' in bad.stderr and not bo.exists()
        shutil.copytree(o,job/'reviewed')
        (job/completed.RECEIPT).write_bytes(b'OFFLINE_TEST_ONLY')
        marker=sha((job/completed.RECEIPT).read_bytes())
        src=(job/'reviewed/reviewed-source.json').read_bytes()
        # Never fabricate a valid execution receipt or approval.
        with patch.object(completed,'load_completed',return_value=(receipt,src,marker)):
            root._q4_check_ready();finish()
        after=root.pending_revision['scene'];b,c=_cells(before),_cells(after)
        changed={pos for pos in c.keys()|b.keys() if c.get(pos)!=b.get(pos)}
        assert changed=={(9,5,21),(9,5,22)},changed
        root.preview.draw();_image_signature(root.preview)
        root._show_saved_draft_catalog=lambda *args:None
        with patch.object(m.messagebox,'askyesno',return_value=True):root.switch_draft_btn.invoke()
        finish();draft=next((Manager.root/'unapproved-drafts').glob('*.json'));saved=draft.read_bytes()
        assert root._open_saved_unapproved_filename(draft);finish()
        assert root.pending_revision['scene']['geometrySha256']==after['geometrySha256']
        root.undo_unapproved_draft();finish()
        assert root.pending_revision['scene']['geometrySha256']==before['geometrySha256'] and draft.read_bytes()==saved
        assert root.history.head() is None and not list(Manager.root.rglob('*.claim'))
        report['checks']['revision']={'changedCells':2,'outsideRejected':True,'saveReopenUndo':True,'mockedExecutionEvidence':True}
        report['result']='PASS'
    except Exception:
        report['traceback']=traceback.format_exc()[-5000:]
    finally:
        if root is not None:
            for i in root.tk.call('after','info'):root.after_cancel(i)
            root.destroy()
        (a.out/'report.json').write_text(json.dumps(report,indent=2,ensure_ascii=True),encoding='utf-8')
    return 0 if report['result']=='PASS' else 1
