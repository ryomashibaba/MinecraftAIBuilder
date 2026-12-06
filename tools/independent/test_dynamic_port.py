import importlib.util,sys,json,socket,os,unittest,tempfile
from pathlib import Path
from unittest.mock import patch
root=Path(__file__).parent
spec=importlib.util.spec_from_file_location('dynamic_runner',root/'graph-massing-2203/qwen4-owned-desktop-replay-once.py')
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
class FakeOwner:
 def __init__(self,listeners=None):self.listeners=listeners or {}
 def _listener_pid(self,p,allow_absent=True):return self.listeners.get(p)
 def _windows_process_identity_state(self,p):return ('RUNNING',101)
class Gate(unittest.TestCase):
 def test_idle_host_and_owned_model(self):
  with patch.object(r,'process_rows',return_value=[{'ProcessId':8},{'ProcessId':9}]),patch.object(r,'verified_idle_strata',return_value=8),patch.object(r,'http',return_value=b'{"models":[]}'):
   r.check_competing(FakeOwner({47831:7,11434:6}),own_pid=9)
   with self.assertRaisesRegex(RuntimeError,'competing inference process'):r.check_competing(FakeOwner({47831:7,11434:6}))
 def test_unverified_or_active_host(self):
  with patch.object(r,'process_rows',return_value=[{'ProcessId':8}]),patch.object(r,'verified_idle_strata',side_effect=RuntimeError('Strata host not proven idle')):
   with self.assertRaisesRegex(RuntimeError,'not proven idle'):r.check_competing(FakeOwner({47831:7}))
 def test_actual_idle_validator(self):
  # use real installed executable paths when present, mocked process/HTTP state
  rows=r.process_rows()
  desktop=next((q for q in rows if q.get('Name','').lower()=='strata-desktop.exe'),None)
  if desktop is None:self.skipTest('desktop not present')
  node=Path(desktop['ExecutablePath']).parent/'node'/'node.exe'
  pid=77777
  host={'ProcessId':pid,'ParentProcessId':desktop['ProcessId'],'Name':'node.exe','ExecutablePath':str(node)}
  o=FakeOwner({47831:pid})
  with patch.object(r,'runread',return_value=json.dumps(host)):
   with patch.object(r,'http',return_value=b'{"state":"idle","runtime":null}'):
    self.assertEqual(r.verified_idle_strata(o,pid,rows),desktop['ProcessId'])
   for status in [{'state':'running','runtime':None},{'state':'idle','runtime':{'pid':123}},{'state':'idle'}]:
    with patch.object(r,'http',return_value=json.dumps(status).encode()):
     with self.assertRaisesRegex(RuntimeError,'not proven idle'):r.verified_idle_strata(o,pid,rows)
   with patch.object(r,'http',return_value=b'{"state":"idle","runtime":null}'):
    o.listeners[47831]=55555
    with self.assertRaisesRegex(RuntimeError,'identity changed'):r.verified_idle_strata(o,pid,rows)
 def test_ollama_active(self):
  with patch.object(r,'process_rows',return_value=[]),patch.object(r,'http',return_value=b'{"models":[{}]}'):
   with self.assertRaisesRegex(RuntimeError,'Ollama model active'):r.check_competing(FakeOwner({11434:2}))
 def test_unknown_model_endpoint(self):
  with patch.object(r,'process_rows',return_value=[]):
   with self.assertRaisesRegex(RuntimeError,'unverified alternate inference service'):r.check_competing(FakeOwner({1234:2}))
 def test_existing_shared_lock_blocks(self):
  with tempfile.TemporaryDirectory() as tmp,patch.object(r,'ROOT',Path(tmp)),patch.object(r,'check_competing') as probe:
   (Path(tmp)/'.strata-test.lock').write_text('fixture')
   with self.assertRaisesRegex(RuntimeError,'existing shared lock'):r.check_quiet(FakeOwner())
   probe.assert_not_called()
 def test_select_free_port_with_occupied_loopback(self):
  owner=r.owner_api()
  with socket.socket() as busy:
   busy.bind(('127.0.0.1',0));busy.listen()
   occupied=busy.getsockname()[1]
   selected=r.choose_port(owner)
   self.assertNotEqual(selected,occupied)
   self.assertNotIn(selected,[11434,11435,47831,1234])
   with socket.socket() as listener:
    listener.bind(('127.0.0.1',selected));listener.listen()
    self.assertEqual(owner._listener_pid(selected,allow_absent=True),os.getpid())
   self.assertIsNone(owner._listener_pid(selected,allow_absent=True))
   print(json.dumps({'occupiedTestPort':occupied,'selectedTestPort':selected,'released':True}))
if __name__=='__main__':unittest.main(verbosity=2)
