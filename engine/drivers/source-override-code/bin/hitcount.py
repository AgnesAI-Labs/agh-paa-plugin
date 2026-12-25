"""Count candidate dispatch decisions per call, including calls replayed inside CUDA graphs.

A candidate patch's Python code runs once per call in eager mode, but only once at capture
time for a CUDA graph; replays do not re-enter Python. So per-call counts are built from two parts:
  - eager calls: counted directly;
  - graph calls: calls recorded while capturing graph key G, times the number of replays of G.
server.py tags capture/replay via the graph runner; this module only does the bookkeeping and has no
torch dependency so it can be tested on CPU. hit_share.py turns the dumps into S4 evidence.
"""
import json
import os
import time
from pathlib import Path

SCHEMA = 1


def shape_key(shape):
    return json.dumps(shape, sort_keys=True, separators=(',', ':'))


class Counter:
    def __init__(self, cid, device):
        self.cid = cid
        self.device = device
        self.eager = {}      # (shape_json, hit) -> calls
        self.captured = {}   # graph -> {(shape_json, hit) -> calls per replay}
        self.replays = {}    # graph -> replay count
        self.graph = None    # graph key while capturing, else None
        self.dirty = False

    def record(self, hit, shape, capturing):
        key = (shape_key(shape), bool(hit))
        if capturing:
            # A call during capture outside a tagged runner (e.g. an unsupported runner or warmup
            # capture) cannot be multiplied by replays; keep it visible as 'untagged'.
            table = self.captured.setdefault(self.graph or 'untagged', {})
        else:
            table = self.eager
        table[key] = table.get(key, 0) + 1
        self.dirty = True

    def begin_capture(self, graph):
        # A recapture of the same graph replaces what was recorded for it.
        self.captured.pop(graph, None)
        self.replays.pop(graph, None)
        self.graph = graph

    def end_capture(self):
        self.graph = None

    def replay(self, graph):
        self.replays[graph] = self.replays.get(graph, 0) + 1
        self.dirty = True

    def snapshot(self):
        rows = lambda table: [dict(shape=json.loads(s), hit=h, calls=n) for (s, h), n in sorted(table.items())]
        return dict(schema=SCHEMA, candidate=self.cid, device=self.device, pid=os.getpid(), at=time.time(),
                    eager=rows(self.eager),
                    graphs={g: dict(calls_per_replay=rows(t), replays=self.replays.get(g, 0))
                            for g, t in sorted(self.captured.items())})

    def dump(self, directory):
        """Atomic per-process snapshot; called periodically by server.py's flusher thread."""
        if not self.dirty:
            return
        self.dirty = False
        path = Path(directory)/f'hits-{self.cid}-{os.getpid()}-dev{self.device}.json'
        tmp = path.with_suffix('.tmp')
        tmp.write_text(json.dumps(self.snapshot()))
        tmp.replace(path)
