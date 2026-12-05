"""Offline source import/export/reopen QA. No model or world operations."""
import argparse
import hashlib
import json
import pathlib
import sys
import time
import tkinter as tk
from unittest.mock import patch

p=argparse.ArgumentParser(description=__doc__)
p.add_argument("phase",choices=("save","reopen"))
p.add_argument("--studio",type=pathlib.Path,required=True)
p.add_argument("--engine",type=pathlib.Path,required=True)
p.add_argument("--source",type=pathlib.Path,required=True)
p.add_argument("--state",type=pathlib.Path,required=True)
p.add_argument("--geometry",required=True)
a=p.parse_args()
sha=lambda f:hashlib.sha256(f.read_bytes()).hexdigest()
sys.path.insert(0,str(a.studio))
from app import core,main
assert sha(a.engine/core.ENGINE_FILE)=="477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d"
source_sha=sha(a.source)
if a.phase=="save":
    a.state.mkdir(exist_ok=False)
else:
    assert a.state.is_dir()
class Manager:
    root=a.state
    active_sha=core.V11_ENGINE_SHA
    active_path=a.engine
    state={"tracked_branch":core.DEFAULT_BRANCH}
main.EngineManager=Manager
def blocked(*args,**kw):
    raise AssertionError("Offline QA: model/world operation forbidden")
main.ask_llm=main.verify_loaded_model=main.run_prepared_generic=main.run_education_build=blocked
main.EducationBuildSession.ensure_started=blocked
main.Studio.refresh_models=lambda self:None
original=tk.Tk.__init__
def quiet(self,*args,**kw):
    original(self,*args,**kw)
    self.withdraw()
tk.Tk.__init__=quiet
errors=[]
main.messagebox.showerror=main.messagebox.showwarning=lambda title,msg,**kw:errors.append(str(msg))
main.messagebox.showinfo=lambda *args,**kw:None
def finish(s):
    deadline=time.monotonic()+35
    while s.busy and time.monotonic()<deadline:
        s.update()
        time.sleep(.02)
    s.update()
    assert not s.busy,"Studio timeout"
    assert not errors,errors
def verify(s):
    assert s.history.head() is None
    scene=s.pending_revision["scene"]
    assert scene["geometrySha256"]==s.preview.scene["geometrySha256"]==a.geometry
    assert not scene["BuildPlan"]["operations"] and scene["worldContacts"]==0
    assert scene["stats"]["voxels"]>0
    return scene
s=main.Studio()
s.after_cancel(s._startup_after)
pointer=a.state/"roundtrip.json"
try:
    if a.phase=="save":
        with patch.object(main.filedialog,"askopenfilename",return_value=str(a.source)):
            s.import_external_v11_source()
        finish(s)
        scene=verify(s)
        sections={}
        for axis,col in (("x",0),("y",1),("z",2)):
            bounds=scene["bounds"]
            level=(bounds["min"+axis.upper()]+bounds["max"+axis.upper()])//2
            s.preview.set_section(axis,level,"low")
            s.preview.view_section_face(axis,"low")
            s.update_idletasks()
            assert s.preview.section_axis==axis and s.preview.section_level==level
            sections[axis]=sum(v[col]<=level for v in scene["primitives"])
            assert 0<sections[axis]<=scene["stats"]["voxels"]
            verify(s)
        s.preview.set_section("y",None,"low")
        s.export_draft_source()
        finish(s)
        verify(s)
        paths=list((a.state/"unapproved-drafts").glob("*.json"))
        assert len(paths)==1,paths
        f=paths[0]
        result={"sourceSha":source_sha,"geometrySha":a.geometry,"voxels":scene["stats"]["voxels"],
                "sections":sections,"draft":f.name,"draftSha":sha(f),"saved":True}
        pointer.write_text(json.dumps(result,indent=2),encoding="utf-8")
    else:
        result=json.loads(pointer.read_text(encoding="utf-8"))
        assert result["sourceSha"]==source_sha and result["geometrySha"]==a.geometry
        assert pathlib.Path(result["draft"]).name==result["draft"]
        f=a.state/"unapproved-drafts"/result["draft"]
        assert sha(f)==result["draftSha"]
        assert s._open_saved_unapproved_filename(f)
        finish(s)
        scene=verify(s)
        assert scene["stats"]["voxels"]==result["voxels"] and sha(f)==result["draftSha"]
        result.update(reopened=True,approvedHistoryUnchanged=True,worldContacts=0,modelPosts=0)
        (a.state/"verified.json").write_text(json.dumps(result,indent=2),encoding="utf-8")
    assert sha(a.source)==source_sha
    print(json.dumps(result,ensure_ascii=True),flush=True)
finally:
    for ident in s.tk.call("after","info"):
        s.after_cancel(ident)
    s.destroy()
