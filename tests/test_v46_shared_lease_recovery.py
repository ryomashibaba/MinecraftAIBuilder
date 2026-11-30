"""Recovery contract tests. Windows handle tests touch only disposable files."""
import os
from contextlib import ExitStack
from pathlib import Path
import tempfile
import unittest
from scripts import v46_shared_lease_recovery as r

class RecoveryTest(unittest.TestCase):
    def setUp(self):
        self.run_id = '20260101T000000Z-12345678'
        self.pid = 123
        self.receipt = dict(schema='r125-studio-owned-result-v1', mode='generic-review',
            status='HOLD', model='qwen3:14b', modelPostCount=1, unloadConfirmed=False,
            ownedServiceStopConfirmed=True, monitorStopConfirmed=True,
            projectLockReleased=False, sourceVerified=False, worldWrites=0,
            requestSha256='a'*64, headSha='b'*40)
        self.reservation = dict(requestSha256='a'*64, headSha='b'*40,
                                maxPosts=1, inputTokens=666)
        self.raw = r.encode(dict(run_id=self.run_id, owner=[self.pid, '12345'], kind='strata-native'))
        self.markers = {name:self.raw for name in r.NAMES}

    def validate(self):
        return r.validate_case(self.receipt,self.reservation,self.markers,self.run_id,self.pid)

    def test_valid_case_and_unchanged_old_receipt(self):
        before = r.encode(self.receipt)
        self.assertEqual(self.validate()['owner'], [self.pid, '12345'])
        self.assertEqual(before, r.encode(self.receipt))
        self.assertFalse(self.receipt['unloadConfirmed'])

    def test_wrong_owner(self):
        self.pid += 1
        with self.assertRaisesRegex(r.Hold, 'MARKER_OWNER_MISMATCH'): self.validate()

    def test_changed_marker_bytes(self):
        self.markers[r.NAMES[2]] += b' '
        with self.assertRaisesRegex(r.Hold, 'MARKER_SET_OR_CONTENT_MISMATCH'): self.validate()

    def test_missing_marker(self):
        del self.markers[r.NAMES[1]]
        with self.assertRaisesRegex(r.Hold, 'MARKER_SET_OR_CONTENT_MISMATCH'): self.validate()

    def test_stop_unconfirmed(self):
        self.receipt['monitorStopConfirmed'] = False
        with self.assertRaisesRegex(r.Hold, 'OLD_RECEIPT_NOT_ELIGIBLE'): self.validate()

    def test_reservation_wrong_sha(self):
        self.reservation['requestSha256'] = 'c'*64
        with self.assertRaisesRegex(r.Hold, 'RESERVATION_CONTRACT_MISMATCH'): self.validate()

    def test_conflicting_historical_run(self):
        self.reservation['run_id'] = '20260102T000000Z-12345678'
        with self.assertRaisesRegex(r.Hold, 'HISTORICAL_RUN_ID_MISMATCH'): self.validate()

    def test_duplicate_json(self):
        with self.assertRaisesRegex(r.Hold,'DUPLICATE_JSON_KEY'):
            r.decode(b'{"run_id":"one","run_id":"two"}')

    def test_requires_new_boot(self):
        snap = {'capturedAtMs':2000,'bootMs':1000}
        with self.assertRaisesRegex(r.Hold,'FULL_RESTART'):
            r.validate_restart(snap,{'bootMs':1000,'nowMs':3000})
        with self.assertRaisesRegex(r.Hold,'FULL_RESTART'):
            r.validate_restart(snap,{'bootMs':1999,'nowMs':3000})
        r.validate_restart(snap,{'bootMs':2500,'nowMs':3000})

    def test_file_replacement_and_mutation(self):
        old = {'fileId':'a','sha256':'b'}
        r.validate_unchanged(old,dict(old))
        for new in ({**old,'fileId':'z'},{**old,'sha256':'z'}):
            with self.assertRaisesRegex(r.Hold,'FILE_ID_OR_BYTES_CHANGED'):
                r.validate_unchanged(old,new)

    def test_conflicting_endpoint(self):
        with self.assertRaisesRegex(r.Hold,'CONFLICTING_MODEL_ENDPOINT'):
            r.assert_idle({'processes':[],'listeners':[{'LocalPort':11435}]}, self.pid,True)

    def test_old_pid_present(self):
        with self.assertRaisesRegex(r.Hold,'OLD_OWNER_PID_PRESENT'):
            r.assert_idle({'processes':[{'ProcessId':self.pid}],'listeners':[]},self.pid)

    @unittest.skipUnless(os.name=='nt','requires Windows NTFS')
    def test_same_handle_delete_only_disposable_target(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root).resolve()
            paths = [root / name for name in r.NAMES]
            for p in paths: p.write_bytes(self.raw)
            untouched = root / 'unrelated.txt'
            untouched.write_bytes(b'preserve')
            with ExitStack() as stack:
                fs = r.WindowsFiles(stack)
                ids = [fs.handle(p)[1] for p in paths]
            self.assertTrue(all(p.exists() for p in paths))
            with ExitStack() as stack:
                fs = r.WindowsFiles(stack)
                hs = []
                for p, old in zip(paths,ids):
                    h, meta, raw = fs.handle(p,delete=True)
                    r.validate_unchanged(old,meta)
                    self.assertEqual(raw,self.raw)
                    hs.append(h)
                for h in reversed(hs): fs.mark(h)
            self.assertTrue(all(not p.exists() for p in paths))
            self.assertEqual(untouched.read_bytes(), b'preserve')

    @unittest.skipUnless(os.name=='nt','requires Windows NTFS')
    def test_hardlink_rejected(self):
        with tempfile.TemporaryDirectory() as root:
            root=Path(root).resolve()
            p=root/'one';p.write_bytes(self.raw);os.link(p,root/'two')
            with ExitStack() as stack:
                with self.assertRaisesRegex(r.Hold,'HARDLINK_REJECTED'):
                    r.WindowsFiles(stack).handle(p,delete=True)
            self.assertTrue(p.exists())

if __name__=='__main__': unittest.main()
