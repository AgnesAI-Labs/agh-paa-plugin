#!/usr/bin/env python3
"""S4 local original/candidate check: timing plus the reference-error gate (TODO L1).

Fill make_inputs/original/candidate/reference and CASE_METADATA for your candidate.
reference(*inputs) computes the same op at higher precision (see REFERENCE_KINDS) and
returns a float64 tensor; each path's error is measured against it. The candidate passes
when, for every M and in eager and Graph mode, its error <= original error x tolerance
(site gates.ref_err_ratio, default 1.1). bitwise_required ops (pure data movement, integer
accumulation) must instead be bit-exact. This gate is necessary, not sufficient: S5/S6 still run.

The explicit --fixture-smoke compares the same built-in BF16 linear to itself; it validates
the harness, not a patch. Requires bin/shape_scan.py (auto-discovered in an ancestor, or
supplied with --scanner). --help works without torch/CUDA.
"""
import argparse
import importlib.util
import sys
from datetime import datetime, timezone
from pathlib import Path


# Replace this metadata with the real layer/checkpoint and shapes before S4 use.
# reference_kind: one of REFERENCE_KINDS; it documents which reference the op needs.
CASE_METADATA = dict(id='unconfigured', dtype='bfloat16', weight_dtype='bfloat16',
                     N=48, K=5120, quant_method='none', source=dict(kind='unconfigured'),
                     reference_kind='unconfigured')

# Which reference each op class needs (TODO L1). The reference's own error must be at least
# ~100x below the error of the paths being compared.
REFERENCE_KINDS = {
    'fp64': 'BF16/FP16/FP32 compute: same inputs upcast to float64',
    'fp32': 'BF16/FP16 compute only, when float64 is too slow; FP32 error must be >=100x smaller',
    'dequant_fp64': 'FP8/NVFP4 GEMM, quantization unchanged: same quantized values and scales decoded to float64',
    'dequant_fp64+unquantized': 'quantization changed: also compare total error against unquantized float64; S6 mandatory',
    'bitwise': 'pure data movement (pad/copy/layout/KV write/gather) or integer accumulation: bit-exact required',
    'fp64_long': 'long recurrences (GDN/SSM state, long attention): float64 over the full sequence length',
    'discrete': 'top-k/sampling/argmax: compare selected indices, handle ties; implement custom compare',
}


def make_inputs(m):
    # Load/reuse actual layer weights, not fabricated quantized weights.
    raise NotImplementedError('implement make_inputs(m), or use --fixture-smoke')


def original(*args):
    raise NotImplementedError('implement the unchanged baseline callable')


def candidate(*args):
    raise NotImplementedError('implement the candidate callable')


def candidate_off(*args):
    # The candidate's code path with its switch OFF (TODO L17 point 5): CAND_<ID> unset for a patch.py
    # candidate, or the in-source switch (e.g. SGLANG_ENABLE_*) at 0 for a source change. It must reproduce
    # original() bit for bit at every M; otherwise turning the switch off cannot isolate the candidate.
    raise NotImplementedError('implement candidate_off: the candidate code path with its switch off')


def reference(*args):
    # Return float64 output of the same op from the same inputs (decoded quantized values for
    # dequant_fp64). Not needed for reference_kind='bitwise'.
    raise NotImplementedError('implement the high-precision reference, or set reference_kind=bitwise')


def load_scanner(path=None):
    if path is None:
        path = next((p/'bin/shape_scan.py' for p in Path(__file__).resolve().parents
                     if (p/'bin/shape_scan.py').is_file()), None)
    if path is None:
        raise ValueError('cannot find bin/shape_scan.py; supply --scanner /path/to/shape_scan.py')
    spec = importlib.util.spec_from_file_location('_micro_shape_scan', Path(path))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def relative_error(torch, ref, actual):
    """Mean |actual - ref| / mean |ref| in float64 (the metric used for the BA pad16 finding)."""
    scale = ref.abs().mean().item()
    if scale == 0:
        raise ValueError('reference output is all zeros; choose realistic inputs')
    return (actual.double() - ref).abs().mean().item() / scale


def reference_check(torch, ref, outputs, ratio):
    """outputs: {'original': t, 'candidate': t}. Returns per-path error and the gate result."""
    errors = {name: relative_error(torch, ref, out) for name, out in outputs.items()}
    limit = errors['original'] * ratio
    return dict(err_original=errors['original'], err_candidate=errors['candidate'],
                ratio_limit=ratio, err_ratio=(errors['candidate'] / errors['original'] if errors['original'] else None),
                passed=errors['candidate'] <= limit)


def compare_outputs(torch, reference, actual):
    if reference.shape != actual.shape:
        raise ValueError('original/candidate output shapes differ')
    exact = reference.dtype == actual.dtype and torch.equal(
        reference.contiguous().view(torch.uint8), actual.contiguous().view(torch.uint8))
    return dict(max_abs_diff=(reference.double() - actual.double()).abs().max().item(),
                bit_exact=bool(exact), original_dtype=str(reference.dtype), candidate_dtype=str(actual.dtype))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out', type=Path, help='new output JSON; existing outputs/freeze records are refused')
    parser.add_argument('--scanner', type=Path, help='path to shared bin/shape_scan.py')
    parser.add_argument('--fixture-smoke', action='store_true', help='explicit BF16 N48/K5120 identity fixture, no patch')
    parser.add_argument('--m-values', type=int, nargs='+', default=[1, 2, 3, 4, 5, 6, 7, 8, 16, 32])
    parser.add_argument('--ref-err-ratio', type=float, default=1.1,
                        help='candidate error must be <= original error x this; use site gates.ref_err_ratio')
    # Resolve --scanner before loading shared options; copied templates may live
    # outside the package. Neither this import nor --help requires torch.
    bootstrap = argparse.ArgumentParser(add_help=False)
    bootstrap.add_argument('--scanner', type=Path)
    scanner_path = bootstrap.parse_known_args(argv)[0].scanner
    try:
        scanner = load_scanner(scanner_path)
    except (OSError, ValueError, ImportError) as exc:
        print(f'micro.py: {exc}', file=sys.stderr)
        return 1
    scanner.add_timing_arguments(parser)
    args = parser.parse_args(argv)
    try:
        out_path, freeze_path = scanner.ensure_new_output(args.out, args.freeze)
        for name in ('rounds', 'reps', 'warmup'):
            scanner.positive_int(getattr(args, name), name)
        screen = scanner.screen_config({'screen': {'m_values': args.m_values}})
        meta = scanner.validate_metadata(CASE_METADATA) if not args.fixture_smoke else None
        if meta is not None and meta.get('reference_kind') not in REFERENCE_KINDS:
            raise ValueError(f'CASE_METADATA.reference_kind must be one of {sorted(REFERENCE_KINDS)}')
        scanner.positive_number(args.ref_err_ratio, 'ref_err_ratio')
        scanner.write_new_json(freeze_path, dict(
            schema_version=1, kind='micro_freeze', script_sha256=scanner.sha256(__file__),
            # run.py done S4 compares this with a dispatch candidate's declared shape domain (B3 D6).
            created_at=datetime.now(timezone.utc).isoformat(timespec='microseconds'),
            scanner_sha256=scanner.sha256(scanner.__file__),
            case_metadata=meta if not args.fixture_smoke else {'source': {'kind': 'fixture'}},
            arguments={k: str(v) if isinstance(v, Path) else v for k, v in vars(args).items()}))
        import torch
        if not torch.cuda.is_available():
            raise ValueError('CUDA is required for measurement')
        environment = scanner.cuda_environment(torch, args.device)
        evictor = scanner.L2Evictor(torch, args.device, environment, args.l2_mib, args.evict_mib)
        if args.fixture_smoke:
            fixture = scanner.fixture_adapter(torch, 48, 5120, args.device, args.seed)
            meta = fixture['metadata']
            make = lambda m: fixture['make_inputs'](m, device=args.device, seed=args.seed + m)
            baseline = lambda *inputs: fixture['apply'](fixture['layer'], *inputs)
            functions = {'original': baseline, 'candidate': baseline}
            off_fn = baseline
            ref_fn = lambda x: x.double() @ fixture['layer'].double().T
            ref_kind = 'fp64'
        else:
            make = make_inputs
            functions = {'original': original, 'candidate': candidate}
            off_fn = candidate_off
            ref_fn, ref_kind = reference, meta['reference_kind']
        rows = []
        for m in screen['m_values']:
            inputs = make(m)
            scanner.validate_inputs(torch, inputs, m, meta, args.device)
            with torch.inference_mode():
                eager = {name: fn(*inputs).clone() for name, fn in functions.items()}
            for output in eager.values():
                scanner.validate_output(torch, output, m, meta['N'])
            with torch.inference_mode():
                switch_off = compare_outputs(torch, eager['original'], off_fn(*inputs).clone())
            timing, graph_outputs = scanner.benchmark_functions(
                torch, functions, inputs, evictor, args.rounds, args.reps, args.warmup)
            numerical = {'eager': compare_outputs(torch, eager['original'], eager['candidate'])}
            ref = None
            if ref_kind == 'bitwise':
                numerical['eager']['reference'] = dict(kind='bitwise', passed=numerical['eager']['bit_exact'])
            elif ref_kind != 'discrete':
                with torch.inference_mode():
                    ref = ref_fn(*inputs)
                if not isinstance(ref, torch.Tensor) or ref.dtype != torch.float64 or tuple(ref.shape) != tuple(eager['original'].shape):
                    raise ValueError('reference must return a float64 tensor with the output shape')
                numerical['eager']['reference'] = dict(kind=ref_kind, **reference_check(torch, ref, eager, args.ref_err_ratio))
            for mode in ('cold', 'hot'):
                for output in graph_outputs[mode].values():
                    scanner.validate_output(torch, output, m, meta['N'])
                numerical[mode] = compare_outputs(torch, graph_outputs[mode]['original'], graph_outputs[mode]['candidate'])
                numerical[mode]['vs_eager'] = {
                    name: compare_outputs(torch, eager[name], graph_outputs[mode][name]) for name in functions}
                if ref is not None:
                    numerical[mode]['reference'] = dict(kind=ref_kind, **reference_check(
                        torch, ref, {n: graph_outputs[mode][n] for n in functions}, args.ref_err_ratio))
                elif ref_kind == 'bitwise':
                    numerical[mode]['reference'] = dict(kind='bitwise', passed=numerical[mode]['bit_exact'])
                timing[mode]['speedup'] = timing[mode]['original']['median_us'] / timing[mode]['candidate']['median_us']
            rows.append(dict(M=m, timing=timing, numerical=numerical, switch_off=switch_off))
            checks = [numerical[k].get('reference') for k in ('eager', 'cold', 'hot')]
            gate = None if ref_kind == 'discrete' else all(c['passed'] for c in checks)
            rows[-1]['reference_gate'] = gate
            err = numerical['eager'].get('reference', {})
            print(f'M={m}: cold {timing["cold"]["speedup"]:.3f}x, hot {timing["hot"]["speedup"]:.3f}x; '
                  f'eager bit_exact={numerical["eager"]["bit_exact"]}; '
                  + (f'err orig {err["err_original"]:.3e} cand {err["err_candidate"]:.3e} ' if 'err_original' in err else '')
                  + f'reference gate {"n/a (discrete: custom compare)" if gate is None else "PASS" if gate else "FAIL"}; '
                  + f'switch-off bit_exact={switch_off["bit_exact"]}',
                  flush=True)
        gates = [r['reference_gate'] for r in rows]
        reference_gate = None if ref_kind == 'discrete' else all(gates)
        off_failed = [r['M'] for r in rows if not r['switch_off']['bit_exact']]
        scanner.write_new_json(out_path, dict(
            schema_version=2, kind='candidate_micro', metadata=meta, diagnostic_only=True,
            reference=dict(kind=ref_kind, err_ratio=args.ref_err_ratio, passed=reference_gate,
                           failed_m=[r['M'] for r in rows if r['reference_gate'] is False]),
            switch_off=dict(passed=not off_failed, failed_m=off_failed,
                            rule='switch off: candidate code path bit-exact with original, eager, every M'),
            fixture_identity_smoke=args.fixture_smoke, environment=environment, cache_policy=evictor.metadata,
            timing=dict(rounds=args.rounds, reps=args.reps, warmup=args.warmup), rows=rows,
            freeze=dict(path=str(freeze_path.resolve()), sha256=scanner.sha256(freeze_path)),
            warnings=['Reference gate is necessary, not sufficient; S4 hit share and S5/S6 still apply.'] +
                     (['Identity fixture only: no candidate speedup claim.'] if args.fixture_smoke else [])))
    except (OSError, ValueError, TypeError, KeyError, AttributeError, ImportError, RuntimeError) as exc:
        print(f'micro.py: {exc}', file=sys.stderr)
        return 1
    print(f'wrote {out_path}; reference gate '
          f'{"n/a" if reference_gate is None else "PASS" if reference_gate else "FAIL"}; '
          f'switch-off {"PASS" if not off_failed else "FAIL at M=" + str(off_failed)}')
    return 0 if reference_gate is not False and not off_failed else 2


if __name__ == '__main__':
    sys.exit(main())
