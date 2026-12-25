#!/usr/bin/env python3
"""S3 CUDA Graph shape screen. CPU-safe --help; torch is loaded only for measurement.

Use --provider path.py:load_layers for checkpoint-backed layers, or --fixture
bf16-linear for synthetic shape validation. See docs/SHAPE_SCAN.md for contracts.
This is diagnostic screening, not a performance gate or an end-to-end gain estimate.
"""
import argparse
import csv
import hashlib
import importlib
import importlib.util
import json
import math
import statistics
import sys
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_SCREEN = dict(top_k=20, m_values=[1, 2, 3, 4, 5, 6, 7, 8, 16, 32],
                      cliff_ratio=1.5, m1_ratio=2.0)


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def positive_int(value, name):
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        raise ValueError(f'{name} must be a positive integer')
    return value


def positive_number(value, name):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
        raise ValueError(f'{name} must be finite and positive')
    return value


def screen_config(site):
    screen = {**DEFAULT_SCREEN, **site.get('screen', {})}
    positive_int(screen['top_k'], 'screen.top_k')
    ms = screen['m_values']
    if not isinstance(ms, list) or not ms:
        raise ValueError('screen.m_values must be a nonempty list')
    for m in ms:
        positive_int(m, 'M')
    if len(set(ms)) != len(ms):
        raise ValueError('screen.m_values must not contain duplicates')
    screen['m_values'] = sorted(ms)
    for name in ('cliff_ratio', 'm1_ratio'):
        positive_number(screen[name], f'screen.{name}')
        if screen[name] <= 1:
            raise ValueError(f'screen.{name} must exceed 1')
    return screen


def detect_cliffs(timings, cliff_ratio=1.5, m1_ratio=2.0):
    """Compare adjacent *sampled* M and M=2..8 vs M=1, using strict >.

    Accept {M: median_us}; missing M=1 disables only the second rule.
    Each cache mode/layer must be supplied independently.
    """
    screen_config({'screen': dict(cliff_ratio=cliff_ratio, m1_ratio=m1_ratio)})
    for m, us in timings.items():
        positive_int(m, 'M')
        positive_number(us, 'latency_us')
    ms = sorted(timings)
    flags = []
    for i, m in enumerate(ms):
        comparisons = []
        if i + 1 < len(ms):
            comparisons.append(('next_larger', ms[i + 1], cliff_ratio))
        if 2 <= m <= 8 and 1 in timings:
            comparisons.append(('vs_m1', 1, m1_ratio))
        for rule, ref_m, threshold in comparisons:
            ratio = timings[m] / timings[ref_m]
            if ratio > threshold:
                flags.append(dict(rule=rule, M=m, reference_M=ref_m, ratio=ratio,
                                  threshold=threshold, time_us=timings[m],
                                  reference_us=timings[ref_m]))
    return flags


def load_site(path):
    site = json.loads(Path(path).read_text()) if path else {}
    if not isinstance(site, dict):
        raise ValueError('site must be a JSON object')
    root = site.get('remote_root', '')

    def expand(value):
        if isinstance(value, str):
            return value.replace('{root}', root)
        if isinstance(value, list):
            return [expand(v) for v in value]
        if isinstance(value, dict):
            return {k: expand(v) for k, v in value.items()}
        return value

    return expand(site)


def select_requests(path, top_k):
    """Select S2 GEMM/GEMV kernel-instance rows by summed GPU time, not count."""
    if path is None:
        return []
    rows = []
    with Path(path).open(newline='') as f:
        for line, row in enumerate(csv.DictReader(f), start=2):
            category = row.get('category', '').lower()
            name = row.get('name', row.get('kernel', '')).lower()
            if not (category.startswith(('gemm', 'gemv')) or
                    any(word in name for word in ('gemm', 'gemv', 'matmul', 'skinny', 'cublas'))):
                continue
            ms = float(row['total_ms'])
            positive_number(ms, f'kernels.csv line {line} total_ms')
            rows.append(dict(row, csv_line=line, total_ms=ms))
    return sorted(rows, key=lambda r: (-r['total_ms'], r['csv_line']))[:top_k]


def load_provider(spec):
    module_name, sep, name = spec.rpartition(':')
    if not sep or not module_name or not name:
        raise ValueError('--provider must be path.py:function or module:function')
    if module_name.endswith('.py'):
        path = Path(module_name).resolve()
        module_spec = importlib.util.spec_from_file_location('_shape_provider_' + sha256(path)[:12], path)
        module = importlib.util.module_from_spec(module_spec)
        sys.modules[module_spec.name] = module
        module_spec.loader.exec_module(module)
    else:
        module = importlib.import_module(module_name)
        path = Path(module.__file__).resolve()
    factory = getattr(module, name)
    if not callable(factory):
        raise ValueError('provider entry point must be callable')
    return factory, dict(spec=spec, path=str(path), sha256=sha256(path))


def validate_adapter(adapter, fixture=False):
    """A provider binds the real layer object to apply; never fabricate quant weights."""
    if not isinstance(adapter, dict) or adapter.get('layer') is None:
        raise ValueError('adapter requires a loaded layer object')
    for name in ('apply', 'make_inputs'):
        if not callable(adapter.get(name)):
            raise ValueError(f'adapter.{name} must be callable')
    return validate_metadata(adapter.get('metadata', {}), fixture=fixture)


def validate_metadata(meta, fixture=False):
    if not isinstance(meta, dict):
        raise ValueError('metadata must be a JSON object')
    for name in ('id', 'dtype', 'weight_dtype', 'quant_method'):
        if not isinstance(meta.get(name), str) or not meta[name].strip():
            raise ValueError(f'adapter metadata requires {name}')
    for name in ('N', 'K'):
        positive_int(meta.get(name), f'metadata.{name}')
    source = meta.get('source', {})
    if not isinstance(source, dict):
        raise ValueError('metadata.source must be a JSON object')
    expected = 'fixture' if fixture else 'real_model'
    if source.get('kind') != expected:
        raise ValueError(f'source.kind must be {expected}; fixtures are not real-model evidence')
    for name in ('checkpoint', 'layer'):
        if not isinstance(source.get(name), str) or not source[name].strip():
            raise ValueError(f'source.{name} must identify the checkpoint/fixture and layer')
    if not fixture and source.get('weights') != 'checkpoint':
        raise ValueError('real-model providers must load actual checkpoint weights (source.weights=checkpoint)')
    kernel_rows = meta.get('kernel_rows', [])
    if not isinstance(kernel_rows, list):
        raise ValueError('metadata.kernel_rows must be a list of S2 CSV line numbers')
    for row in kernel_rows:
        positive_int(row, 'kernel_rows entry')
    # Copy only JSON metadata, not tensors, so output provenance is serializable up front.
    return json.loads(json.dumps(meta, allow_nan=False))


def fixture_adapter(torch, n, k, device, seed):
    generator = torch.Generator(device=device).manual_seed(seed)
    weight = torch.randn(n, k, device=device, dtype=torch.bfloat16, generator=generator)

    def make_inputs(m, *, device, seed):
        gen = torch.Generator(device=device).manual_seed(seed)
        return (torch.randn(m, k, device=device, dtype=torch.bfloat16, generator=gen),)

    return dict(layer=weight, apply=lambda w, x: torch.nn.functional.linear(x, w),
                make_inputs=make_inputs,
                metadata=dict(id=f'bf16-linear-N{n}-K{k}', dtype='bfloat16',
                              weight_dtype='bfloat16', N=n, K=k, quant_method='none',
                              source=dict(kind='fixture', checkpoint=f'seed:{seed}',
                                          layer='synthetic_linear', weights='random_fixture')))


def cuda_environment(torch, device):
    torch.cuda.set_device(device)
    props = torch.cuda.get_device_properties(device)
    return dict(device=device, gpu=props.name, compute_capability=list(torch.cuda.get_device_capability(device)),
                torch=torch.__version__, cuda=torch.version.cuda,
                l2_bytes=getattr(props, 'L2_cache_size', getattr(props, 'l2_cache_size', None)))


class L2Evictor:
    """Read/write a buffer larger than L2 before EACH cold timed call, not per graph."""
    def __init__(self, torch, device, environment, l2_mib=None, evict_mib=None):
        reported = environment.get('l2_bytes')
        if l2_mib is not None:
            positive_number(l2_mib, 'l2_mib')
        capacity = int(l2_mib * 1024**2) if l2_mib is not None else reported
        if not capacity:
            raise ValueError('torch does not expose L2 capacity; supply hardware-verified --l2-mib')
        if reported and capacity < reported:
            raise ValueError('--l2-mib must not understate the reported device L2 capacity')
        if evict_mib is not None:
            positive_number(evict_mib, 'evict_mib')
        size = int(evict_mib * 1024**2) if evict_mib is not None else 2 * capacity
        if size < 2 * capacity:
            raise ValueError('eviction buffer must be at least twice L2 capacity')
        self.buffer = torch.zeros(size, device=device, dtype=torch.uint8)
        self.metadata = dict(l2_bytes=capacity, l2_source='cli' if l2_mib is not None else 'device',
                             eviction_bytes=size, cold='read_write_eviction_before_each_call',
                             hot='same_layer_and_input_reuse_after_untimed_prime',
                             timing='in_graph_external_cuda_events_excluding_eviction')

    def __call__(self):
        self.buffer.add_(1)


class GraphTimer:
    """Per-call CUDA events in a graph exclude eviction and host enqueue gaps.

    external=True is required: ordinary captured events may become dependency-only
    nodes. Timings include CUDA event instrumentation and are diagnostic, not kernel
    profiler durations. Both arms use identical instrumentation.
    """
    def __init__(self, torch, fn, args, mode, evictor, reps, warmup):
        if mode not in ('cold', 'hot'):
            raise ValueError('cache mode must be cold or hot')
        positive_int(reps, 'reps')
        positive_int(warmup, 'warmup')
        self.torch = torch
        stream = torch.cuda.Stream()
        stream.wait_stream(torch.cuda.current_stream())
        with torch.cuda.stream(stream), torch.inference_mode():
            for _ in range(warmup):
                fn(*args)
        stream.synchronize()
        self.graph = torch.cuda.CUDAGraph()
        self.events = [(torch.cuda.Event(enable_timing=True, external=True),
                        torch.cuda.Event(enable_timing=True, external=True)) for _ in range(reps)]
        with torch.inference_mode(), torch.cuda.graph(self.graph, stream=stream):
            if mode == 'hot':
                fn(*args)  # Prime again on every replay, including after the cold graph.
            for start, end in self.events:
                if mode == 'cold':
                    evictor()
                start.record()
                self.output = fn(*args)
                end.record()
        stream.synchronize()
        self.sample()  # Untimed warm replay; keeps lazy setup outside reported samples.

    def sample(self):
        self.graph.replay()
        self.torch.cuda.synchronize()
        values = [start.elapsed_time(end) * 1000 for start, end in self.events]
        for value in values:
            positive_number(value, 'CUDA event latency_us')
        return statistics.mean(values)


def benchmark_functions(torch, functions, args, evictor, rounds=10, reps=32, warmup=5):
    """Alternating arm and cache-mode order. One graph per arm/mode, reused."""
    positive_int(rounds, 'rounds')
    timers = {mode: {name: GraphTimer(torch, fn, args, mode, evictor, reps, warmup)
                     for name, fn in functions.items()} for mode in ('cold', 'hot')}
    samples = {mode: {name: [] for name in functions} for mode in timers}
    for round_id in range(rounds):
        modes = ['cold', 'hot'] if round_id % 2 == 0 else ['hot', 'cold']
        names = list(functions) if round_id % 2 == 0 else list(reversed(functions))
        for mode in modes:
            for name in names:
                samples[mode][name].append(timers[mode][name].sample())
    result = {mode: {name: dict(median_us=statistics.median(values), samples_us=values)
                     for name, values in arms.items()} for mode, arms in samples.items()}
    # Callers may compare graph outputs; clone before releasing graph-owned storage.
    with torch.inference_mode():
        outputs = {mode: {name: timer.output.clone() for name, timer in arms.items()}
                   for mode, arms in timers.items()}
    torch.cuda.synchronize()
    return result, outputs


def validate_inputs(torch, inputs, m, metadata, device):
    if not isinstance(inputs, tuple) or not inputs or not isinstance(inputs[0], torch.Tensor):
        raise ValueError('make_inputs must return a tuple with the activation tensor first')
    x = inputs[0]
    if tuple(x.shape) != (m, metadata['K']):
        raise ValueError('activation shape does not match metadata M/K')
    if str(x.dtype).removeprefix('torch.') != metadata['dtype'].removeprefix('torch.'):
        raise ValueError('activation dtype does not match metadata.dtype')
    if x.device != torch.device(device):
        raise ValueError('activation must be on the selected CUDA device')


def validate_output(torch, output, m, n):
    if not isinstance(output, torch.Tensor) or tuple(output.shape) != (m, n):
        raise ValueError(f'apply must return a tensor of shape ({m}, {n})')
    if not bool(torch.isfinite(output).all().item()):
        raise ValueError('apply returned non-finite output')


def ensure_new_output(path, freeze=None):
    path = Path(path)
    freeze = Path(freeze) if freeze else path.with_name(path.name + '.freeze.json')
    if path.resolve() == freeze.resolve():
        raise ValueError('output and freeze paths must differ')
    for p in (path, freeze):
        if p.exists() or p.is_symlink():
            raise ValueError(f'output exists: {p}; use new paths, preserve failed runs')
    return path, freeze


def write_new_json(path, obj):
    # Serialize first so schema/NaN mistakes cannot leave a partial output.
    text = json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + '\n'
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with Path(path).open('x') as f:
        f.write(text)


def add_timing_arguments(parser):
    parser.add_argument('--device', default='cuda:0')
    parser.add_argument('--rounds', type=int, default=10)
    parser.add_argument('--reps', type=int, default=32, help='timed invocations in each graph replay')
    parser.add_argument('--warmup', type=int, default=5)
    parser.add_argument('--seed', type=int, default=0)
    parser.add_argument('--l2-mib', type=float, help='hardware L2 capacity if torch cannot report it')
    parser.add_argument('--evict-mib', type=float, help='eviction buffer size, at least 2x L2; default 2x L2')
    parser.add_argument('--freeze', type=Path, help='new premeasurement manifest; default OUT.freeze.json')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--provider', help='trusted Python path.py:factory or module:factory')
    source.add_argument('--fixture', choices=['bf16-linear'], help='synthetic shape only, NOT a real-model layer')
    parser.add_argument('--site', type=Path, help='site JSON; defaults to built-in screen thresholds')
    parser.add_argument('--kernels', type=Path, help='optional S2 kernels.csv, ranked top_k GEMM/GEMV rows sent to provider')
    parser.add_argument('--n', type=int, default=48, help='fixture output features (historical BA shape: 48)')
    parser.add_argument('--k', type=int, default=5120, help='fixture input features (historical BA shape: 5120)')
    parser.add_argument('--out', required=True, type=Path)
    add_timing_arguments(parser)
    args = parser.parse_args(argv)
    try:
        out_path, freeze_path = ensure_new_output(args.out, args.freeze)
        for name in ('n', 'k', 'rounds', 'reps', 'warmup'):
            positive_int(getattr(args, name), name)
        if args.fixture and args.kernels:
            raise ValueError('--kernels requires a real-model provider, not a fixture')
        site = load_site(args.site)
        screen = screen_config(site)
        requests = select_requests(args.kernels, screen['top_k'])
        if args.kernels and not requests:
            raise ValueError('no GEMM/GEMV rows found in kernels.csv')
        factory, provider_info = load_provider(args.provider) if args.provider else (None, None)
        inputs = {str(p.resolve()): sha256(p) for p in (args.site, args.kernels) if p}
        manifest = dict(schema_version=1, kind='shape_scan_freeze', created_at=datetime.now(timezone.utc).isoformat(),
                        script_sha256=sha256(__file__), inputs=inputs, provider=provider_info,
                        screen=screen, arguments={k: str(v) if isinstance(v, Path) else v for k, v in vars(args).items()})
        write_new_json(freeze_path, manifest)  # Never revise after timing starts.
        import torch
        if not torch.cuda.is_available():
            raise ValueError('CUDA is required for measurement; --help and CPU tests do not need torch/CUDA')
        environment = cuda_environment(torch, args.device)
        evictor = L2Evictor(torch, args.device, environment, args.l2_mib, args.evict_mib)
        if factory:
            adapters = factory(site=site, device=args.device, requests=requests)
        else:
            adapters = [fixture_adapter(torch, args.n, args.k, args.device, args.seed)]
        layers, seen, mapped_rows = [], set(), set()
        for adapter in adapters:
            meta = validate_adapter(adapter, fixture=bool(args.fixture))
            if meta['id'] in seen:
                raise ValueError(f'duplicate layer id: {meta["id"]}')
            seen.add(meta['id'])
            mapped_rows.update(meta.get('kernel_rows', []))
            fn = lambda *inputs: adapter['apply'](adapter['layer'], *inputs)
            measurements = []
            for m in screen['m_values']:
                inputs = adapter['make_inputs'](m, device=args.device, seed=args.seed + m)
                validate_inputs(torch, inputs, m, meta, args.device)
                with torch.inference_mode():
                    validate_output(torch, fn(*inputs), m, meta['N'])
                timings, outputs = benchmark_functions(torch, {'baseline': fn}, inputs, evictor,
                                                       args.rounds, args.reps, args.warmup)
                for mode in ('cold', 'hot'):
                    validate_output(torch, outputs[mode]['baseline'], m, meta['N'])
                    measurements.append(dict(M=m, cache=mode, **timings[mode]['baseline']))
                print(f'{meta["id"]} M={m}: cold={timings["cold"]["baseline"]["median_us"]:.3f}us '
                      f'hot={timings["hot"]["baseline"]["median_us"]:.3f}us', flush=True)
            cliffs = []
            for mode in ('cold', 'hot'):
                flags = detect_cliffs({r['M']: r['median_us'] for r in measurements if r['cache'] == mode},
                                      screen['cliff_ratio'], screen['m1_ratio'])
                cliffs.extend(dict(flag, cache=mode) for flag in flags)
            layers.append(dict(metadata=meta, measurements=measurements, cliffs=cliffs))
        if not layers:
            raise ValueError('provider returned no layers')
        unmapped = [r['csv_line'] for r in requests if r['csv_line'] not in mapped_rows]
        result = dict(schema_version=1, kind='shape_scan', evidence='fixture' if args.fixture else 'real_model',
                      diagnostic_only=True, environment=environment, screen=screen,
                      cache_policy=evictor.metadata, timing=dict(rounds=args.rounds, reps=args.reps, warmup=args.warmup),
                      freeze=dict(path=str(freeze_path.resolve()), sha256=sha256(freeze_path)),
                      selected_kernel_rows=requests, unmapped_kernel_rows=unmapped, layers=layers,
                      warnings=['Screening flags are not gate verdicts or end-to-end gain estimates.',
                                'Cache modes describe eviction/reuse protocols, not measured cache hit rates.'] +
                               (['Some selected S2 rows were not mapped by the provider; S3 screening is incomplete.'] if unmapped else []))
        write_new_json(out_path, result)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, ImportError, RuntimeError) as exc:
        print(f'shape_scan.py: {exc}', file=sys.stderr)
        return 1
    print(f'wrote {out_path}; {sum(len(layer["cliffs"]) for layer in layers)} diagnostic cliff flags')
    return 0


if __name__ == '__main__':
    sys.exit(main())
