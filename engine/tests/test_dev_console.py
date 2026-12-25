"""新增：在 Node 中渲染模拟任务，不访问 API、不提交实验。"""
from pathlib import Path
import shutil
import subprocess

import pytest


def test_development_progress_and_runtime_delivery():
    if not shutil.which("node"):
        pytest.skip("需要 Node")
    script = Path("api/console/console.js").read_text(encoding="utf8")
    source = script[:script.index("async function loadReport(")] + r"""
const assert = require("node:assert/strict");
const fields = {};
function node() {
  return {
    children: [], dataset: {}, classList: {add() {}},
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    get childElementCount() { return this.children.length; },
    querySelectorAll() { return []; },
    setAttribute() {}, removeAttribute(k) { delete this[k]; }, addEventListener() {},
    set innerHTML(value) { throw Error("不能解析模型返回的 HTML"); },
  };
}
const document = {getElementById: id => fields[id] ??= node(), createElement: node};
const text = n => [n.textContent, ...n.children.map(text)].join(" ");
const stage = () => text($("stage-detail"));
const run = {run_id: "demo", managed: true, next_stage: "S3", status: "needs_human",
  candidate_policy: "research_only", required_action: "review_s3_candidates", completed_stages: ["S0", "S1", "S2"],
  s3: {screening_ready: true, kernel_count: 17, knowledge_hits: 4, blocked: true, reason: "AI 开发暂不可用"}};
renderRun(run);
// 修改：即使开发尚未启动，也要区分本轮研究和旧任务。
assert.match(stage(), /AI 自主研究.*AI 开发暂不可用/);
assert.equal(stageTitle({}, "S3"), "候选筛选");
assert.doesNotMatch(stage(), /适配补丁|旧补丁/);
assert.equal(nextStart(run), null);

// 修改：旧报告不显示私库命中数和事实，只显示公开参考的前三项。
const screening = {kernel_count: 17, knowledge_hits: 4, categories: []};
const report = {run_id: run.run_id, evidence: {s3_screening: screening}};
const evidenceText = () => text($("evidence-items"));
renderReport(report, run);
assert.doesNotMatch(stage() + evidenceText(), /命中知识库|内部知识库/);
assert.doesNotMatch(stage() + evidenceText(), /外部参考|适用事实/);
screening.supplemental = {
  network: [{title: "<参考甲>", url: "https://example.com"}, {id: "文献乙"}, {title: "参考丙"}, {title: "参考丁"}],
  facts: [{title: "事实甲"}, {title: "事实乙"}, {title: "事实丙"}, {title: "事实丁"}, {title: "事实戊"}],
};
renderReport(report, run);
assert.match(stage(), /外部参考 4 条.*<参考甲>、文献乙、参考丙/);
assert.doesNotMatch(stage() + evidenceText(), /内部知识库|适用事实|参考丁|事实甲|事实丁|事实戊|https:/);
assert.match(evidenceText(), /S3 外部参考.*4 条/);
screening.supplemental = {network: []};
renderReport(report, run);
assert.match(stage(), /外部参考 0 条/);
assert.doesNotMatch(stage(), /参考甲|事实甲/);
renderReport(null, run);
assert.doesNotMatch(stage() + evidenceText(), /外部参考|适用事实/);
run.control = "resume";
assert.equal(nextStart(run).url, "/resume");
assert.match(nextStart(run).label, /接续开发/);
assert.doesNotMatch(nextStart(run).detail, /现成补丁/);

const dev = run.s3.development = {status: "running", step: "coding", attempt: 2, max_attempts: 3,
  updated_at: "09:25", candidate: "DEV_HASH", files: ["patch.py", "micro.py"]};
run.control = "pause";
renderRun(run);
assert.match(stage(), /筛查 17 个热点/);
assert.match(stage(), /编写补丁和测试 · 第 2\/3 轮/);
assert.match(stage(), /DEV_HASH.*patch.py、micro.py.*09:25/);
assert.doesNotMatch(stage(), /没有旧补丁/);
assert.equal($("delete-run").disabled, true);
assert.equal(nextStart(run).url, "/pause");
// 新增：补采进度、失败原因与现有的开发轮次一起显示。
for (const [step, label] of [["capture_check","核对补采条件"],["capture","在本轮 GPU 上补采数据"],["capture_analysis","分析补采结果"]]) {
  dev.step = step;
  renderRun(run);
  assert.ok(stage().includes(label));
  assert.match(stage(), /AI 自主研究/);
}
dev.step = "capture";
dev.status = "failed";
dev.reason = "补采失败，GPU 已被占用";
renderRun(run);
assert.match(stage(), /补采失败，GPU 已被占用/);
dev.status = "running";
dev.reason = "";
dev.step = "repair";
assert.match(stageSteps(run, "S3", {})[1][0], /修复候选代码/);
run.control = "stopping";
assert.equal(labelFor(run), "正在暂停");
run.control = "resume";
run.status = "paused";
renderRun(run);
assert.doesNotMatch(stage(), /开发中/);
assert.equal(nextStart(run).url, "/resume");

run.status = "needs_human";
dev.status = "held";
dev.reason = "<检查> 算子证据不足";
renderRun(run);
assert.match(stage(), /待处理.*<检查> 算子证据不足/);
dev.status = "failed";
assert.match(labelFor(run), /开发失败/);
dev.status = "ready";
dev.step = "ready";
dev.reason = "";
run.control = null;
renderRun(run);
assert.match(stage(), /候选已就绪/);
assert.doesNotMatch(stage(), /算子证据不足/);
assert.equal(stageSteps(run, "S3", {})[2][1], false);
run.next_stage = "S4";
run.status = "running";
run.required_action = null;
run.completed_stages.push("S3");
renderRun(run);
assert.equal(labelFor(run), "运行中");
assert.doesNotMatch(stage(), /patch.py/);

run.next_stage = null;
run.completed_stages.push("S4", "S5", "S6", "S7");
run.delivery = {status: "patch_ready", kind: "runtime_patch", knowledge_draft: true};
renderRun(run);
renderReport(null, run);
assert.match(stage(), /补丁交付/);
assert.doesNotMatch(text($("stages")), /引擎交付/);
assert.match(text($("evidence-items")), /知识库草稿.*待审核.*独立源码复测/);
assert.equal($("s7-patch-link").textContent, "下载运行时补丁");
assert.equal($("s7-patch-link").href, "/v1/paa/runs/demo/s7/patch");
run.delivery = {status: "not_eligible"};
renderReport(null, run);
assert.equal($("s7-patch-link").hidden, true);
assert.equal($("s7-patch-link").href, undefined);
run.delivery = {status: "patch_ready"};
renderReport(null, run);
assert.equal($("s7-patch-link").textContent, "下载 SGLang 补丁");
"""
    subprocess.run(["node", "-"], input=source, encoding="utf8", check=True, timeout=15)


def test_preflight_requires_development_when_flag_is_available():
    if not shutil.which("node"):
        pytest.skip("需要 Node")
    script = Path("api/console/console.js").read_text(encoding="utf8")
    form = script[script.index("let checkSequence = 0;"):script.index("function changeSelection(")]
    source = """
const assert = require("node:assert/strict"), fields = {}, api = "/v1/paa/runs";
const $ = id => fields[id] ??= {querySelector: () => ({})};
$("create-gpus").valueAsNumber = 2;
let reply = {ready: true, patch_warning: "未匹配到现有补丁。"};
const request = async () => reply;
""" + form + """
(async () => {
  // 修改：旧服务缺少开关时仍能预检，不再显示旧补丁的匹配提示。
  await checkModel();
  assert.ok(checkedModel);
  assert.equal($("model-check").hidden, true);
  reply.development_enabled = false;
  await checkModel();
  assert.equal(checkedModel, null);
  assert.match($("model-check").textContent, /暂不能提交/);
  assert.equal(createButton.textContent, "重新检查");
  reply.development_enabled = true;
  await checkModel();
  assert.ok(checkedModel);
  assert.equal($("model-check").hidden, true);
})().catch(e => { console.error(e); process.exitCode = 1; });
"""
    subprocess.run(["node", "-"], input=source, encoding="utf8", check=True, timeout=15)
