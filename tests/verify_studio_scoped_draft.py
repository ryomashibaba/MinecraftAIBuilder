"""Cross-check the real Engine-produced *synthetic* output through Studio.
This helper deliberately takes one disposable Engine test artifact directory.
"""
import copy
import json
from pathlib import Path
import sys
import tempfile

from test_generic_real_compiler_roundtrip import GenericRealCompilerRoundtripTests
from app.generic_run_import import RECEIPT_NAME
from app.revisions import GENERIC_AUTHORING_MODE, RevisionStore, assert_changes_within_scope
from app.core import V11_ENGINE_SHA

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
    draft,compiled,metadata=c.save_reload(verified,'trial-draft.json',original,scope)
    assert metadata['editScope']==scope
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
    assert json.loads((c.root/'trial-draft.json').read_text(encoding='utf-8'))
c.doClassCleanups()
print('Real synthetic Engine output imported, scope verified, saved and re-opened; tampered receipt rejected.')
