"""Listener ownership from localized Windows console output; no server launch."""
import importlib.util
import pathlib
import unittest
from unittest import mock

path = pathlib.Path(__file__).with_name('r125-windows-owned-process.py')
spec = importlib.util.spec_from_file_location('owned_listener', path)
owner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(owner)


class OwnedListenerBytes(unittest.TestCase):
    header = 'アクティブな接続'.encode('cp932')
    ours = b'TCP 127.0.0.1:11435 0.0.0.0:0 LISTENING 501'
    foreign = b'TCP [::1]:11435 [::]:0 LISTENING 502'

    def test_localized_headers_do_not_hide_target_or_foreign_pid(self):
        rows = b'\r\n'.join((self.header, self.ours, self.foreign, self.ours))
        self.assertEqual(owner.parse_listener_bytes(rows), [501, 502])

    def test_other_ports_and_non_listening_connections_do_not_vote(self):
        rows = b'\n'.join((self.header, self.ours, self.foreign.replace(b':11435', b':11434'),
                           self.foreign.replace(b'LISTENING', b'TIME_WAIT')))
        self.assertEqual(owner.parse_listener_bytes(rows), [501])

    def test_malformed_target_row_is_never_dropped(self):
        for row in (self.foreign.replace(b'502', b'50\x822'),
                    self.foreign.replace(b'LISTENING', b'LISTEN\x83ING'),
                    self.foreign.removesuffix(b' 502')):
            with self.subTest(row=row), self.assertRaisesRegex(ValueError, '^OWNED_LISTENER_OUTPUT_INVALID$'):
                owner.parse_listener_bytes(self.ours + b'\n' + row)

    def test_subprocess_uses_bytes_without_a_locale_override(self):
        with mock.patch.object(owner.subprocess, 'run') as run:
            run.return_value = mock.Mock(returncode=0, stdout=self.header + b'\n' + self.ours)
            self.assertEqual(owner._port_listener_pids(), [501])
        self.assertFalse(run.call_args.kwargs.get('text', False))
        self.assertNotIn('encoding', run.call_args.kwargs)
        self.assertEqual(run.call_args.kwargs['timeout'], 5)


if __name__ == '__main__':
    unittest.main()
