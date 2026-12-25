"""新增：用四张模拟 5090 验证从提交到 S0 的显卡预留。"""
import asyncio
import io
import json
import os
import subprocess
import sys
from contextlib import redirect_stdout
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import HTTPException, Response

from api import auto_drive, paa
from api.model_check import MODEL_CHECK


@pytest.fixture
def submit(tmp_path, monkeypatch):
    # 新增：只模拟硬件、模型及 PAA new，选卡和预留执行真实主机脚本。
    root = tmp_path / "runs"
    driver = tmp_path / "run.py"
    driver.touch()
    template = tmp_path / "site.json"
    template.write_text(json.dumps(dict(
        gpus="0", port=30030, stack={"model": {"name": "Qwen3.5-9B"}},
        server={"args": ["--tp-size", "1"]}, gates={"primary": [["P1", "tpot_tokw"]]},
    )))
    monkeypatch.setenv("PAA_RUNS_ROOT", str(root))
    monkeypatch.setenv("PAA_DRIVER", str(driver))
    monkeypatch.setenv("PAA_SITE_CONFIG", str(template))
    monkeypatch.delenv("PAA_RUN_DIR", raising=False)
    monkeypatch.setattr(sys, "path", sys.path.copy())
    if sys.platform == "win32":
        monkeypatch.setitem(sys.modules, "fcntl", SimpleNamespace(LOCK_EX=1, flock=lambda *_: None))
    monkeypatch.setitem(sys.modules, "gpu_lock", SimpleNamespace(status=lambda: [], resources=lambda *_: []))

    def new(cmd, **kwargs):
        assert cmd[1:3] == [str(driver.resolve()), "new"]
        run = root / ("20261215-" + cmd[cmd.index("--name") + 1])
        run.mkdir()
        (run / "S0").mkdir()
        (run / "site.json").write_bytes(Path(cmd[cmd.index("--site") + 1]).read_bytes())
        (run / "state.json").write_text("{}")
        return subprocess.CompletedProcess(cmd, 0, stdout=str(run))

    def execute(script, args, *unused, **kwargs):
        env = {}
        if script == paa.CREATE_RUN:
            exec(MODEL_CHECK, env)
            env.update(require_model=lambda _: (4, 18 * 2**30), gpu_query=lambda _: [],
                       gpu_devices=lambda: [dict(index=i, uuid=f"GPU-{i}", name="NVIDIA GeForce RTX 5090",
                                                 sm="SM120", compute_capability="12.0", driver_version="595.58.03",
                                                 memory_total_mib=32607, memory_free_mib=32110) for i in range(4)])
            script = script.removeprefix(MODEL_CHECK)
        with monkeypatch.context() as host, redirect_stdout(io.StringIO()) as out:
            host.setattr(sys, "argv", ["host", *args])
            host.setattr(subprocess, "run", new)
            try:
                exec(script, env)
            except SystemExit as exc:
                assert exc.code == 0
        return json.loads(out.getvalue())

    monkeypatch.setattr(paa, "_run_paa", execute)

    def create(key, created=True):
        result = paa._create_run(key, request=dict(paa.SUPPORTED_TASK_PROFILE, gpu_num=2))
        assert result["created"] is created
        return root / result["run_id"]

    return create


def allocation(run):
    site = json.loads((run / "site.json").read_bytes())
    return site["gpus"], site["port"]


# 新增：相同模型名的两个目录必须隔离，重复提交只复用原目录和卡数。
@pytest.mark.skipif(os.name != 'posix', reason='实验服务器使用 Linux 目录')
def test_custom_model_submission_and_retry(submit, tmp_path):
    template = Path(os.environ['PAA_SITE_CONFIG'])
    cfg = json.loads(template.read_bytes())
    base = tmp_path/'default'/'Qwen3.5-9B'
    cfg['stack']['model'].update(path=str(base), quant='BF16')
    cfg['server']['args'].extend(['--model-path', str(base), '--trust-remote-code'])
    cfg['workload'] = {'ctx': 1024}
    template.write_text(json.dumps(cfg))
    custom = tmp_path/'custom'/base.name
    custom.mkdir(parents=True)
    (custom/'config.json').write_text(json.dumps(dict(model_type='qwen3_5', dtype='float16',
        vocab_size=150000, max_position_embeddings=8192)))
    (custom/'tokenizer.json').write_text('{}')
    (custom/'chat_template.jinja').write_text('test')
    request = dict(paa.SUPPORTED_TASK_PROFILE, model=str(custom)+'/', gpu_num=2)
    created = paa._create_run('same-key', request=request)
    run = Path(os.environ['PAA_RUNS_ROOT'])/created['run_id']
    site = json.loads((run/'site.json').read_bytes())
    assert site['stack']['model']['path'] == str(custom)
    assert site['stack']['model']['quant'] == 'FP16'
    args = site['server']['args']
    assert args[args.index('--model-path')+1] == str(custom)
    assert '--trust-remote-code' not in args
    custom.rename(custom.with_name('offline'))
    retry = paa._create_run('same-key', request=dict(request, model=str(custom)))
    assert not retry['created'] and retry['run_id'] == created['run_id']
    for model in (str(base), 'Qwen/Qwen3.5-9B'):
        with pytest.raises(HTTPException, match='不同的模型') as err:
            paa._create_run('same-key', request=dict(request, model=model))
        assert err.value.status_code == 409


# 新增：服务器没有预置目录时仍能获取模型列表和可用卡数。
def test_missing_catalog_directory(monkeypatch, tmp_path):
    config = tmp_path/'site.json'
    config.write_text(json.dumps({'stack': {'model': {'path': str(tmp_path/'missing'/'base')}}}))
    monkeypatch.setenv('PAA_SITE_CONFIG', str(config))
    monkeypatch.setenv('PAA_DRIVER', str(tmp_path/'driver.py'))

    def host(script, args, *unused, **kwargs):
        ns = {}
        exec(MODEL_CHECK, ns)
        ns['select_gpu'] = lambda *a, **kw: {'available_gpus': 2}
        with monkeypatch.context() as ctx, redirect_stdout(io.StringIO()) as out:
            ctx.setattr(sys, 'argv', ['host', *args])
            exec(script.removeprefix(MODEL_CHECK), ns)
        return json.loads(out.getvalue())

    monkeypatch.setattr(paa, '_run_paa', host)
    assert asyncio.run(paa.model_catalog()) == {'models': [], 'available_gpus': 2}


def test_distinct_submissions_and_idempotent_retry(submit):
    first = submit("a")
    marker = first / ".api-gpu-reservation.json"
    stamp = marker.stat().st_mtime - 30
    os.utime(marker, (stamp, stamp))
    before = marker.stat().st_mtime_ns
    assert submit("a", created=False) == first
    assert marker.stat().st_mtime_ns == before
    assert allocation(first) == ("0,1", 30030)
    assert allocation(submit("b")) == ("2,3", 30032)
    with pytest.raises(HTTPException, match="空闲卡") as error:
        submit("c")
    assert error.value.status_code == 409
    assert len(list(first.parent.glob("*/state.json"))) == 2


@pytest.mark.parametrize("reason", ["expired", ".api-pause.json", ".api-deleted"])
def test_release_before_s0(submit, reason):
    first = submit("a")
    if reason == "expired":
        os.utime(first / ".api-gpu-reservation.json", (1, 1))
    else:
        (first / reason).write_text('{"status":"paused"}')
    assert allocation(submit("b")) == allocation(first)


def test_launch_error_releases_only_failed_submission(submit, tmp_path, monkeypatch):
    # 新增：通过提交入口触发启动失败，验证不会归还另一单的卡。
    submit("a")
    monkeypatch.setattr(auto_drive, "LOG_ROOT", tmp_path / "logs")
    monkeypatch.setattr(auto_drive, "driver_env", lambda: {})

    def fail(*args):
        raise OSError("模拟启动失败")

    monkeypatch.setattr(auto_drive, "start_driver", fail)
    request = paa.PAARunCreate(model="Qwen/Qwen3.5-9B", gpu_num=2)
    with pytest.raises(OSError, match="模拟启动失败"):
        asyncio.run(paa.submit_run(request, Response(), "b"))
    assert allocation(submit("c")) == ("2,3", 30032)


@pytest.mark.skipif(sys.platform != "linux", reason="需要 Linux 目录 flock")
def test_live_s0_outlasts_timeout_and_releases_on_exit(submit):
    import fcntl

    first = submit("a")
    stage = first / "S0"
    # 新增：真实目录锁覆盖预留超时，退出后残留的 running 状态不能占卡。
    fd = os.open(stage, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        (stage / "api-status.json").write_text('{"status":"running"}')
        os.utime(first / ".api-gpu-reservation.json", (1, 1))
        assert allocation(submit("b")) == ("2,3", 30032)
    finally:
        os.close(fd)
    assert allocation(submit("c")) == allocation(first)
