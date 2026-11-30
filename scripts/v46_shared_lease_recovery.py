"""Post-restart recovery of exactly the existing MAB/Strata shared lease markers.

Never starts, stops or loads a model. Never alters the original receipt or POST
reservation. No force flag, general-purpose unlink or same-boot stale-PID shortcut.
The caller must first establish the run/owner association from the PRIVATE binding
and historical evidence. The capture is a NEW observation, not acquisition proof.
"""
from __future__ import annotations
import argparse
from contextlib import ExitStack
import ctypes as C
from ctypes import wintypes as W
from datetime import datetime, timezone
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import sys

NAMES = ('.strata-desktop-active.lock', '.strata-pilot-active.lock',
         '.strata-tps-ollama-active.lock')
HEX = re.compile(r'[a-f0-9]{64}\Z')
HEAD = re.compile(r'[a-f0-9]{40}\Z')
RUN = re.compile(r'[0-9]{8}T[0-9]{6}Z-[a-f0-9]{8}\Z')
CAPTURE = 'V46_LEASE_RECOVERY_CAPTURE.json'
ATTEMPT = 'V46_LEASE_RECOVERY_ATTEMPT.json'
RESULT = 'V46_LEASE_RECOVERY_RESULT.json'
MAX_BYTES = 1024 * 1024

class Hold(RuntimeError):
    pass

def require(ok, reason):
    if not ok:
        raise Hold(reason)

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def encode(value):
    return (json.dumps(value, ensure_ascii=True, sort_keys=True,
                       separators=(',', ':'), allow_nan=False) + '\n').encode('ascii')

def decode(raw):
    def unique(pairs):
        result = {}
        for k, v in pairs:
            require(k not in result, 'DUPLICATE_JSON_KEY')
            result[k] = v
        return result
    try:
        value = json.loads(raw, object_pairs_hook=unique)
    except (ValueError, UnicodeError) as exc:
        raise Hold('INVALID_JSON') from exc
    require(type(value) is dict, 'JSON_OBJECT_REQUIRED')
    return value

def validate_case(receipt, reservation, markers, run_id, owner_pid):
    require(type(run_id) is str and RUN.fullmatch(run_id) and
            type(owner_pid) is int and 0 < owner_pid <= 0xffffffff, 'CASE_ID_INVALID')
    require(receipt.get('schema') == 'r125-studio-owned-result-v1' and
            receipt.get('mode') == 'generic-review' and receipt.get('status') == 'HOLD' and
            receipt.get('model') == 'qwen3:14b' and
            type(receipt.get('modelPostCount')) is int and receipt['modelPostCount'] == 1 and
            receipt.get('unloadConfirmed') is False and
            receipt.get('ownedServiceStopConfirmed') is True and
            receipt.get('monitorStopConfirmed') is True and
            receipt.get('projectLockReleased') is False and
            receipt.get('sourceVerified') is False and
            receipt.get('worldWrites') == 0, 'OLD_RECEIPT_NOT_ELIGIBLE')
    request_sha, head_sha = receipt.get('requestSha256'), receipt.get('headSha')
    require(isinstance(request_sha, str) and HEX.fullmatch(request_sha) and
            isinstance(head_sha, str) and HEAD.fullmatch(head_sha), 'RECEIPT_BINDING_INVALID')
    require(reservation.get('requestSha256') == request_sha and
            reservation.get('headSha') == head_sha and
            type(reservation.get('maxPosts')) is int and reservation['maxPosts'] == 1 and
            type(reservation.get('inputTokens')) is int and 0 < reservation['inputTokens'] <= 12288,
            'RESERVATION_CONTRACT_MISMATCH')
    require(set(markers) == set(NAMES) and len(set(markers.values())) == 1, 'MARKER_SET_OR_CONTENT_MISMATCH')
    marker = decode(markers[NAMES[0]])
    owner = marker.get('owner')
    pid = owner[0] if type(owner) is list and len(owner) == 2 else owner
    require(marker.get('run_id') == run_id and type(pid) is int and pid == owner_pid
            and type(marker.get('kind')) is str and bool(marker['kind']), 'MARKER_OWNER_MISMATCH')
    # Some legacy reservations do not persist the run ID. If present, it must match.
    for record in (receipt, reservation):
        for key in ('run_id', 'runId'):
            if key in record:
                require(record[key] == run_id, 'HISTORICAL_RUN_ID_MISMATCH')
    return {'requestSha256': request_sha, 'headSha': head_sha,
            'owner': owner, 'kind': marker['kind']}

def validate_restart(snapshot, state):
    require(type(snapshot.get('capturedAtMs')) is int and type(snapshot.get('bootMs')) is int
            and type(state.get('bootMs')) is int and type(state.get('nowMs')) is int
            and snapshot['bootMs'] < snapshot['capturedAtMs'] < state['bootMs'] < state['nowMs'],
            'FULL_RESTART_AFTER_CAPTURE_REQUIRED')

def validate_unchanged(expected, actual):
    require(expected == actual, 'FILE_ID_OR_BYTES_CHANGED')

def safe_path(p, root=None):
    p = Path(p)
    require(p.is_absolute() and p.resolve(strict=True) == p, 'PATH_REPARSE_OR_ALIAS')
    if root is not None:
        require(p.is_relative_to(root) and p != root, 'PRIVATE_PATH_SCOPE')
    for x in (p, *p.parents):
        st = x.lstat()
        require(not x.is_symlink() and not x.is_junction() and
                not (getattr(st, 'st_file_attributes', 0) & 0x400), 'REPARSE_POINT')
    return p

def windows_state():
    require(os.name == 'nt', 'WINDOWS_REQUIRED')
    command = (
        "$ErrorActionPreference='Stop';[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);"
        "$b=(Get-CimInstance Win32_OperatingSystem).LastBootUpTime;"
        "$p=@(Get-CimInstance Win32_Process|Select-Object ProcessId,Name,CommandLine);"
        "$l=@(Get-NetTCPConnection -State Listen|Select-Object LocalPort,OwningProcess);"
        "[pscustomobject]@{bootMs=([DateTimeOffset]$b).ToUnixTimeMilliseconds();"
        "nowMs=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();"
        "processes=$p;listeners=$l}|ConvertTo-Json -Depth 4 -Compress"
    )
    exe = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    r = subprocess.run([str(exe), '-NoProfile', '-NonInteractive', '-Command', command],
                       capture_output=True, timeout=25, check=True)
    state = json.loads(r.stdout.decode('utf-8-sig', errors='strict'))
    require(type(state.get('processes')) is list and type(state.get('listeners')) is list,
            'WINDOWS_STATE_UNKNOWN')
    return state

def assert_idle(state, owner_pid, after_restart=False):
    # Before reboot a reused PID cannot be distinguished without birth evidence.
    if not after_restart:
        require(all(p.get('ProcessId') != owner_pid for p in state['processes']),
                'OLD_OWNER_PID_PRESENT')
    ports = {p.get('LocalPort') for p in state['listeners']}
    require(not (ports & {11435, 47831, 1234}), 'CONFLICTING_MODEL_ENDPOINT')
    for p in state['processes']:
        name = str(p.get('Name') or '').lower()
        cmd = str(p.get('CommandLine') or '').lower()
        require(not (name in {'llama-server.exe', 'ollama_llama_server.exe', 'llmster.exe'}
                     or (name == 'ollama.exe' and re.search(r'\brunner\b', cmd))),
                'MODEL_RUNNER_PRESENT')
    if 11434 in ports:
        conn = http.client.HTTPConnection('127.0.0.1', 11434, timeout=3)
        try:
            conn.request('GET', '/api/ps')
            response = conn.getresponse()
            raw = response.read(MAX_BYTES + 1)
            require(response.status == 200 and len(raw) <= MAX_BYTES and
                    decode(raw).get('models') == [], 'SHARED_OLLAMA_NOT_CONFIRMED_IDLE')
        finally:
            conn.close()

class Info(C.Structure):
    _fields_ = [('attrs', W.DWORD), ('created', W.FILETIME), ('accessed', W.FILETIME),
                ('written', W.FILETIME), ('volume', W.DWORD), ('size_hi', W.DWORD),
                ('size_lo', W.DWORD), ('links', W.DWORD), ('index_hi', W.DWORD),
                ('index_lo', W.DWORD)]

class FileId(C.Structure):
    _fields_ = [('volume', C.c_uint64), ('id', C.c_ubyte * 16)]

def ft(value):
    return (value.dwHighDateTime << 32) | value.dwLowDateTime

class WindowsFiles:
    def __init__(self, stack):
        require(os.name == 'nt', 'WINDOWS_REQUIRED')
        self.stack = stack
        k = C.WinDLL('kernel32', use_last_error=True)
        def api(name, args, result):
            fn = getattr(k, name); fn.argtypes = args; fn.restype = result
            return fn
        H, D, B, P = W.HANDLE, W.DWORD, W.BOOL, C.c_void_p
        self.open = api('CreateFileW', [W.LPCWSTR,D,D,P,D,D,H], H)
        self.close = api('CloseHandle', [H], B)
        self.info = api('GetFileInformationByHandle', [H,C.POINTER(Info)], B)
        self.file_id = api('GetFileInformationByHandleEx', [H,C.c_int,P,D], B)
        self.final = api('GetFinalPathNameByHandleW', [H,W.LPWSTR,D,D], D)
        self.read = api('ReadFile', [H,P,D,C.POINTER(D),P], B)
        self.disposition = api('SetFileInformationByHandle', [H,C.c_int,P,D], B)
        self.volume = api('GetVolumeInformationByHandleW',
                          [H,W.LPWSTR,D,C.POINTER(D),C.POINTER(D),C.POINTER(D),W.LPWSTR,D], B)
    def checked(self, success):
        if not success:
            raise C.WinError(C.get_last_error())
    def handle(self, path, delete=False, directory=False):
        path = safe_path(path)
        access = 0x80 if directory else 0x80000000 | (0x10000 if delete else 0)
        h = self.open(str(path), access, 3 if directory else 0, None, 3,
                      0x00200000 | (0x02000000 if directory else 0), None)
        require(h not in (None, C.c_void_p(-1).value), 'EXCLUSIVE_OPEN_FAILED')
        self.stack.callback(lambda: self.checked(self.close(h)))
        buf = C.create_unicode_buffer(32768)
        n = self.final(h, buf, len(buf), 0)
        require(0 < n < len(buf) and
                os.path.normcase(buf.value) == os.path.normcase('\\\\?\\' + str(path)),
                'HANDLE_PATH_MISMATCH')
        info, identity = Info(), FileId()
        self.checked(self.info(h, C.byref(info)))
        self.checked(self.file_id(h, 18, C.byref(identity), C.sizeof(identity)))
        fs = C.create_unicode_buffer(32)
        self.checked(self.volume(h,None,0,None,None,None,fs,len(fs)))
        require(fs.value.upper() == 'NTFS' and not (info.attrs & 0x400), 'LOCAL_NTFS_REQUIRED')
        require(bool(info.attrs & 0x10) == directory, 'FILE_TYPE_MISMATCH')
        require(directory or info.links == 1, 'HARDLINK_REJECTED')
        meta = {'volume': identity.volume, 'fileId': bytes(identity.id).hex(),
                'created': ft(info.created)}
        if directory:
            return h, meta, None
        size = (info.size_hi << 32) | info.size_lo
        require(0 < size <= MAX_BYTES, 'FILE_SIZE_INVALID')
        buf = C.create_string_buffer(size)
        got = W.DWORD()
        self.checked(self.read(h, buf, size, C.byref(got), None))
        require(got.value == size, 'SHORT_READ')
        raw = buf.raw
        meta.update(written=ft(info.written), size=size, sha256=sha(raw))
        return h, meta, raw
    def mark(self, handle, delete=True):
        flag = C.c_ubyte(1 if delete else 0)
        self.checked(self.disposition(handle, 4, C.byref(flag), C.sizeof(flag)))

def private_paths(receipt, reservation):
    local = safe_path(Path(os.environ['LOCALAPPDATA']))
    root = safe_path(local / 'StrataP' / 'runs', local)
    private = safe_path(local / 'MinecraftAIBuilder' / 'PrivateModelStudies', local)
    receipt = safe_path(Path(receipt), private)
    reservation = safe_path(Path(reservation), private)
    require(receipt.name == 'BOUNDED_OWNED_RESULT.json' and
            re.fullmatch(r'GENERIC_B143_POST_RESERVED_[a-f0-9]{64}\.json', reservation.name),
            'EVIDENCE_PATH_MISMATCH')
    return root, receipt, reservation

def write_new(path, value):
    with path.open('xb') as stream:
        stream.write(encode(value)); stream.flush(); os.fsync(stream.fileno())

def observe(root, receipt, reservation, run_id, owner_pid, files, delete=False):
    _, root_id, _ = files.handle(root, directory=True)
    files.handle(receipt.parent, directory=True)
    files.handle(reservation.parent, directory=True)
    _, rmeta, rraw = files.handle(receipt)
    _, pmeta, praw = files.handle(reservation)
    markers, metadata, handles = {}, {}, {}
    for name in NAMES:
        handles[name], metadata[name], markers[name] = files.handle(root / name, delete=delete)
    case = validate_case(decode(rraw), decode(praw), markers, run_id, owner_pid)
    require(reservation.name == 'GENERIC_B143_POST_RESERVED_' + case['requestSha256'] + '.json',
            'RESERVATION_FILENAME_MISMATCH')
    run_time = datetime.strptime(run_id[:16], '%Y%m%dT%H%M%SZ').replace(tzinfo=timezone.utc)
    run_ft = int(run_time.timestamp()) * 10000000 + 116444736000000000
    # Marker creation must be within the reported run's startup window and
    # before the POST reservation and terminal receipt were written.
    require(all(run_ft - 10000000 <= m['created'] <= run_ft + 1200000000
                and m['created'] <= pmeta['written'] <= rmeta['written']
                for m in metadata.values()), 'HISTORICAL_TIME_SCOPE_MISMATCH')
    return {'root': str(root), 'rootId': root_id, 'receipt': str(receipt),
            'receiptId': rmeta, 'reservation': str(reservation), 'reservationId': pmeta,
            'markers': metadata, 'case': case}, handles

def capture(receipt, reservation, run_id, owner_pid):
    root, receipt, reservation = private_paths(receipt, reservation)
    with ExitStack() as stack:
        data, _ = observe(root, receipt, reservation, run_id, owner_pid, WindowsFiles(stack))
        state = windows_state()
        assert_idle(state, owner_pid)
        result = {'schema': 'mab-shared-lease-recovery-capture-v1', 'run_id': run_id,
                  'ownerPid': owner_pid, 'bootMs': state['bootMs'], 'capturedAtMs': state['nowMs'],
                  'observation': data}
        write_new(receipt.parent / CAPTURE, result)
    return {'status': 'CAPTURED_RESTART_REQUIRED', 'snapshotSha256': sha(encode(result)),
            'markerCount': 3, 'oldReceiptChanged': False}

def recover(snapshot_path, expected_sha):
    require(type(expected_sha) is str and HEX.fullmatch(expected_sha), 'EXACT_CAPTURE_SHA_REQUIRED')
    snapshot_path = safe_path(Path(snapshot_path))
    require(snapshot_path.name == CAPTURE, 'CAPTURE_NAME_INVALID')
    with ExitStack() as stack:
        files = WindowsFiles(stack)
        _, _, raw = files.handle(snapshot_path)
        require(sha(raw) == expected_sha, 'CAPTURE_SHA_MISMATCH')
        snap = decode(raw)
        require(snap.get('schema') == 'mab-shared-lease-recovery-capture-v1', 'CAPTURE_SCHEMA')
        old = snap['observation']
        root, receipt, reservation = private_paths(old['receipt'], old['reservation'])
        require(snapshot_path.parent == receipt.parent, 'CAPTURE_PATH_SCOPE')
        actual, handles = observe(root, receipt, reservation, snap['run_id'], snap['ownerPid'],
                                  files, delete=True)
        validate_unchanged(old, actual)
        state = windows_state()
        validate_restart(snap, state)
        assert_idle(state, snap['ownerPid'], after_restart=True)
        # Before any disposition, make a durable record. A crash or partial
        # attempt must never cause an automatic second recovery.
        attempt = receipt.parent / ATTEMPT
        write_new(attempt, {'schema': 'mab-shared-lease-recovery-attempt-v1',
                            'snapshotSha256': expected_sha, 'run_id': snap['run_id'],
                            'bootMs': state['bootMs'], 'markerCount': 3})
        marked = []
        try:
            # Reverse original acquisition order. All handles remain exclusive
            # until the entire check/mark phase finishes.
            for name in reversed(NAMES):
                files.mark(handles[name])
                marked.append(name)
        except BaseException:
            for name in reversed(marked):
                try:
                    files.mark(handles[name], False)
                except OSError:
                    pass
            raise Hold('DISPOSITION_FAILED_CHECK_ATTEMPT_NO_AUTO_RETRY')
    # ExitStack closes marker handles in reverse acquisition order; an exact
    # new lock appearing after release is never deleted by this invocation.
    absent = all(not os.path.lexists(root / name) for name in NAMES)
    result = {'schema': 'mab-shared-lease-recovery-result-v1',
              'status': 'RECOVERED_AFTER_RESTART' if absent else 'RECOVERY_NOT_CONFIRMED',
              'snapshotSha256': expected_sha, 'run_id': snap['run_id'],
              'originalUnloadConfirmed': False, 'originalReceiptChanged': False,
              'allThreeAbsent': absent, 'modelPostCount': 0}
    write_new(receipt.parent / RESULT, result)
    return result

def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest='cmd', required=True)
    cap = sub.add_parser('capture')
    cap.add_argument('--receipt', required=True)
    cap.add_argument('--reservation', required=True)
    cap.add_argument('--run-id', required=True)
    cap.add_argument('--owner-pid', required=True, type=int)
    rec = sub.add_parser('recover')
    rec.add_argument('--snapshot', required=True)
    rec.add_argument('--snapshot-sha', required=True)
    args = p.parse_args()
    try:
        result = capture(args.receipt,args.reservation,args.run_id,args.owner_pid) if args.cmd == 'capture' else recover(args.snapshot,args.snapshot_sha)
        print(json.dumps(result))
        return 0 if result['status'] in {'CAPTURED_RESTART_REQUIRED','RECOVERED_AFTER_RESTART'} else 2
    except (Hold, OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as e:
        print(json.dumps({'status':'HOLD','reason':str(e)[:180], 'modelPostCount':0}))
        return 2

if __name__ == '__main__':
    sys.exit(main())
