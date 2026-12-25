"""新增：用 CNB 固定候选和模拟 S2 数据验证送审内容，不启动 GPU。"""
from collections import defaultdict
import csv
import hashlib
import json
import re
import shutil
from pathlib import Path

import pytest

from api.candidate_profiles import PROFILES
from api.paa_s4 import KERNEL_MATCH
from api.s3_auto import S3_AUTO, _review_material


@pytest.fixture
def material(tmp_path, request):
    run = tmp_path / 'run'
    stage = run / 'S3'
    bundle = stage / 'api-screening'
    bundle.mkdir(parents=True)
    folder = stage / 'candidates/LT_SMALL_DENSE'
    shutil.copytree(Path(__file__).parents[1] / 'delivery/lt-small-dense-inputs', folder)
    spec = json.loads((folder / 'manifest.json').read_bytes())
    spec['candidate_source_sha256'] = PROFILES['LT_SMALL_DENSE']['candidate_source_sha256']
    (folder / 'manifest.json').write_text(json.dumps(spec, indent=2))
    for f in ('methods.json', 'kb-lookup.json', 'closed.json'):
        (bundle / f).write_text('{}')
    kernels = run / 'S2/kernels.csv'
    kernels.parent.mkdir()
    site = run / 'site.json'
    profile_path = kernels.with_name('breakdown.json')
    model = tmp_path / 'model'
    model.mkdir()
    header = {'model.language_model.layers.0.' + name + '.weight': dict(shape=[4096,k],dtype='BF16')
              for name,k in [('linear_attn.out_proj',4096),('mlp.down_proj',12288)]}
    blob = json.dumps(header).encode()
    (model/'part.safetensors').write_bytes(len(blob).to_bytes(8,'little') + blob)
    (model/'model.safetensors.index.json').write_text(json.dumps(
        dict(weight_map=dict.fromkeys(header, 'part.safetensors'))))
    site.write_text(json.dumps(dict(stack=dict(model=dict(path=str(model))), gates=dict(hit_gain_bound_min=.01))))
    profile_path.write_text(json.dumps(dict(total_gpu_ms=getattr(request, 'param', 100), mode='nvtx_batch')))
    signature = next(iter(json.loads((folder / 'signature-map.json').read_bytes()).values()))[0]
    with kernels.open('w', newline='') as f:
        writer = csv.writer(f)
        writer.writerow('name grid_x grid_y grid_z block_x block_y block_z batch_type bs count total_ms mean_us pct_all_gpu'.split())
        writer.writerow([*signature, 'DECODE', 3, 200, 20, 100, 20])
        writer.writerow([*signature, 'PREFILL', 1, 800, 80, 100, 80])
    def sha(path):
        return hashlib.sha256(path.read_bytes()).hexdigest()
    hashes = {str(p.relative_to(run)):sha(p) for p in (kernels, profile_path, site)}
    (bundle / 'summary.json').write_text(json.dumps(dict(source_sha256=hashes)))
    ns = dict(globals(), run=run, stage=stage, bundle=bundle, site=site, kernels=kernels,
              profile_path=profile_path, sha=sha, read=lambda p:json.loads(p.read_bytes()),
              candidate_preference=lambda:None, profiles=PROFILES, s4_spec=lambda *_:spec)
    exec(KERNEL_MATCH + S3_AUTO, ns)
    return ns['review_inputs'], folder, model


def test_lt_review_separates_shapes_from_measurement(material):
    load, _, model = material
    data, digest = load()
    c = _review_material(data)['candidates'][0]
    assert c['share'] == .2 and len(c['matched_kernels']) == 1
    row = c['matched_kernels'][0]
    assert [row[k] for k in ('bs', 'count', 'total_ms', 'mean_us')] == ['3','200','20','100']
    square, down = c['shape_families']
    assert c["weight_layer_ids"]["mlp.down_proj"] == [0]
    assert square['k'] == 4096 and square['m'] == [1,2,4,8,12,16]
    assert down['k'] == 12288 and down['m'] == [2,4,8,12,16]
    assert c['signature_evidence']['matched_ms'] == 20
    assert c['signature_evidence']['layer_attribution'] == 'unverified'
    assert 'k' not in c and 'm' not in c and str(model) not in json.dumps(c)
    assert digest == load()[1]


def test_lt_rejects_changed_inputs(material):
    load, folder, model = material
    (folder / 'implementation-evidence.json').write_text('[]')
    with pytest.raises(ValueError, match='LT_SMALL_DENSE'):
        load()


def test_wrong_down_shape_stops_review(material):
    load, _, model = material
    shard = model/'part.safetensors'
    shard.write_bytes(shard.read_bytes().replace(b'12288', b'12000'))
    with pytest.raises(ValueError, match='权重与候选不符'):
        load()


@pytest.mark.parametrize('material', [200], indirect=True)
def test_changed_timing_stops_review(material):
    load, _, _ = material
    with pytest.raises(ValueError, match='S2 计时不一致'):
        load()


# 新增：提供完整的空知识库，确保测试走到登记前校验。
@pytest.fixture
def trial_material(material):
    load, folder, _ = material
    for file in ('kb-lookup.json','methods.json','closed.json'):
        (folder.parents[1]/'api-screening'/file).write_text('{"rows":[],"memory_entries":[]}')
    return material


# 新增：构造同一轮的逐层报告，保留一部分不能配对的签名时间。
def add_capture(load, *, confirmed=18, signature=0, replay='ok'):
    ns = load.__globals__
    run, sha = ns['run'], ns['sha']
    dest = run/'S3/lt-capture'
    folder = dest/'LT_LAYER_NSYS'
    folder.mkdir(parents=True)
    (run/'S0').mkdir()
    req = dict(id=1, input_len=512, output_len=32)
    workload = run/'S0/workload.json'
    workload.write_text(json.dumps(dict(requests=[req])))
    (run/'S0/freeze.json').write_text(json.dumps(dict(workload_sha256=sha(workload))))
    (run/'sglang-source.json').write_text('{}')
    (run/'S2/diagnose-frozen.json').write_text('{"nsys_window_s":[400,600]}')
    row = dict(req, completion_tokens=32)
    if replay == 'error':
        row['error'] = 'incomplete stream'
    if replay == 'wrong_id':
        row['id'] = 2
    if replay == 'short':
        row['completion_tokens'] = 31
    if replay != 'missing':
        (folder/'P1.json').write_text(json.dumps(dict(rows=[row])))
    for f in ('trace.sqlite','launch.json','done.json','layers-1.jsonl'):
        (folder/f).write_text('{}')
    for f in ('lt-capture-frozen.json','markers.so'):
        (dest/f).write_text('{}')
    artifacts = {p.relative_to(dest).as_posix():sha(p) for p in dest.rglob('*') if p.is_file()}
    keys = ['site.json','S0/freeze.json','sglang-source.json','S2/diagnose-frozen.json',
            'S2/kernels.csv','S2/breakdown.json','S3/api-screening/summary.json',
            'S3/candidates/LT_SMALL_DENSE/signature-map.json','S3/candidates/LT_SMALL_DENSE/manifest.json']
    stats = dict(total_ns=1000, matched_ns=206, confirmed_ns=confirmed, unmatched_ns=206-confirmed,
                 rows=[dict(layer=0, projection='mlp.down_proj', m=4, n=4096, k=12288,
                            signature=signature, graph=True, count=1, ns=confirmed)])
    report = dest/'report.json'
    report.write_text(json.dumps(dict(run=run.name, inputs={k:sha(run/k) for k in keys},
                                      window=[400,600], artifacts=artifacts, stats=stats)))
    (dest/'complete.json').write_text(json.dumps(dict(report_sha256=sha(report))))


# 新增：走原生复核校验，模拟模型提交 PASS，不能靠模型自己遵守提示。
def check_trial(load, data, digest):
    answer = dict(candidate='LT_SMALL_DENSE', digest=digest, decision='PASS', reason='试验候选',
                  kernels=[], memory=[], methods=[], closed=[])
    load.__globals__['apply_review'](data, digest, answer, validate_only=True)


def test_lt_capture_can_support_trial_without_relabeling_s2(trial_material):
    load, folder, _ = trial_material
    add_capture(load, confirmed=197)
    data, digest = load()
    c = data['candidates'][0]
    assert c['share'] == .2 and c['signature_evidence']['layer_attribution'] == 'unverified'
    capture = c['supplemental_capture']
    assert capture['unmatched_ns'] == 9
    assert capture['trial'] == dict(eligible=True, signatures=[0], supported_ns=197,
                                    supported_pct=19.7, replay_count=1)
    assert '无法唯一归属时必须 HOLD' not in c['signature_evidence']['note']
    assert digest == load()[1]
    check_trial(load, data, digest)
    assert not (folder.parents[1]/'agent-candidate-review.json').exists()


@pytest.mark.parametrize('case', ['absent','missing','below_gate','different_signature'])
def test_lt_unverified_or_insufficient_capture_cannot_pass(trial_material, case):
    load, _, _ = trial_material
    if case != 'absent':
        add_capture(load, confirmed=9 if case=='below_gate' else 197,
                    signature=1 if case=='different_signature' else 0, replay=case)
    with pytest.raises(ValueError, match='补采'):
        check_trial(load, *load())


@pytest.mark.parametrize('case', ['error','wrong_id','short'])
def test_lt_bad_replay_blocks_trial(material, case):
    load, _, _ = material
    add_capture(load, replay=case)
    with pytest.raises(ValueError, match='回放'):
        load()


# 新增：核对模型真正收到的材料，并确认 HOLD 不会被自动改成 PASS。
def test_lt_trial_prompt_respects_reviewer_hold(trial_material, monkeypatch):
    from api import paa, s3_auto
    load, _, _ = trial_material
    add_capture(load, confirmed=197)
    data, digest = load()
    def call(script, args, *a, **kw):
        assert args[0] == 'auto-inputs'
        return dict(status='ready', data=data, digest=digest)
    def review(cli, prompt, agent):
        assert agent == 'paa-s3'
        rules, body = prompt.split('\n', 1)
        assert 'trial.eligible' in rules and 'trial.supported_pct' in rules
        capture = json.loads(body)['candidates'][0]['supplemental_capture']
        assert capture['trial']['eligible'] and 'P1.json' not in body
        raise s3_auto.StageReviewError('尚未核实回退路径')
    monkeypatch.setenv('PAA_RUNS_ROOT', 'fixture')
    monkeypatch.setenv('PAA_DRIVER', 'fixture')
    monkeypatch.setattr(paa, '_run_paa', call)
    monkeypatch.setattr(s3_auto, 'ask_reviewer', review)
    with pytest.raises(s3_auto.StageReviewError, match='尚未核实回退路径'):
        s3_auto._review_s3('run', 'cli')
