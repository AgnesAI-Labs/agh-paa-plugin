"""新增：用小型追踪库核对每行补采统计，不启动模型或显卡。"""
from contextlib import closing
import csv
import json
import sqlite3

import pytest

from tools.lt_capture import metrics


@pytest.fixture
def capture(tmp_path):
    trace = tmp_path/'S2/DIAG_NSYS/trace.sqlite'
    trace.parent.mkdir(parents=True)
    with closing(sqlite3.connect(trace)) as db:
        db.executescript("""
        CREATE TABLE StringIds(id,value);
        INSERT INTO StringIds VALUES (1,'decode_with_kv'), (2,'gemm');
        CREATE TABLE NVTX_EVENTS(start,end,globalTid,text);
        CREATE TABLE CUPTI_ACTIVITY_KIND_RUNTIME(start,correlationId,globalTid);
        CREATE TABLE CUPTI_ACTIVITY_KIND_KERNEL(start,end,deviceId,shortName,correlationId,globalPid,
          gridX,gridY,gridZ,blockX,blockY,blockZ);
        """)
        # 同名不同形状、同形状不同批量/上下文区间、不同内核均须拆开。
        rows = [(1,8,2,512,1),(1,8,2,1024,3),(1,8,2,2048,9),
                (1,7,2,512,2),(1,8,1,512,4),(1,8,2,65536,5),(2,8,2,512,6)]
        for cid, (name, grid, bs, ctx, us) in enumerate(rows, 1):
            t = 20000*cid
            db.execute('INSERT INTO NVTX_EVENTS VALUES (?,?,16777218,?)',
                       (t-100,t+100,f'OB:DECODE:{bs}:ext0:ctx{ctx}'))
            db.execute('INSERT INTO CUPTI_ACTIVITY_KIND_RUNTIME VALUES (?,?,16777218)',(t,cid))
            db.execute('INSERT INTO CUPTI_ACTIVITY_KIND_KERNEL VALUES (?,?,0,?,?,16777216,?,1,1,32,1,1)',
                       (t+1,t+1+us*1000,name,cid,grid))
        db.commit()
    report, rows = metrics.attribute.analyze(trace, None)
    (tmp_path/'S2/breakdown.json').write_text(json.dumps(report))
    with (tmp_path/'S2/kernels.csv').open('w', newline='') as out:
        writer = csv.DictWriter(out, metrics.attribute.CSV_FIELDS)
        writer.writeheader()
        writer.writerows(rows)
    return tmp_path, trace


def test_measured_rows_use_exact_batch_shape_and_kernel(capture):
    first, second = metrics.measure(*capture, [2,3], original=True)
    assert first['count'] == 3 and first['line'] == 2 and first['bs'] == 2
    assert [first[k] for k in ('p50_us','p95_us','max_us')] == [3,9,9]
    assert first['mean_us'] == pytest.approx(13/3) and first['total_ms'] == pytest.approx(.013)
    assert [first[k] for k in ('ctx_min','ctx_p50','ctx_max')] == [512,1024,2048]
    assert second['line'] == 3 and second['count'] == 1 and second['p50_us'] == 6
    assert str(capture[0]) not in str(first)


@pytest.mark.parametrize('lines', [[],[2,2],[True],[20]])
def test_bad_measurement_request(capture, lines):
    with pytest.raises(ValueError):
        metrics.measure(*capture, lines, original=True)


@pytest.mark.parametrize('field,value', [('count','2'),('total_ms','0.0131')])
def test_source_totals_must_match_trace(capture,field,value):
    table = capture[0]/'S2/kernels.csv'
    with table.open(newline='') as stream:
        rows = list(csv.DictReader(stream))
    rows[0][field] = value
    with table.open('w', newline='') as out:
        writer = csv.DictWriter(out, metrics.attribute.CSV_FIELDS)
        writer.writeheader()
        writer.writerows(rows)
    with pytest.raises(ValueError, match='不一致'):
        metrics.measure(*capture, [2], original=True)


def test_replay_can_change_sample_count_but_not_signature(capture):
    run, trace = capture
    with closing(sqlite3.connect(trace)) as db:
        db.execute('DELETE FROM CUPTI_ACTIVITY_KIND_KERNEL WHERE correlationId=3')
        db.commit()
    with pytest.raises(ValueError, match='指纹'):
        metrics.measure(run,trace,[2],original=True)
    assert metrics.measure(run,trace,[2],original=False)[0]['count'] == 2
    with closing(sqlite3.connect(trace)) as db:
        db.execute('UPDATE CUPTI_ACTIVITY_KIND_KERNEL SET blockY=2')
        db.commit()
    with pytest.raises(ValueError, match='未命中'):
        metrics.measure(run,trace,[2],original=False)


def test_replay_requires_coverage(capture):
    with closing(sqlite3.connect(capture[1])) as db:
        db.execute('DELETE FROM CUPTI_ACTIVITY_KIND_RUNTIME WHERE correlationId=7')
        db.commit()
    with pytest.raises(ValueError, match='覆盖率'):
        metrics.measure(*capture,[2],original=False)


def test_missing_trace_is_not_created(capture):
    run, trace = capture
    trace.unlink()
    with pytest.raises(ValueError) as err:
        metrics.measure(run, trace, [2], original=True)
    assert str(run) not in str(err.value) and not trace.exists()
