#!/usr/bin/env python3
"""Host-wide GPU and port locks, so runs and hand-run benchmarks queue instead of disturbing each other (TODO L7).

  gpu_lock.py status                                   who holds which GPU / port right now
  gpu_lock.py run --gpus 0[,1] [--port P] [--timeout S] [--no-wait] -- CMD ...
                                                       run CMD holding those GPUs (CUDA_VISIBLE_DEVICES set,
                                                       CUDA_DEVICE_ORDER=PCI_BUS_ID so indices match nvidia-smi)

drive.py takes the same locks for every GPU stage, for the run's own card group (site.json gpus) and port.
One lock file per GPU and per port under $SCHEME_A_LOCK_DIR (default /var/tmp/scheme-a-locks). A job takes all
of its locks or none: if any is busy it releases what it took and waits, so two jobs never deadlock. flock locks
disappear when the holder exits, even if it crashes; the .json next to each lock only says who holds it.
"""
import argparse
import contextlib
import datetime
import fcntl
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

GPUS_RE = re.compile(r'^\d+(,\d+)*$')


def lock_dir():
    d = Path(os.environ.get('SCHEME_A_LOCK_DIR', '/var/tmp/scheme-a-locks'))
    d.mkdir(parents=True, exist_ok=True)
    return d


def parse_gpus(gpus):
    gpus = str(gpus).replace(' ', '')
    if not GPUS_RE.match(gpus):
        raise ValueError(f'gpus must look like "0" or "0,1", got {gpus!r}')
    ids = gpus.split(',')
    if len(set(ids)) != len(ids):
        raise ValueError(f'gpus has duplicates: {gpus}')
    return ids


def resources(gpus, port=None):
    names = [f'gpu{i}' for i in sorted(parse_gpus(gpus), key=int)]
    return names + ([f'port{int(port)}'] if port is not None else [])


def holder(name):
    p = lock_dir() / f'{name}.json'
    try:
        return json.loads(p.read_text())
    except (OSError, ValueError):
        return None


def _try(names, who):
    """Take every lock or none. Returns (open files, None) or (None, name of the first busy lock)."""
    held = []
    for name in names:
        f = open(lock_dir() / f'{name}.lock', 'a')
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            f.close()
            for g in held:
                fcntl.flock(g, fcntl.LOCK_UN); g.close()
            return None, name
        held.append(f)
    for name in names:
        (lock_dir() / f'{name}.json').write_text(json.dumps(who, ensure_ascii=False))
    return held, None


@contextlib.contextmanager
def hold(gpus, port=None, who=None, wait=True, timeout=None, poll=10, log=None):
    """Hold the GPUs (and port) for the duration of the block, queueing while another job holds any of them."""
    names = resources(gpus, port)
    who = dict(who or {}, gpus=','.join(parse_gpus(gpus)), port=port, pid=os.getpid(),
               since=datetime.datetime.now().astimezone().isoformat(timespec='seconds'))
    log = log or (lambda m: print(m, file=sys.stderr, flush=True))
    start = time.monotonic(); said = None
    while True:
        held, busy = _try(names, who)
        if held:
            break
        h = holder(busy)
        msg = f'{busy} busy' + (f' (held by {h.get("what") or h.get("cmd") or "?"}, pid {h.get("pid")}, since {h.get("since")})' if h else '')
        if not wait:
            raise ValueError(f'GPU lock: {msg}')
        if timeout is not None and time.monotonic() - start > timeout:
            raise ValueError(f'GPU lock: waited {timeout:.0f}s, {msg}')
        if msg != said:
            log(f'GPU lock: waiting, {msg}'); said = msg
        time.sleep(poll)
    try:
        yield who
    finally:
        for name in names:
            with contextlib.suppress(OSError):
                (lock_dir() / f'{name}.json').unlink()
        for f in held:
            fcntl.flock(f, fcntl.LOCK_UN); f.close()


def status():
    """[(lock name, holder or None)] for every lock that has ever been created on this host."""
    out = []
    for p in sorted(lock_dir().glob('*.lock')):
        name = p.stem
        with open(p, 'a') as f:
            try:
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
                fcntl.flock(f, fcntl.LOCK_UN)
                out.append((name, None))
            except BlockingIOError:
                out.append((name, holder(name) or {}))
    return out


def others(gpus, port=None):
    """Locks held right now by jobs other than this one (recorded with each session, since jobs on other cards
    still share the host's CPU, memory bandwidth and PCIe)."""
    mine = set(resources(gpus, port))
    return {n: h for n, h in status() if h is not None and n not in mine}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    sub.add_parser('status')
    x = sub.add_parser('run')
    x.add_argument('--gpus', required=True); x.add_argument('--port', type=int)
    x.add_argument('--timeout', type=float); x.add_argument('--no-wait', action='store_true')
    x.add_argument('command', nargs=argparse.REMAINDER)
    a = ap.parse_args(argv)
    if a.cmd == 'status':
        rows = status()
        for name, h in rows:
            print(f'{name:10s} ' + ('free' if h is None else f'held: {h.get("what") or h.get("cmd")}  pid {h.get("pid")}  since {h.get("since")}'))
        if not rows:
            print(f'no locks yet in {lock_dir()}')
        return 0
    cmd = a.command[1:] if a.command[:1] == ['--'] else a.command
    if not cmd:
        ap.error('run needs a command after --')
    try:
        with hold(a.gpus, a.port, dict(what='manual', cmd=' '.join(cmd)[:200]), wait=not a.no_wait, timeout=a.timeout):
            env = dict(os.environ, CUDA_VISIBLE_DEVICES=','.join(parse_gpus(a.gpus)), CUDA_DEVICE_ORDER='PCI_BUS_ID')
            return subprocess.call(cmd, env=env)
    except ValueError as e:
        print(e, file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
