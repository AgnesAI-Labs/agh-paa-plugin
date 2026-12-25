"""隔离远端测量和模型复核，实际启动控制台推进子进程。"""
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import auto_drive, paa
from tools import drive_run

RID = "20261212-api-" + "f" * 24


@pytest.fixture
def console(tmp_path, monkeypatch):
    monkeypatch.setattr(auto_drive, "LOG_ROOT", tmp_path)
    for key in ("PAA_RUNS_ROOT", "PAA_RUN_DIR", "PAA_DRIVER", "PAA_OPENCODE_BIN"):
        monkeypatch.setenv(key, sys.executable)
    monkeypatch.setenv("OPT_DRIVE_POLL", "0.01")
    monkeypatch.setenv("PYTHONPATH", os.pathsep.join((str(tmp_path), str(auto_drive.ROOT))))
    created = set()
    def create(key, request):
        fresh = key not in created
        created.add(key)
        return dict(run_id=RID, created=fresh)
    monkeypatch.setattr(paa, "_create_run", create)
    app = FastAPI()
    app.include_router(paa.router)
    return TestClient(app)


def submit(client):
    return client.post("/v1/paa/runs", headers={"Idempotency-Key": "same"},
                       json={"model": "Qwen/Qwen3.5-9B", "gpu_num": 2})


def test_console_to_report(console, tmp_path):
    # 新增：保留真实脚本、阶段选择和进程锁，仅隔离外部调用。
    (tmp_path / "sitecustomize.py").write_text("""
import os
from pathlib import Path
from api import paa, runner, opencode_stage, s3_auto, store, auto_drive
auto_drive.prepare_candidate=lambda rid:record('inputs')
store.DB_PATH=Path(__file__).with_name('isolated.db')
events=Path(__file__).with_name('events.txt')
def record(step):
    with events.open('a') as f: print(step,file=f)
def dispatch(step,rid,decision):
    assert rid == os.environ['PAA_AUTO_RUN_ID']
    if step=='s5_review': assert decision=='checked'
    record(step)
    return {'status':'registered'}
def snap(stage,action=None,**extra):
    return dict(next_stage=stage,required_action=action,status='needs_human' if action else 'pending',**extra)
steps=iter([snap('S0','confirm_s0_protocol'),snap('S1'),snap('S2'),snap('S3'),
    snap('S3','review_s3_candidates'),snap('S4','choose_candidate'),snap('S5'),
    dict(status='queued',next_stage='S5'),snap('S5','review_api_s5'),snap('S6'),
    dict(status='running',next_stage='S6'),snap('S7'),
    dict(status='candidate_closed',candidate_result='pass')])
paa._read_snapshot=lambda *a,**kw: next(steps)
runner.dispatch=dispatch
opencode_stage.review_stage=lambda *a:'checked'
s3_auto.auto_review_s3=lambda *a:record('s3_review')
""", encoding="utf-8")
    assert submit(console).status_code == 201
    assert submit(console).status_code == 200
    log = tmp_path / RID / "driver.log"
    for _ in range(150):
        if "终态" in log.read_text(encoding="utf-8"):
            break
        time.sleep(0.1)
    assert "终态" in log.read_text(encoding="utf-8"), log.read_text(encoding="utf-8")
    assert (tmp_path / "events.txt").read_text().splitlines() == [
        "s0", "s1", "s2", "s3", "inputs", "s3_review", "s4", "s5", "s5_review", "s6", "s7"]


@pytest.mark.parametrize("status", ["pausing", "paused"])
def test_pause_never_dispatches(monkeypatch, status):
    monkeypatch.setattr(sys, "argv", ["driver", "--run", RID])
    monkeypatch.setattr(paa, "_read_snapshot", lambda *a, **kw: dict(status=status, next_stage="S5"))
    monkeypatch.setattr(drive_run, "apply_defaults", lambda: {})
    monkeypatch.setattr(drive_run.runner, "dispatch", lambda *a: pytest.fail("不应派发"))
    assert drive_run.main() == 3


def test_launch_failure_can_retry_once(console, monkeypatch):
    # 新增：启动失败必须撤回原任务的预留，不能在重试成功后重复撤回。
    released = []
    monkeypatch.setattr(paa, "release_pending_gpus", released.append)
    calls = []
    def spawn(*args, **kwargs):
        calls.append(args)
        if len(calls) == 1:
            raise OSError("failed")
    monkeypatch.setattr(auto_drive.subprocess, "Popen", spawn)
    assert submit(console).status_code == 503
    assert submit(console).status_code == 200
    assert submit(console).status_code == 200
    assert len(calls) == 2
    assert released == [RID]


def test_resume_only_after_accepted(console, tmp_path, monkeypatch):
    (tmp_path / RID).mkdir()
    (tmp_path / RID / "driver.log").touch()
    calls = []
    outcomes = iter(["needs_human", "queued"])
    # 旧 S5 自动任务仅在恢复被受理后重新启动推进器。
    monkeypatch.setattr(paa, "_read_snapshot", lambda rid: dict(
        managed=True, next_stage="S5", status="needs_human", required_action="review_s5_interruption"))
    def resume(*args):
        return {"status": next(outcomes)}
    monkeypatch.setattr(paa, "_run_s5_sync", resume)
    monkeypatch.setattr(auto_drive, "start_driver", lambda rid, env, resume: calls.append((rid, resume)))
    for count in (0, 1):
        assert console.post(f"/v1/paa/runs/{RID}/resume", json={}).status_code == 202
        assert len(calls) == count
    assert calls == [(RID, True)]


# 新增：运行真实表单逻辑，模拟模型列表、延迟预检和提交，不连接实验服务器。
def test_create_form_preflight_and_capture_consent():
    # 修改：页面默认勾选，用户可选择只使用已采集的数据。
    html = Path("api/console/index.html").read_text(encoding="utf8")
    assert 'id="create-auto-capture" type="checkbox" name="auto_capture" checked' in html
    # 新增：本次授权包含不同需求的多次回放，相同需求不重复占卡。
    assert "多次" in html and "相同需求复用" in html and "补采一次" not in html
    if not shutil.which("node"):
        pytest.skip("需要 Node")
    js = Path("api/console/console.js").read_text(encoding="utf8")
    form = js[js.index("let checkSequence = 0;"):js.index('$("start-stage").addEventListener')]
    source = """
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const api = "/v1/paa/runs", state = {}, button = {}, fields = {};
const $ = id => fields[id] ??= {addEventListener(type, handler) { this[type] = handler; }};
const dialog = $("create-dialog"), model = $("create-model"), gpus = $("create-gpus");
const consent = $("create-auto-capture");
consent.checked = true;
// 新增：模拟手填目录，初始值与浏览器空输入框一致。
const path = $("create-model-path");
path.value = "";
dialog.showModal = () => { dialog.open = true; };
dialog.close = () => { dialog.open = false; };
// 修改：记录真实下拉选项，核对显示文字和提交用的模型 ID。
model.replaceChildren = (...options) => { model.options = options; };
gpus.valueAsNumber = 1;
$("create-form").querySelector = () => button;
function Option(text, value) { this.text = text; this.value = value; }
// 新增：模拟原生 FormData，勾选时会提交字符串，未勾选则不传字段。
function FormData() {
  return [["model",model.value], ["gpu_num",String(gpus.valueAsNumber)], ...(consent.checked ? [["auto_capture","on"]] : [])];
}
const checks = [], posts = [], prompts = [];
// 修改：使用服务器返回的两个模型 ID，混入其他模型和 9B 的 FP8 版本。
const qwen9 = "Qwen/Qwen3.5-9B", radix = "Qwen/Qwen3.8-27B-NVFP4-RadixArk";
const other = {id:"agnes-2.0-flash", display_name:"agnes-2.0-flash", quant:"GPTQ"};
const nine = {id:qwen9, display_name:"Qwen3.5-9B", quant:"BF16"};
const large = {id:radix, display_name:"Qwen3.8-27B-NVFP4-RadixArk", quant:"MIXED_PRECISION"};
let models = [other, nine, {id:qwen9+"-FP8", display_name:"Qwen3.5-9B-FP8", quant:"FP8"}, large];
const request = url => url === "/v1/models"
    ? Promise.resolve({models})
    : new Promise(resolve => checks.push({url, resolve}));
const post = (url, body, headers) => new Promise((resolve, reject) => posts.push({body, headers, resolve, reject}));
const window = {confirm(text) { prompts.push(text); return false; }};
const refresh = () => {}, notice = () => {}, setTimeout = fn => fn();
const tick = () => new Promise(resolve => setImmediate(resolve));
const submit = () => $("create-form").submit({currentTarget:$("create-form"), preventDefault() {}});
""" + form + """
async function exercise() {
  const opening = $("new-run").click();
  await tick();
  // 修改：保留两项预置和手填入口，预置仍传完整的服务端 ID。
  assert.deepEqual(model.options.map(o => [o.text, o.value]), [
    ["Qwen3.5-9B · BF16", qwen9], ["Qwen3.8-27B-NVFP4-RadixArk · MIXED_PRECISION", radix],
    ["手动填写服务器模型目录", pathOption],
  ]);
  assert.equal(path.disabled, true);
  assert.equal(checks[0].url, api + "/preflight?model=" + encodeURIComponent(qwen9) + "&gpu_num=1");
  assert.equal(gpus.disabled, false);
  model.value = radix;
  model.change({type:"change"});
  checks[1].resolve({ready:false, reason:"显存不足"});
  await tick();
  checks[0].resolve({ready:true});
  await opening;
  assert.equal($("model-check").textContent, "显存不足");
  assert.equal(gpus.disabled, false);
  const retry = submit();
  checks[2].resolve({ready:false, reason:"显存不足"});
  await retry;
  assert.equal(posts.length, 0);
  for (const count of [0, 2, 4]) {
    gpus.valueAsNumber = count;
    gpus.input({type:"input"});
  }
  await tick();
  assert.equal(checks.length, 4);
  // 修改：切换卡数后预检 RadixArk。
  assert.equal(checks[3].url, api + "/preflight?model=" + encodeURIComponent(radix) + "&gpu_num=4");
  // 修改：旧服务返回的补丁提示不得干扰 AI 自主开发。
  checks[3].resolve({ready:true, development_enabled:true, patch_warning:"已有补丁适用于 2 张卡。"});
  await tick();
  assert.equal($("model-check").hidden, true);
  const first = submit();
  await submit();
  assert.equal(prompts.length, 0);
  assert.equal(posts.length, 1);
  assert.equal(consent.disabled, true);
  // 修改：只有勾选补采的新版表单才提交按需策略。
  assert.deepEqual(posts[0].body, {model:radix, gpu_num:4, auto_capture:true, capture_policy:"on_demand"});
  posts[0].reject(new Error("提交失败"));
  await first;
  assert.equal(gpus.disabled, false);
  assert.equal(consent.disabled, false);
  const again = submit();
  assert.equal(posts[0].headers["Idempotency-Key"], posts[1].headers["Idempotency-Key"]);
  posts[1].resolve({run_id:"created"});
  await again;
  assert.equal(dialog.open, false);
  // 修改：取消补采授权后无需重新检查模型，但必须使用新的提交编号。
  const reopen = $("new-run").click();
  await tick();
  checks[4].resolve({ready:true});
  await reopen;
  assert.equal($("model-check").hidden, true);
  const priorKey = state.createKey;
  consent.checked = false;
  consent.change({type:"change"});
  assert.notEqual(priorKey, state.createKey);
  const next = submit();
  assert.equal(prompts.length, 0);
  assert.equal(checks.length, 5);
  assert.deepEqual(posts[2].body, {model:radix, gpu_num:4, auto_capture:false});
  assert.notEqual(posts[1].headers["Idempotency-Key"], posts[2].headers["Idempotency-Key"]);
  posts[2].resolve({run_id:"another"});
  await next;
  // 新增：切到目录后，已发出的预置预检不能让空目录通过。
  const openingAgain = $("new-run").click();
  await tick();
  model.value = pathOption;
  model.change({type:"change"});
  checks[5].resolve({ready:true});
  await openingAgain;
  assert.equal(path.disabled, false);
  assert.equal(button.disabled, true);
  path.value = "relative/path";
  path.input({type:"input"});
  await submit();
  assert.equal(checks.length, 6);
  assert.equal(posts.length, 3);
  // 新增：没有预置时，仍可填完整目录。旧响应不能覆盖更新后的预检。
  dialog.close();
  models = [other, {...nine, quant:"FP8"}];
  await $("new-run").click();
  assert.equal(model.disabled, false);
  assert.equal(model.options.length, 1);
  assert.equal(model.value, pathOption);
  assert.equal($("create-path-field").hidden, false);
  path.value = "/models/old";
  path.input({type:"input"});
  await tick();
  const oldKey = state.createKey;
  const directory = "/mnt/weights/team/MyModel/";
  path.value = directory;
  path.input({type:"input"});
  await tick();
  assert.notEqual(state.createKey, oldKey);
  assert.equal(checks[7].url, api + "/preflight?model=" + encodeURIComponent(directory) + "&gpu_num=4");
  checks[6].resolve({ready:true});
  await tick();
  assert.equal(button.disabled, true);
  await submit();
  assert.equal(posts.length, 3);
  checks[7].resolve({ready:true, quant:"NVFP4", shards:2});
  await tick();
  // 新增：自填时显示服务器实际读取的权重信息。
  assert.match($("model-check").textContent, /目录检查通过.*NVFP4.*2 个权重文件/);
  // 新增：预检成功后再改路径仍需重查，提交时锁住真实路径。
  path.value = "/mnt/weights/new/MyModel/";
  path.input({type:"input"});
  await submit();
  assert.equal(posts.length, 3);
  checks[8].resolve({ready:true});
  await tick();
  const custom = submit();
  assert.equal(path.disabled, true);
  assert.deepEqual(posts[3].body, {model:path.value, gpu_num:4, auto_capture:false});
  posts[3].resolve({run_id:"custom"});
  await custom;
  assert.equal(path.disabled, false);
  // 新增：开发未启用时点击提交只能重查，不得发出创建请求。
  const blocked = $("new-run").click();
  await tick();
  checks[9].resolve({ready:true, development_enabled:false});
  await blocked;
  assert.match($("model-check").textContent, /AI 自主开发.*暂不能提交/);
  const recheck = submit();
  checks[10].resolve({ready:true, development_enabled:false});
  await recheck;
  assert.equal(posts.length, 4);
  assert.equal(prompts.length, 0);
}
exercise().then(() => console.log("ok"), error => { console.error(error); process.exitCode = 1; });
"""
    result = subprocess.run(["node", "-"], input=source, encoding="utf8", check=True, stdout=subprocess.PIPE)
    assert result.stdout.strip() == "ok"
