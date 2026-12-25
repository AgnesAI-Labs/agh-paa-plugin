"""新增：构造临时 Nsight 表验证补采，不需要显卡或真实权重。"""
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import sqlite3

import pytest

from api.s3_auto import S3_AUTO
from tools.lt_capture.analyze import analyze

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('lt_attribute', ROOT/'drivers/source-override-code/bin/attribute.py')
attribute = importlib.util.module_from_spec(spec)
spec.loader.exec_module(attribute)
SIGNATURE = ('gemm', 8,32,1,32,1,1)


def fixture(folder):
    folder.mkdir(parents=True,exist_ok=True)
    db = sqlite3.connect(folder/'trace.sqlite')
    db.executescript("""
    CREATE TABLE StringIds(id,value);
    INSERT INTO StringIds VALUES (1,'paa_lt_begin'),(2,'gemm'),(3,'paa_lt_end');
    CREATE TABLE NVTX_EVENTS(start,end,globalTid,text);
    INSERT INTO NVTX_EVENTS VALUES (1,800,16777218,'OB:DECODE:3:ext0:ctx1024');
    CREATE TABLE CUPTI_ACTIVITY_KIND_RUNTIME(start,correlationId,globalTid);
    CREATE TABLE CUPTI_ACTIVITY_KIND_KERNEL(start,end,deviceId,shortName,correlationId,globalPid,
      gridX,gridY,gridZ,blockX,blockY,blockZ,streamId,contextId,graphNodeId);
    """)
    labels = [[0,2,'self_attn.o_proj',4,4096,4096,False],[1,4,'mlp.down_proj',8,4096,12288,True]]
    (folder/'layers-1.jsonl').write_text(''.join(json.dumps(v)+'\n' for v in labels))
    for cid in range(1,7):
        db.execute('INSERT INTO CUPTI_ACTIVITY_KIND_RUNTIME VALUES (?,?,?)',(cid*10,cid,16777218))
    def kernel(t, name, cid, graph=0, stream=9):
        dims = SIGNATURE[1:] if name==2 else (1,1,1,1+int(bool(graph)),1,1)
        db.execute('INSERT INTO CUPTI_ACTIVITY_KIND_KERNEL VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                   (t,t+10,0,name,cid,16777216,*dims,stream,1,graph))
    for i in range(1,4):
        kernel(100+i*10,i,i)
    for replay in (4,5):
        for i in range(1,4):
            kernel(replay*100+i*10,i,replay,graph=i)
    kernel(425,2,4,graph=5,stream=10)
    kernel(600,2,6)
    db.commit()
    return db


def test_eager_graph_and_other_stream(tmp_path):
    fixture(tmp_path).close()
    stats = analyze(tmp_path,{SIGNATURE:0},attribute)
    assert (stats['total_ns'],stats['matched_ns'],stats['confirmed_ns'],stats['unmatched_ns']) == (50,50,30,20)
    assert [(r['layer'],r['graph'],r['count']) for r in stats['rows']] == [(2,False,1),(4,True,2)]


@pytest.mark.parametrize('mutation',[
    'DELETE FROM CUPTI_ACTIVITY_KIND_KERNEL WHERE start=530',
    'UPDATE CUPTI_ACTIVITY_KIND_KERNEL SET correlationId=6 WHERE start=420',
    'UPDATE CUPTI_ACTIVITY_KIND_KERNEL SET graphNodeId=0 WHERE start=410',
    'UPDATE CUPTI_ACTIVITY_KIND_KERNEL SET streamId=2 WHERE start=430',
    "UPDATE NVTX_EVENTS SET text='OB:PREFILL:3:ext3:ctx1024'",
    'DELETE FROM CUPTI_ACTIVITY_KIND_RUNTIME',
])
def test_bad_capture_fails_closed(tmp_path, mutation):
    db = fixture(tmp_path)
    db.execute(mutation)
    db.commit()
    db.close()
    with pytest.raises(ValueError):
        analyze(tmp_path,{SIGNATURE:0},attribute)


def test_review_binds_frozen_inputs_and_actual_files(tmp_path):
    run = tmp_path/'run'
    dest = run/'S3/lt-capture'
    folder = dest/'LT_LAYER_NSYS'
    fixture(folder).close()
    stats = analyze(folder,{SIGNATURE:0},attribute)
    def sha(path):
        return hashlib.sha256(path.read_bytes()).hexdigest()
    ns = dict(globals(),run=run,sha=sha,read=lambda p:json.loads(p.read_bytes()))
    exec(S3_AUTO, ns)
    attach = ns['lt_capture_evidence']
    candidate = dict(weight_layer_ids={'self_attn.o_proj':[2],'mlp.down_proj':[4]},
                     shape_families=[dict(layers=['self_attn.o_proj'],m=[4],n=4096,k=4096),
                                     dict(layers=['mlp.down_proj'],m=[8],n=4096,k=12288)],
                     signature_map={'down|linear_out|o|lt_small_dense':[SIGNATURE]})
    with pytest.raises(ValueError,match='未完成'):
        attach(candidate)
    inputs = {}
    for key in ('site.json','S0/freeze.json','sglang-source.json','S2/diagnose-frozen.json',
                'S2/kernels.csv','S2/breakdown.json','S3/api-screening/summary.json',
                'S3/candidates/LT_SMALL_DENSE/signature-map.json','S3/candidates/LT_SMALL_DENSE/manifest.json'):
        path = run/key
        path.parent.mkdir(parents=True,exist_ok=True)
        path.write_text(json.dumps(dict(nsys_window_s=[400,600])))
        inputs[key] = sha(path)
    for path in (folder/'launch.json',folder/'done.json',dest/'markers.so',dest/'lt-capture-frozen.json'):
        path.write_text('{}')
    artifacts = {p.relative_to(dest).as_posix():sha(p) for p in dest.rglob('*') if p.is_file()}
    report = dest/'report.json'
    report.write_text(json.dumps(dict(run=run.name,inputs=inputs,window=[400,600],stats=stats,artifacts=artifacts)))
    (dest/'complete.json').write_text(json.dumps(dict(report_sha256=sha(report))))
    attach(candidate)
    assert candidate['supplemental_capture']['confirmed_pct'] == 60
    (folder/'trace.sqlite').write_bytes(b'changed')
    with pytest.raises(ValueError,match='原始资料'):
        attach(candidate)
    (run/'S2/kernels.csv').write_bytes(b'changed')
    with pytest.raises(ValueError,match='冻结输入'):
        attach(candidate)


def test_server_projection_regex_matches_direct_o_proj_and_collect_uses_shared_cudart():
    from tools.lt_capture.server import PROJECTION, normalize_projection

    cases = [
        ('language_model.model.layers.3.o_proj', (3, 'self_attn.o_proj')),
        ('model.layers.7.self_attn.o_proj', (7, 'self_attn.o_proj')),
        ('language_model.model.layers.0.linear_attn.out_proj', (0, 'linear_attn.out_proj')),
        ('language_model.model.layers.31.mlp.down_proj', (31, 'mlp.down_proj')),
    ]
    for path, expected in cases:
        match = PROJECTION.search(path)
        assert match is not None, f'unmatched: {path}'
        assert (int(match[1]), normalize_projection(match[2])) == expected

    collect_src = (ROOT / 'tools/lt_capture/collect.py').read_text(encoding='utf-8')
    assert "'--cudart','shared'" in collect_src or "'--cudart', 'shared'" in collect_src


def test_analyze_decodes_real_nsys_global_pid_with_serial_id(tmp_path):
    db = fixture(tmp_path)
    # 真实 Nsight Systems 的 globalPid/globalTid 高位含 serialId=1，低 24 位（移位后）才是 OS PID。
    serial_shift = 1 << 48
    db.execute('UPDATE NVTX_EVENTS SET globalTid = globalTid + ?', (serial_shift,))
    db.execute('UPDATE CUPTI_ACTIVITY_KIND_RUNTIME SET globalTid = globalTid + ?', (serial_shift,))
    db.execute('UPDATE CUPTI_ACTIVITY_KIND_KERNEL SET globalPid = globalPid + ?', (serial_shift,))
    db.commit()
    db.close()
    stats = analyze(tmp_path, {SIGNATURE: 0}, attribute)
    assert (stats['total_ns'], stats['matched_ns'], stats['confirmed_ns'], stats['unmatched_ns']) == (50, 50, 30, 20)


def test_analyze_allows_small_hardware_clock_tick_overlap_and_rejects_real_overflow(tmp_path):
    # 允许 <=256ns 且不越过 paa_lt_end.end 的 32ns 硬件时钟尾重叠
    ok_dir = tmp_path / 'ok'
    db = fixture(ok_dir)
    db.execute('UPDATE CUPTI_ACTIVITY_KIND_KERNEL SET start=430, end=430+512 WHERE start=430')
    db.execute('UPDATE CUPTI_ACTIVITY_KIND_KERNEL SET end=430+64 WHERE start=420')
    db.commit()
    db.close()
    stats = analyze(ok_dir, {SIGNATURE: 0}, attribute)
    assert stats['confirmed_ns'] > 0

    # 真正越过结束标记末尾仍必须 fail-closed
    bad_dir = tmp_path / 'bad'
    db = fixture(bad_dir)
    db.execute('UPDATE CUPTI_ACTIVITY_KIND_KERNEL SET end=450 WHERE start=420')
    db.commit()
    db.close()
    with pytest.raises(ValueError, match='计算越过投影边界'):
        analyze(bad_dir, {SIGNATURE: 0}, attribute)
