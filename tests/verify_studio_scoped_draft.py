"""Cross-check the real Engine-produced *synthetic* output through Studio.
This helper deliberately takes one disposable Engine test artifact directory.
"""
import ast
import copy
from datetime import datetime
import json
from pathlib import Path
import sys
import tempfile
import uuid
from unittest.mock import Mock

from test_generic_real_compiler_roundtrip import GenericRealCompilerRoundtripTests
from app import project_io
from app.generic_run_import import RECEIPT_NAME, read_generic_run
from app.revisions import assert_prepared_edit_scope
from app.project_io import save_unapproved_draft, read_unapproved_draft, restore_previous_draft
from app.v11_source_import import read_external_b143_source
from app.revisions import (GENERIC_AUTHORING_MODE, RevisionStore, assert_changes_within_scope,
                           normalize_edit_scope, compare_scenes)
from app.core import PROJECT_ENGINE_SHAS, V11_ENGINE_SHA, StudioError, run_bridge

# Run production Studio callbacks without a desktop or Tk widget tree.
# Only UI rendering, dialogs, and scheduling are replaced below.
GENERIC_RECEIPT_NAME=RECEIPT_NAME
messagebox=Mock()

def ui_callbacks():
    path=Path(__import__('app').__file__).resolve().parent/'main.py'
    tree=ast.parse(path.read_text(encoding='utf-8-sig'),filename=str(path))
    cls=next(node for node in tree.body if isinstance(node,ast.ClassDef) and node.name=='Studio')
    names={'_open_saved_unapproved_filename','accept_prepared_generic','_import_generic_run',
           '_check_generic_terrain_context','_check_generic_scope','export_draft_source',
           '_is_generic_new_draft','_check_generic_draft_base','_import_generic_draft_run',
           'undo_unapproved_draft'}
    methods=[node for node in cls.body if isinstance(node,ast.FunctionDef) and node.name in names]
    assert {node.name for node in methods}==names
    mock=ast.ClassDef(name='Callbacks',bases=[],keywords=[],body=methods,decorator_list=[])
    env=dict(globals())
    # Newer Studio verifies the exact same file again on the main-thread
    # completion callback. Run that production validator, not a stub.
    if hasattr(project_io, 'confirm_unapproved_draft_snapshot'):
        env['confirm_unapproved_draft_snapshot']=project_io.confirm_unapproved_draft_snapshot
    exec(compile(ast.fix_missing_locations(ast.Module(body=[mock],type_ignores=[])),str(path),'exec'),env)
    return env['Callbacks']

def init_studio(callbacks, compiler, original, history):
    studio=callbacks()
    studio.manager=compiler
    studio.history=history
    studio.current_snapshot=original
    studio.design=copy.deepcopy(original['design'])
    studio.scene=copy.deepcopy(original['scene'])
    studio.pending_revision=None
    studio.busy=studio._closed=False
    studio._confirm_replace_failed_generation=lambda:True
    studio._start=lambda label, work, done:done(work())
    for name in ('_refresh_buttons','_refresh_view','_update_edit_scope_label',
                 'edit_scope_radius','view_mode','status','caption'):
        setattr(studio,name,Mock())
    return studio

root=Path(sys.argv[1]).resolve(strict=True)
read=lambda name:json.loads((root/name).read_text(encoding='utf-8'))
receipt=read(RECEIPT_NAME)
previous=read('PREVIOUS_SOURCE.json')
box=receipt['editBox']
scope=dict(box,selected=[1,1,1],radius=1)
c=GenericRealCompilerRoundtripTests()
c.setUpClass()
with tempfile.TemporaryDirectory() as td:
    c.root=Path(td)
    c.store=RevisionStore(c.root/'draft-history')
    before=c.compile_source(previous)
    original=c.store.commit(previous,before,engine_commit=V11_ENGINE_SHA,
                            authoring_mode=GENERIC_AUTHORING_MODE,expected_head_id=None)
    bindings=dict(expected_prompt=(root/'REQUEST_ORIGINAL.txt').read_text(encoding='utf-8'),
                  expected_model='qwen3:14b',expected_head='a'*40,
                  expected_request_sha=receipt['requestSha256'],
                  bounds_limit=dict(width=32,height=20,depth=32),
                  expected_previous_design=previous,expected_edit_box=box)
    verified=c.accept(root,**bindings)
    assert verified['previousScene']==before
    callbacks=ui_callbacks()
    # Use a disposable folder for the actual save button callback.
    from types import SimpleNamespace
    compiler=SimpleNamespace(active_path=c.manager.active_path,active_sha=V11_ENGINE_SHA,root=c.root)
    studio=init_studio(callbacks,compiler,original,c.store)
    studio.edit_scope=scope
    studio._generic_prepared_request=dict(outDir=str(root),model=bindings['expected_model'],
        mode='revision',headSha=bindings['expected_head'],editBox=box,
        requestSha256=receipt['requestSha256'],effectiveBoundsLimit=bindings['bounds_limit'],
        studioPrompt=bindings['expected_prompt'],studioExpectedHead=original['revisionId'],
        studioParentId=original['revisionId'],studioEditScope=scope,
        studioExpectedHeadSnapshotSha256=original['snapshotSha256'])
    prepared=copy.deepcopy(studio._generic_prepared_request)
    studio.edit_scope=dict(selected=[2,2,2],radius=1,min=[1,1,1],max=[3,3,3])
    assert studio.accept_prepared_generic() is False
    assert studio.pending_revision is None
    assert c.store.head()==original
    messagebox.showwarning.assert_called_once()

    studio.edit_scope=scope
    bad_scope=(dict(selected=[2,2,2],radius=1,min=[1,1,1],max=[3,3,3]))
    start=studio._start
    def change_scope_after_validation(label, work, done):
        result=work()
        studio.edit_scope=bad_scope
        done(result)
    studio._start=change_scope_after_validation
    try:
        studio.accept_prepared_generic()
    except StudioError as exc:
        assert '3D修正範囲が変わりました' in str(exc), str(exc)
    else:
        raise AssertionError('Studio attached a result to a changed selection')
    assert studio.pending_revision is None
    assert studio._generic_prepared_request==prepared
    assert c.store.head()==original

    studio.edit_scope=scope
    studio._start=start
    assert studio.accept_prepared_generic() is True
    assert studio.pending_revision['scene']==verified['scene']
    studio.export_draft_source()
    saved=Path(studio.pending_revision['savedDraftPaths'][0])
    assert saved.is_file()
    reopened=init_studio(callbacks,compiler,original,RevisionStore(c.root/'draft-history'))
    assert reopened._open_saved_unapproved_filename(saved)
    assert reopened.pending_revision['scene']==studio.pending_revision['scene']
    assert reopened.pending_revision['editScope']==scope

    # The same genuine *program* output, still synthetic model input,
    # must also travel the distinct unapproved-base path and preserve Undo.
    unapproved=init_studio(callbacks,compiler,original,RevisionStore(c.root/'draft-history'))
    unapproved.edit_scope=scope
    unapproved.pending_revision=dict(kind='new',design=copy.deepcopy(previous),
        scene=copy.deepcopy(before),expectedHead=original['revisionId'],
        engineSha=V11_ENGINE_SHA,provider='OFFLINE_COMPOSITION',model='',editScope=scope)
    unapproved._generic_prepared_request=dict(prepared,studioDraftRevision=True,
        previousSourceSha256=before['sourceSha256'],previousGeometrySha256=before['geometrySha256'])
    # Studio v14 binds both the history revision ID and exact snapshot. An
    # older harness that omitted the snapshot has to be rejected, not relaxed.
    unapproved.pending_revision['expectedHeadSnapshotSha256']=original['snapshotSha256']
    assert unapproved.accept_prepared_generic() is True
    assert unapproved.pending_revision['kind']=='new'
    assert unapproved.pending_revision['scene']==verified['scene']
    assert unapproved.pending_revision['previousDraft']['scene']==before
    unapproved.export_draft_source()
    saved_with_undo=Path(unapproved.pending_revision['savedDraftPaths'][0])
    assert saved_with_undo!=saved
    undo_session=init_studio(callbacks,compiler,original,RevisionStore(c.root/'draft-history'))
    assert undo_session._open_saved_unapproved_filename(saved_with_undo) is True
    assert undo_session.pending_revision['previousDraft']['scene']==before
    undo_session.undo_unapproved_draft()
    assert undo_session.pending_revision['scene']==before
    assert undo_session.pending_revision['provider']=='OFFLINE_COMPOSITION'
    assert 'previousDraft' not in undo_session.pending_revision
    assert undo_session.history.head()==original
    compiled=reopened.pending_revision['scene']
    delta=assert_changes_within_scope(before,compiled,scope)
    assert {k:delta['counts'][k] for k in ('added','removed','replaced')}==dict(added=1,removed=0,replaced=0)
    head_before=(original['revisionId'],original['snapshotSha256'])
    assert c.store.head()==original
    changed=copy.deepcopy(receipt)
    changed['editBox']['max']=[3,3,3]
    (root/RECEIPT_NAME).write_text(json.dumps(changed),encoding='utf-8')
    try:
        c.accept(root,**bindings)
    except ValueError as exc:
        assert 'scoped request evidence mismatch' in str(exc), str(exc)
    else:
        raise AssertionError('mismatched receipt accepted')
    finally:
        (root/RECEIPT_NAME).write_text(json.dumps(receipt),encoding='utf-8')
    head=c.store.head()
    assert (head['revisionId'],head['snapshotSha256'])==head_before
    assert read_unapproved_draft(saved)[0] == verified['design']
    messagebox.showerror.assert_not_called()
c.doClassCleanups()
print('Real synthetic Engine output imported, scope verified, saved and re-opened; tampered receipt rejected.')
