import { formatDate, raw, translate } from "./i18n.js";
import { read, savePatch, showReport } from "./transport.js";
import { preflightPath } from "./model.js";
import { directoryDetails, modelPicker, supportsRunModel } from "./resources.js";
import { mountExperimentEntry } from "./experiment-entry.js";
import { mountExperimentCanvas } from "./experiment-canvas.js";
import { historyPages } from "./history-pages.js";
import { automating, automationLabel, captureSummary, mountAutomation, mountCaptureHistory, mountOptimization, submissionLabel } from "./automation-view.js";

const api = "/v1/paa/runs";
export function mountConsole(root, context) {
const { request: send, signal, notice, isVisible, settings, reloadExperiments } = context;
const $ = (id) => root.querySelector("#" + id);
const canvas = context.canvas ? mountExperimentCanvas(root, context, $, { inspectStage, startStage, deliver }) : null;
const renderEntry = mountExperimentEntry(root, context, () => openCreate(), value => {
  if (!archive) canvas?.entry(value);
});
// S7 展示补丁交付状态，保留接口的已有状态值。
const stageNames = ["冻结与冒烟", "基线测量", "性能分析", "候选筛选", "补丁开发", "性能对比", "质量验收", "引擎交付"];
const statusNames = {
  pausing: "正在暂停，等待本次测量结束", paused: "已暂停", pending: "待执行", queued: "已排队", running: "运行中", needs_human: "待确认",
  stopped: "已停止", failed: "执行失败", interrupted: "已中断", candidate_closed: "候选已结束",
};
const actionNames = {
  confirm_s0_protocol: "待确认 S0 方案", review_s0_smoke: "待核对冒烟结果", accept_baseline: "待基线验收",
  finalize_baseline_review: "待登记验收", reconfigure_baseline: "待重新配置", choose_candidate: "待选候选",
  review_s2_evidence: "待核对 S2 产物",
  review_s3_candidates: "待复核 S3 候选", register_s3: "待确认并登记 S3",
  register_s5: "待登记 S5", verify_s5_mechanism: "测量完成 · 待机制核对",
  review_s5_interruption: "待核对 S5 中断状态", review_api_s5: "待人工核对 S5 机制",
};
const decisionNames = {continue: "接受基线", stop: "停止本轮", reconfigure: "重新配置"};
const errors = {
  baseline_changed: "报告已经变化，请刷新并重新核对再提交。",
  measurements_incomplete: "性能和质量测量都完成后才可验收。",
  measurement_active: "S1 测量仍在进行。",
  existing_s1_evidence: "已有 S1 测量记录，请先核对服务器上的任务。",
  baseline_gate_failed: "这份基线未通过测量门槛。",
  review_already_recorded: "这条任务已有一份验收决定。",
  s0_incomplete: "请先完成 S0。",
  s1_not_accepted: "请先验收并登记 S1 基线。",
  existing_s2_evidence: "已有 S2 产物或待处理的启动确认，请先核对。",
  frozen_s2_inputs_changed: "S2 的冻结配置或工作负载已变化。",
  invalid_s2_capture_window: "S2 采集窗口超出冻结负载范围。",
  s4_not_completed: "请先通过并登记 S4。",
  existing_s5_evidence: "已有 S5 工作进程或证据，请先核对。",
  s5_mechanism_incomplete: "S5 机制追踪材料未齐。",
  s5_mechanism_changed: "机制追踪与生成摘要时的数据不一致。",
  s5_review_already_recorded: "已有一份机制核对决定，请先检查。",
  s5_review_rejected: "PAA 拒绝登记 S5，请检查验收证据。",
  s5_run_busy: "S5 正在执行，请等当前操作结束。",
  s5_not_passed: "S5 性能验收通过后才可启动 S6。",
  existing_s6_evidence: "已有 S6 工作进程或证据，请先核对。",
  s7_no_candidate: "当前没有可生成报告的候选。",
  s7_awaiting_validation: "请先完成性能和质量判定。",
  s7_existing_report: "已有不同的 S7 报告，请先核对。",
  s7_report_rejected: "PAA 拒绝登记 S7，请检查报告证据。",
  s7_run_busy: "当前任务正在执行，请稍后生成报告。",
  s2_not_completed: "请先完成 S2 性能采集和登记。",
  frozen_s3_inputs_changed: "S2 产物或冻结配置与登记时不一致。",
  s2_coverage_failed: "S2 覆盖率未通过，不能开始筛选。",
  existing_s3_screening: "已有 S3 筛选文件，请核对。",
  s3_run_busy: "任务正在处理其他阶段，请稍后再试。",
  s3_review_incomplete: "请先补齐候选结论和筛选依据。",
  s3_review_rejected: "S3 筛选证据未通过 PAA 校验，请重新核对。",
  s3_not_completed: "请先完成 S3 筛选和登记。",
  s4_candidate_not_eligible: "当前冻结配置或 S3 结论未支持该候选。",
  existing_s4_evidence: "已有 S4 任务或产物，请先核对。",
};
const state = {runs: [], id: null, run: null, report: null, selectionVersion: 0, createKey: null};
let archive = "", listGeneration = 0;
const pages = historyPages(snapshot, "runs", "run_id");
const versions = $("run-release"), more = $("run-more"), historyButton = $("run-history"), historyNote = $("run-history-note");
$("run-versions").hidden = !settings().managed;

function readOnlyReason() {
  if (archive) return "历史版本只读 · " + (versions.selectedOptions[0]?.dataset.reason || "未验证与当前执行环境兼容，不能续跑或审批。");
  if (settings().managed && !settings().configured) return "当前 L3 工作区尚未验证，仅可查看。请在服务器环境重新检测并初始化。";
  return "";
}

function showEntry() {
  renderEntry(archive);
}
let progressTimer, watcher = 0, fresh = false, syncing = false, lastSync = "", pendingList;
let runtimeFailed = false;
let stages = [], deleting = false, progressError = "", reportError = "";
const renderCaptures = mountCaptureHistory($("stage-captures"));
const automation = mountAutomation($, {...context, request}, post, id => {
  if (isVisible() && !signal.aborted && state.id === id) {
    fresh = false;
    renderRun(state.run);
    void sync();
  }
});

// AGH owns the current phase; the engine can retain an earlier capture step.
function developmentInfo(run) {
  const dev = run.s3?.development;
  if (!dev) return null;
  if (run.automation?.mode === "autonomous" && run.candidate_policy === "research_only") return null;
  const steps = {analysis: "分析热点与源码", lookup: "查阅公开知识库", port: "移植候选代码", idea: "参考已有思路开发",
    capture_check: "核对补采条件", capture: "在本轮 GPU 上补采数据", capture_analysis: "分析补采结果",
    coding: "编写补丁和测试", check: "检查候选文件",
    repair: "修复候选代码", review: "复核候选方案", ready: "候选已就绪", hold: "等待处理"};
  const statuses = {running: "开发中", held: "待处理", failed: "开发失败", ready: "候选已就绪", paused: "已暂停"};
  const active = run.next_stage === "S3" && !["resume", "stopping"].includes(run.control)
    && (run.status === "running" || (run.status === "needs_human" && run.control === "pause"));
  const status = run.status === "paused" && run.next_stage === "S3" ? "paused"
    : dev.status === "running" && !active ? "inactive" : dev.status;
  const step = steps[dev.step] || "候选开发";
  const version = Number.isInteger(dev.attempt) && dev.attempt > 0 && dev.step !== "hold" ? ` · 第 ${dev.attempt} 版` : "";
  return {step: step + version, label: statuses[status], status, dev};
}

function s3Submissions(run) {
  if (run.automation?.mode === "autonomous") return submissionLabel(run.automation.attempt, run.automation.attempts);
  // OpenCode 编写时报告正在写的版号；检查和停止时才报告已提交数。
  const dev = run.s3?.development;
  if (!Number.isInteger(dev?.attempt) || dev.attempt < 0) return "";
  if (dev.step === "coding" || dev.step === "repair") return dev.attempt ? submissionLabel(dev.attempt - 1, dev.max_attempts) : "";
  return ["check", "review", "ready", "hold"].includes(dev.step) ? submissionLabel(dev.attempt, dev.max_attempts) : "";
}

// 开发候选交付运行时补丁，单独标明与独立引擎复测的区别。
function runtimePatch(run) {
  return run?.delivery?.kind === "runtime_patch" || /^DEV_/.test(run?.delivery?.candidate || run?.candidate || "");
}

function stageTitle(run, code) {
  if (code === "S7" && runtimePatch(run)) return "补丁交付";
  if (code === "S3" && run.candidate_policy === "research_only") return "AI 自主研究";
  if (code === "S4" && (run.candidate_policy === "research_only" || run.s3?.development)) return "补丁验证";
  return stageNames[Number(code.slice(1))];
}

function labelFor(run) {
  // 首先显示任务控制状态，保留下面的阶段进度。
  if (run.control === "stopping") return "正在暂停";
  if (run.automation?.mode === "autonomous" && run.next_stage === "S3") {
    return "AGH · " + automationLabel(run.automation);
  }
  if (run.next_stage === "S3") {
    const dev = developmentInfo(run);
    if (dev?.status === "running") return "S3 · " + dev.step;
    if (dev?.label) return "S3 · " + dev.label;
    if (run.s3?.blocked && run.control === "resume" && !dev && run.status !== "paused") return "S3 可接续开发";
  }
  if (run.s3?.blocked && !run.s3.development && run.status === "needs_human") {
    return run.candidate_policy === "research_only" ? "S3 等待 AI 开发" : "S3 暂无适配补丁";
  }
  if (run.control === "resume") return run.status === "paused" ? "已暂停" : "自动推进已停止";
  // 报告登记后没有后台构建任务，明确告知用户能否下载。
  if (run.delivery?.status === "patch_ready") return runtimePatch(run) ? "运行时补丁可下载" : "报告完成 · 补丁可下载";
  if (run.delivery?.status === "awaiting_build") return "报告完成 · 暂无匹配补丁";
  if (run.delivery?.status === "not_eligible") return "失败报告已登记";
  if (run.next_stage === "S6" && run.status === "running" && run.s6?.planned_sessions) {
    if (run.s6.worker_step === "probes") return "长上下文探针运行中";
    // 顶部显示真实答题轮次，汇总期间不显示下一轮。
    if (run.s6.worker_step === "register") return "正在登记质量结果";
    if (run.s6.completed_sessions >= run.s6.planned_sessions) return "正在汇总答题结果";
    return qualityRoundLabel(run, run.s6) || "准备质量验收";
  }
  // S5 分别显示当前测试次数和已完成次数，机制追踪另有状态。
  if (run.next_stage === "S5" && run.status === "running" && run.s5) {
    if (run.s5.worker_step === "mechanism") return "机制核对中";
    const {completed_sessions: completed, planned_sessions: total, current_session: current} = run.s5;
    if (total) {
      // 全部测完时显示汇总，不出现“第 9/8 次”。
      if (completed >= total) return `已完成 ${completed}/${total} 次 · 正在汇总结果`;
      // 确认有当前测试时才显示进行中的次数，O/Q 分别对应原版/补丁版。
      if (current && /^[OQ]\d+$/.test(current)) {
        const version = current.startsWith("O") ? "原版" : "补丁版";
        return `第 ${completed + 1}/${total} 次测试中（${version}）· 已完成 ${completed} 次`;
      }
      return `性能测试准备中 · 已完成 ${completed}/${total} 次`;
    }
  }
  return actionNames[run.required_action] || statusNames[run.status] || run.status;
}

function endpoint(runId, suffix = "") {
  return api + "/" + encodeURIComponent(runId) + suffix;
}

async function request(path, options, query) {
  signal.throwIfAborted();
  if (archive && (path.startsWith(api) || path.startsWith("/agent/"))) {
    if (options) throw Error("历史版本只读。");
    path = `/history/${archive}${path}`;
  }
  try {
    const result = await send(path, options, query);
    signal.throwIfAborted();
    return result;
  } catch (error) {
    if (Object.hasOwn(errors, error.message)) error.message = errors[error.message];
    throw error;
  }
}

function snapshot(path) {
  return request(path, undefined, readSnapshot);
}

// Bound each AGH query, not the time spent waiting for a runtime installation.
async function readSnapshot(services, path, revision) {
  let timer;
  try {
    return await Promise.race([read(services, path, revision), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("读取超时")), 30000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

function post(path, body, key) {
  return request(path, {method: "POST", body, ...(key ? {key} : {})});
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function rawElement(tag, text) {
  const node = element(tag, text);
  node.translate = false;
  return node;
}

function runPolicy(run) {
  const method = run.candidate_policy === "research_only" ? "自主研究"
    : run.automation?.mode === "reuse" ? "复用已有候选（历史实验）" : "";
  return [run.task_managed && "API 任务", method, captureSummary(run)].filter(Boolean).join(" · ");
}

function renderRuns() {
  $("runs").replaceChildren(...state.runs.map((run) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "run-button";
    button.dataset.runId = run.run_id;
    button.setAttribute("aria-current", String(state.id === run.run_id));
    button.append(rawElement("strong", run.model), element("span", labelFor(run)), rawElement("small", run.run_id));
    const policy = runPolicy(run);
    if (policy) button.append(element("small", policy));
    return button;
  }));
  $("runs-empty").hidden = state.runs.length > 0;
  $("runs-empty").textContent = archive ? "此版本没有可查看的实验。" : "还没有实验任务。";
  if (canvas) return;
  const destination = state.runs.length ? root.querySelector(".sidebar-heading") : $("placeholder");
  if ($("new-run").parentElement !== destination) destination.append($("new-run"));
}

function pausedRound(info, total) {
  const minutes = info.round_elapsed_minutes;
  if (!Number.isInteger(minutes) || !info.current_round || !total) return "";
  const elapsed = minutes ? ` ${minutes} 分钟` : "不到 1 分钟";
  return `第 ${info.current_round}/${total} 轮已暂停 · 累计运行${elapsed}`;
}

// 子步骤只读取当前任务的进度和报告。完成登记与验收通过分开显示。
function baselineRoundLabel(run, info) {
  // 已暂停、已结束或尚未启动时，不把下一轮报成测试中。
  const finished = info.rounds_completed;
  if (run.next_stage === "S1" && run.status === "paused") {
    const round = pausedRound(info, 4);
    if (round) return `原版性能测试 · ${round}`;
  }
  if (run.next_stage === "S1" && run.status === "running" && finished < 4 && !info.performance_ready) {
    if (info.current_round === finished + 1 && Number.isInteger(info.round_elapsed_minutes)) {
      const time = info.round_elapsed_minutes ? `已运行 ${info.round_elapsed_minutes} 分钟` : "已运行不到 1 分钟";
      return `原版性能测试 · 第 ${info.current_round}/4 轮测试中 · ${time}`;
    }
    return `原版性能测试 · 准备第 ${finished + 1}/4 轮`;
  }
  return finished == null ? "原版性能测试" : `原版性能测试 · 已完成 ${finished}/4 轮`;
}

function comparisonRoundLabel(run, info) {
  const {planned_sessions: total, completed_sessions: count, current_session: current} = info;
  if (run.next_stage === "S5" && run.status === "paused") return pausedRound(info, total);
  if (run.next_stage !== "S5" || run.status !== "running" || info.worker_step !== "ab" || !(count < total)) return "";
  if (!/^[OQ]\d+$/.test(current)) return `准备第 ${count + 1}/${total} 轮`;
  const version = current.startsWith("O") ? "原版" : "补丁版";
  const minutes = info.round_elapsed_minutes;
  const time = Number.isInteger(minutes) ? (minutes ? ` · 已运行 ${minutes} 分钟` : " · 已运行不到 1 分钟") : "";
  return `第 ${count + 1}/${total} 轮测试中（${version}）${time}`;
}

// qO 为原版，qQ 为补丁版。只有收到启动记录才显示运行时长。
function qualityRoundLabel(run, info) {
  const {planned_sessions: total, completed_sessions: count, current_session: session,
    current_round: number, round_elapsed_minutes: minutes} = info;
  if (run.next_stage === "S6" && run.status === "paused") return pausedRound(info, total);
  if (run.next_stage !== "S6" || run.status !== "running" || info.worker_step !== "quality" || !(count < total)) return "";
  if (!/^q[OQ]\d+$/.test(session) || number !== count + 1 || !Number.isInteger(minutes)) return `准备第 ${count + 1}/${total} 轮答题`;
  const version = session.startsWith("qO") ? "原版" : "补丁版";
  const time = minutes ? `已运行 ${minutes} 分钟` : "已运行不到 1 分钟";
  return `第 ${number}/${total} 轮答题中（${version}）· ${time}`;
}

function screeningReferences(summary) {
  const items = summary.supplemental?.network;
  return Array.isArray(items) ? items : null;
}

function stageSteps(run, code, evidence) {
  const info = run[code.toLowerCase()] || {};
  const files = info.evidence || {};
  const registered = run.completed_stages.includes(code);
  const count = info.completed_sessions || 0;
  const total = info.planned_sessions;
  const rounds = total ? ` · ${count}/${total} 轮` : "";
  const smoke = evidence.s0_smoke;
  const screen = evidence.s3_screening;
  const perf = evidence.s5_performance;
  const step = info.worker_step;
  const review = ["review_api_s5", "register_s5"].includes(info.required_action);
  switch (code) {
    case "S0": return [
      ["选择测试集", files.benchmark_selected],
      ["固定模型和测试配置", files.inputs_frozen],
      [Number.isInteger(smoke?.requests) ? `冒烟测试 · ${smoke.requests} 条请求` : "发送请求，检查模型能否正常回复", files.smoke_recorded],
      // 排队时先显示真正的等待原因。
      ...(step === "wait_for_9b_s7" ? [[run.status === "interrupted" ? "排队进程已停止" : "等待 9B 完成 S7 验收", false]] : []),
      ["复核冒烟结果", registered],
    ];
    case "S1": return [
      [baselineRoundLabel(run, info), info.performance_ready || info.rounds_completed === 4],
      ["测原版答题正确率", info.quality_ready],
      ["核对性能波动和正确率", info.review_decision === "continue"],
      ["登记基线结果", registered],
    ];
    case "S2": return [
      ["记录 GPU 各项操作的耗时", files.trace_recorded],
      ["记录每批请求的执行情况", files.batch_log_recorded],
      ["找出最耗时的操作", files.profile_ready],
      ["登记分析结果", registered],
    ];
    case "S3": {
      // 草稿完成只代表可以送审，复核和登记仍以阶段证据为准。
      const dev = developmentInfo(run);
      const summary = screen || info;
      return [
        [Number.isInteger(summary.kernel_count) ? `筛查 ${summary.kernel_count} 个热点` : "筛查耗时热点",
          info.screening_ready, null, screeningReferences(summary)],
        ...(dev ? [[`AI · ${dev.step}`, dev.status === "ready", dev]] : []),
        [info.blocked && !dev && !run.automation && info.reason ? info.reason : "复核可用的优化方案", info.required_action === "register_s3"],
        ["登记候选方案", registered],
      ];
    }
    case "S4": return [
      ["准备补丁和测试环境", ["micro","smoke","register"].includes(step)],
      ["单独测优化前后的算子速度", ["smoke","register"].includes(step)],
      ["加载补丁，检查推理和实际命中情况", step === "register"],
      ["登记补丁和测试结果", registered],
    ];
    case "S5": return [
      ["固定对比方案", total > 0],
      [comparisonRoundLabel(run, info) || "交替测试原版和补丁版" + rounds, total > 0 && count >= total],
      [perf?.verdict || "汇总指标，判断性能是否达标", !!perf || step === "mechanism"],
      ["核对加速是否来自补丁", !!evidence.s5_mechanism || review],
      ["登记性能结论", registered],
    ];
    case "S6": return [
      ["固定验收题目", total > 0 || step === "quality"],
      [qualityRoundLabel(run, info) || "对比两版答题正确率" + rounds, total > 0 && count >= total],
      ["检查长文本推理", step === "register"],
      [evidence.s6_quality?.verdict || "登记质量结论", registered],
    ];
    case "S7": return [
      ["生成验收报告", registered],
      [run.delivery?.status === "patch_ready" ? (runtimePatch(run) ? "运行时补丁可下载" : "SGLang 补丁可下载") : registered ? "暂无通过校验的匹配补丁" : "核对补丁和适用的源码版本", run.delivery?.status === "patch_ready"],
    ];
  }
}

let inspectedStage = null;
let stageContext = "";

function inspectStage(code) {
  inspectedStage = code;
  renderStageDetail(state.run);
}

// 所有候选名称、文件和原因均经 textContent 显示，不执行模型输出。
function appendDevelopment(row, info) {
  const {candidate, files, reason, updated_at} = info.dev;
  const detail = element("div", "");
  detail.className = "dev-detail";
  if (candidate) {
    const line = element("p", "候选 ");
    line.append(raw(candidate));
    detail.append(line);
  }
  if (Array.isArray(files) && files.length) {
    const line = element("p", "已生成 ");
    line.append(raw(files.join("、")));
    detail.append(line);
  }
  if (reason) {
    const note = element("p", reason);
    note.className = ["held", "failed"].includes(info.status) ? "diagnostic dev-reason" : "diagnostic";
    detail.append(note);
  }
  if (updated_at) {
    const date = new Date(updated_at);
    const stamp = document.createElement("small");
    stamp.textContent = "最近更新 " + (Number.isNaN(date.getTime()) ? updated_at : formatDate(stamp, date, "datetime"));
    detail.append(stamp);
  }
  if (detail.childElementCount) row.append(detail);
}

function renderStageDetail(run) {
  const current = run.next_stage; // 已结束的 S7 不再显示为正在执行。
  const code = inspectedStage || current || run.completed_stages.at(-1) || "S0";
  const evidence = state.report?.evidence || {};
  const { complete: registered, skipped, name } = stages.find(stage => stage.code === code);
  const failedPerf = evidence.s5_performance?.verdict === "性能未通过" || run.s5?.worker_step === "performance_gate";
  const paused = ["paused","interrupted","pausing"].includes(run.status) || run.control === "resume";
  const heading = element("div", "");
  // 切换阶段和刷新进度时，只展示当前阶段的操作。
  const start = code === current ? nextStart(run) : null;
  $("stage-action").hidden = !start;
  if (start) {
    $("stage-action-copy").textContent = start.detail;
    $("start-stage").textContent = start.label;
  }
  heading.className = registered && code !== current ? "step-heading completed" : "step-heading";
  // S5 和 S6 的步骤行显示本轮进度，标题显示累计完成数。
  const progress = run[code.toLowerCase()] || {};
  const showCount = (code === "S5" && comparisonRoundLabel(run, progress))
    || (code === "S6" && qualityRoundLabel(run, progress));
  const summary = showCount
    ? `已完成 ${progress.completed_sessions}/${progress.planned_sessions} 轮`
    : code === current ? labelFor(run) : registered ? "已完成" : skipped ? "已跳过" : "未开始";
  heading.append(element("strong", code + " " + name), element("span", summary));
  const list = element("ol", "");
  list.className = "step-list";
  let next = true;
  stageSteps(run, code, evidence).forEach(([text, recorded, dev, references], i) => {
    const skip = skipped || (code === "S7" && i === 1 && ["not_eligible", "awaiting_build"].includes(run.delivery?.status))
      || (code === "S5" && i === 3 && failedPerf);
    const done = !skip && (recorded || (registered && code !== "S7"));
    const active = next && !done && !skip && code === current;
    if (active) next = false;
    const row = element("li", "");
    row.className = skip ? "skip" : done ? "saved" : active ? "next" : "";
    const icon = element("span", skip ? "–" : done ? "✓" : String(i + 1));
    icon.setAttribute("aria-hidden", "true");
    const status = skip ? "已跳过" : done ? "已完成" : active ? (paused ? "待继续" : run.status === "failed" ? "需检查" : "当前步骤") : "待执行";
    row.append(icon, element("span", text), element("small", active && dev?.label ? dev.label : status));
    if (dev) appendDevelopment(row, dev);
    if (references) {
      const titles = references.slice(0, 3).map(item => item?.title || item?.id).filter(Boolean);
      const detail = element("div", `外部参考 ${references.length} 条`);
      if (titles.length) detail.append(raw(" · " + titles.join("、")));
      detail.className = "dev-detail";
      row.append(detail);
    }
    list.append(row);
  });
  $("stage-detail").replaceChildren(heading, list);
  const localCaptures = code === "S3" && (run.task_managed || run.automation?.mode !== "autonomous");
  renderCaptures(run.run_id, localCaptures ? run.s3?.capture_history : []);
  if (code === "S3") {
    const capture = captureSummary(run);
    const detail = code === current && run.automation?.mode === "autonomous" ? run.automation.detail : "";
    const submissions = s3Submissions(run);
    if (capture || submissions || detail) {
      const note = element("p", [[submissions, capture].filter(Boolean).join(" · "), detail].filter(Boolean).join("\n"));
      note.className = "capture-summary diagnostic";
      heading.after(note);
    }
  }
  $("stages").querySelectorAll("button").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.code === code)));
}

function renderStages(run) {
  // 自动跟随当前阶段，查看其他阶段不会触发任何任务操作。
  const context = archive + "/" + run.run_id + "/" + run.next_stage;
  if (context !== stageContext) inspectedStage = null;
  stageContext = context;
  stages = stageNames.map((_, index) => {
    const code = "S" + index;
    const name = stageTitle(run, code);
    const complete = run.completed_stages.includes(code);
    const skipped = code === "S6" && !complete && (run.next_stage === "S7" || run.completed_stages.includes("S7"));
    return { code, name, complete, current: run.next_stage === code, skipped };
  });
  $("stages").replaceChildren(...stages.map(({code, name, complete, current}) => {
    const item = element("li", "");
    item.className = "stage";
    const button = element("button", "");
    button.type = "button";
    button.dataset.code = code;
    button.setAttribute("aria-controls", "stage-detail");
    if (complete) {
      item.classList.add("done");
      button.setAttribute("aria-label", code + " " + name + "，已完成");
    } else if (current) {
      item.classList.add("current");
      if (run.status === "running" || (code === "S3" && (automating(run) || developmentInfo(run)?.status === "running"))) item.classList.add("running");
      button.setAttribute("aria-current", "step");
    }
    button.append(element("strong", code), element("span", name));
    button.addEventListener("click", () => inspectStage(code));
    item.append(button);
    return item;
  }));
}

function nextStart(run) {
  // Never offer a raw S3 action that could bypass review of the current draft.
  if (readOnlyReason() || run.task_managed || progressError || (settings().agent && !fresh)) return null;
  if (run.control === "resume" && (run.automation?.inflight || run.automation?.demand_inflight)) return null;
  if (run.control === "resume" && settings().agent?.engine === "agh" && !settings().agent.ready) {
    return {setup: true, label: "配置助手", detail: "继续自动推进前，请先测试并保存 AGH 模型。"};
  }
  if (run.automation?.mode === "reuse" && run.next_stage === "S3" && run.control === "resume") {
    if (["expired", "done"].includes(run.automation.phase)) return null;
    return {url: "/resume", label: "继续运行", detail: "按本次复用策略继续，不授权自主开发。", body: {}};
  }
  if (run.automation?.mode === "autonomous" && run.next_stage === "S3") {
    const {phase, approval} = run.automation;
    if (run.control === "resume" && ["held", "paused", "idle_timeout", "probe_timeout"].includes(phase)) {
      const detail = phase === "probe_timeout"
        ? `在剩余预算内重新检查同一版补丁，${approval === "auto" ? "按原授权自动审批" : "重新审批"}后再实测，不重复计次。`
        : phase === "idle_timeout" ? "未完成的草稿不计次。沿用原授权和剩余预算继续开发。"
        : "沿用创建时的授权和剩余预算，核对已保存的结果后继续。";
      return {url: "/resume", label: "继续运行", detail, body: {}};
    }
    if (run.control !== "pause" && run.control !== "stopping") return null;
  }
  // 只恢复排队，不跳过 9B 的验收。
  if (run.next_stage === "S0" && run.s0?.worker_step === "wait_for_9b_s7") {
    if (run.control === "pause") return {url: "/pause", label: "暂停排队", detail: "冒烟结果已保存。等 9B 完成 S7 后，27B 会自动继续。", body: {}};
    if (run.control === "resume") return {url: "/resume", label: "断点续跑", detail: "恢复排队，保留冒烟结果。9B 完成 S7 后才会继续。", body: {}};
    return null;
  }
  // 自动任务全流程使用同一组控制按钮。
  if (run.control === "stopping") return {url: "/pause", label: "确认暂停", detail: "正在释放资源，如长时间未结束可重新检查。", body: {}};
  // 仅在服务器已开放恢复入口时提供接续开发，查看进度不会派发任务。
  if (run.control === "resume" && run.next_stage === "S3" && run.s3?.blocked && !run.s3.development) {
    return {url: "/resume", label: "接续开发", detail: "保留已有测量结果，从 S3 继续研究并开发新补丁。", body: {}};
  }
  if (run.control === "pause") return {url: "/pause", label: "暂停", detail: "确认暂停后停止计时。保留已完成的结果，未完成的轮次将重跑，用时累计。", body: {}};
  if (run.control === "resume") return {url: "/resume", label: run.status === "paused" ? "继续运行" : "断点续跑", detail: "核对已保存的结果，接着自动往下跑。", body: {}};
  if (run.required_action === "confirm_s0_protocol" && run.next_stage === "S0") {
    return {
      url: "/s0", label: "确认并启动 S0",
      detail: "沿用冻结配置、参考负载和 GSM8K 1,319 题协议，回放 41 条冒烟请求。",
      body: {benchmark: "gsm8k", launch_config: "frozen_site", confirmation: "沿用冻结配置、参考负载和 GSM8K 1,319 题协议，启动 S0 冒烟。"},
    };
  }
  if (run.next_stage === "S1" && run.status === "pending") {
    return {
      url: "/s1", label: "沿用冻结配置，启动 S1",
      detail: "在同一配置下跑 4 轮性能 A/A 和 2 轮 GSM8K 质量基线。",
      body: {launch_config: "frozen_site", confirmation: "沿用本次冻结配置，启动 S1 基线测量。"},
    };
  }
  // S1 登记后，控制台才提供真实性能采集入口。
  if (run.next_stage === "S2" && run.status === "pending") {
    return {
      url: "/s2", label: "沿用冻结配置，启动 S2",
      detail: "回放 P1 冻结流量，采集 GPU 追踪和批次日志，统计算子耗时。",
      body: {launch_config: "frozen_site", confirmation: "沿用本次冻结配置，启动 S2 性能采集。"},
    };
  }
  // S3 先整理真实热点，正式结论齐备后才能提交登记。
  if (run.managed && run.next_stage === "S3") {
    if (run.status === "pending" && !run.s3?.development) {
      return {
        url: "/s3", label: "生成 S3 筛选材料",
        detail: "按 S2 实测数据整理热点和外部参考，供候选复核。",
        body: {},
      };
    }
    if (run.required_action === "register_s3") {
      return {
        url: "/s3/review", label: "确认并登记 S3",
        detail: "提交已复核的候选结论，由 PAA 检查筛选证据。",
        body: {confirmation: "通过控制台确认 S3 筛选结论。"},
      };
    }
  }
  // S3 登记后，按明确选择启动已接入的候选验证。
  if (run.managed && run.next_stage === "S4" && run.status === "pending" && run.s4?.eligible_candidate) {
    const candidate = run.s4.eligible_candidate;
    return {
      url: "/s4", label: `验证 ${candidate}`,
      detail: "使用冻结配置检查精度、开关关闭后的复现结果和服务冒烟。",
      body: {candidate, launch_config: "frozen_site", confirmation: `选择 ${candidate}，沿用冻结配置启动 S4。`},
    };
  }
  // 正式 S5 运行和人工机制确认是两个入口。
  if (run.managed && run.next_stage === "S5") {
    // 旧 S5 任务也走通用地址，仍需等当前测量保存。
    if (["resume_s5", "review_s5_interruption"].includes(run.required_action)) {
      return {url: "/resume", label: "断点续跑", detail: "核对已保存的结果后继续 S5。", body: {}};
    }
    if (run.s5?.pause_supported && ["running", "queued"].includes(run.status)) {
      return {url: "/pause", label: "暂停", detail: "当前这次测量完成并保存后暂停，释放 GPU。", body: {}};
    }
    if (run.status === "pending") {
      return {
        url: "/s5", label: "启动 S5 性能对照",
        // 界面说明和请求都沿用冻结门槛。
        detail: "沿用冻结流量和全部验收门槛。通过后采集两份机制追踪。",
        body: {launch_config: "frozen_site", p2_role: "frozen_site", confirmation: "同意沿用冻结配置及全部验收门槛启动 S5，通过后采集两份追踪。"},
      };
    }
    if (run.required_action === "review_api_s5") {
      return {
        url: "/s5/review", label: "核对并登记 S5",
        detail: "核对两份追踪及目标算子的工作路径后，填写复核结论。",
        body: {confirmation: "已核对基线与候选的 S5 机制追踪。"},
        mechanismReview: true,
      };
    }
  }
  // S6 需要确认使用冻结的封存题；S7 只生成已完成验收的报告。
  if (run.managed && run.status === "pending" && run.next_stage === "S6") {
    return {
      url: "/s6", label: "启动 S6 质量验收",
      detail: "按冻结协议运行封存题和长上下文探针。探针结果仅作观察。",
      body: {launch_config: "frozen_site", confirmation: "同意沿用冻结配置，启动 S6 封存集和长上下文探针。"},
    };
  }
  if (run.managed && run.next_stage === "S7" && run.delivery?.status === "awaiting_report") {
    return {
      url: "/s7", label: "生成 S7 验收报告",
      detail: "按已登记的验收证据生成报告，并更新补丁交付状态。",
      body: {},
    };
  }
  return null;
}

function renderDelete(run) {
  const developing = automating(run) || (run.next_stage === "S3" && developmentInfo(run)?.status === "running");
  $("delete-run").hidden = Boolean(readOnlyReason()) || !run.managed || Boolean(run.task_managed);
  $("delete-run").disabled = deleting || Boolean(progressError) || (settings().agent && !fresh) || developing || ["queued", "running", "pausing"].includes(run.status);
  return developing;
}

function renderRun(run) {
  state.run = run;
  $("placeholder").hidden = true;
  $("detail").hidden = false;
  $("model").textContent = run.model;
  $("run-id").textContent = run.run_id;
  $("run-policy").textContent = runPolicy(run);
  const {elapsed_minutes: minutes, hours, clock_paused: frozen} = run.automation || {};
  const timer = $("run-clock");
  timer.hidden = !Number.isInteger(minutes);
  if (!timer.hidden) {
    const elapsed = minutes ? `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟` : "不到 1 分钟";
    timer.textContent = `实验用时 ${elapsed} / ${hours} 小时${frozen ? " · 计时已暂停" : ""}`;
  }
  const reason = readOnlyReason();
  $("task-managed").hidden = Boolean(reason) || !run.task_managed;
  $("run-status").textContent = labelFor(run);
  const developing = renderDelete(run);
  $("run-status").dataset.status = run.automation?.phase === "approval" ? "needs_human" : developing ? "running" : run.status;
  const busy = developing || ["queued", "running", "pausing"].includes(run.status);
  const advice = reason || (busy ? "任务运行中，请暂缓升级插件。" : "");
  $("run-advice").textContent = advice;
  $("run-advice").hidden = !advice;
  automation.render(run, fresh, reason);
  renderStages(run);
  const index = state.runs.findIndex((row) => row.run_id === run.run_id);
  if (index >= 0) {
    // 缓存始终更新，只有展示标签变化才重绘列表。
    const changed = labelFor(state.runs[index]) !== labelFor(run) || runPolicy(state.runs[index]) !== runPolicy(run);
    state.runs[index] = run;
    if (changed) renderRuns();
  }
  renderReport(state.report, run);
}

function renderReview() {
  const run = state.run;
  const baseline = state.report?.evidence?.baseline_performance;
  const accepting = !readOnlyReason() && !run?.task_managed && run?.required_action === "accept_baseline";
  $("review-form").hidden = !accepting || !baseline?.aa_sha256 || !fresh || Boolean(reportError);
  let copy = "S1 测量完成后，可以提交基线验收决定。";
  if (run?.task_managed) {
    copy = "此实验由 API 任务管理。请在「API 任务」中查看并提交审批决定。";
  } else if (run?.s1?.review_decision) {
    copy = "已记录决定：" + decisionNames[run.s1.review_decision] + "。";
  } else if (accepting) {
    copy = progressError || reportError || (baseline?.aa_sha256 ? "核对性能和质量结果后提交决定。"
      : baseline ? "报告缺少基线摘要，请刷新任务后再核对。" : "测量已完成，正在读取验收所需报告。");
  }
  $("review-copy").textContent = readOnlyReason() || copy;
}

function quantity(value, scale, places, unit) {
  return Number.isFinite(value) ? (value * scale).toFixed(places) + unit : "—";
}

function renderReport(report, run) {
  state.report = report;
  if (run && state.run?.run_id === run.run_id) renderStageDetail(state.run); // 补充报告里的实测数字。
  const evidence = report?.evidence || {};
  const baseline = evidence.baseline_performance;
  $("report-meta").textContent = baseline ? (baseline.human_accepted ? "已验收" : "待验收") : "";
  const quality = evidence.baseline_quality;
  $("report-empty").hidden = Boolean(baseline || quality);
  $("report-empty").textContent = reportError || (run?.s1?.performance_ready
    ? "正在读取基线报告。" : "基线测量完成后会显示报告。");
  $("measurement-content").hidden = !baseline && !quality;
  if (baseline || quality) {
    const phases = baseline?.phases || {};
    const phaseData = Object.values(phases);
    const rounds = Object.values(quality?.rounds || {});
    $("noise").textContent = quantity(baseline?.noise_log_sd, 100, 3, "%");
    $("errors").textContent = phaseData.length && phaseData.every(phase => Number.isInteger(phase?.errors))
      ? String(phaseData.reduce((total, phase) => total + phase.errors, 0)) : "—";
    $("quality").textContent = rounds.length
      ? rounds.map((row) => row?.correct ?? "—").join("、") + " / " + (quality.questions ?? "—") : "—";
    const specs = [
      ["端到端平均耗时", "mean_e2e_s", 1, 2, " 秒"],
      ["首 token P50", "mean_ttft_p50_s", 1000, 0, " ms"],
      ["首 token P95", "mean_ttft_p95_s", 1, 2, " 秒"],
      ["每输出 token 耗时", "mean_tpot_tokw_s", 1000, 2, " ms"],
    ];
    $("metrics").replaceChildren(...specs.map(([label, field, scale, places, unit]) => {
      const row = document.createElement("tr");
      const heading = element("th", label);
      heading.scope = "row";
      row.append(heading, ...["P1", "P2"].map((phase) => element("td", quantity(phases[phase]?.[field], scale, places, unit))));
      return row;
    }));
  }
  const other = [];
  if (Number.isInteger(evidence.s0_smoke?.requests)) other.push(["S0 冒烟请求", String(evidence.s0_smoke.requests) + " 条"]);
  if (evidence.profiling) other.push(["S2 GPU 时间归因覆盖率", quantity(evidence.profiling.coverage_pct, 1, 2, "%")]);
  if (evidence.s3_screening) {
    const screening = evidence.s3_screening;
    const references = screeningReferences(screening);
    if (Number.isInteger(screening.kernel_count)) other.push(["S3 筛查范围", `${screening.kernel_count} 个热点`]);
    if (references) other.push(["S3 外部参考", `${references.length} 条`]);
    for (const row of Array.isArray(screening.categories) ? screening.categories : []) {
      if (row?.name) {
        const term = element("dt", "S3 热点占比");
        term.append(raw(" · " + row.name));
        other.push([term, quantity(row.pct_gpu, 1, 2, "%")]);
      }
    }
  }
  const s5 = evidence.s5_performance?.metrics?.["P1:tpot_tokw"];
  if (s5) other.push(["S5 P1 每输出 token 耗时变化", quantity(s5.change_pct, 1, 2, "%")]);
  const p2 = evidence.s5_stress?.arms;
  if (p2) {
    // 依据实际指标角色标注；缺少证据时不猜验收口径。
    const measuredRole = evidence.s5_performance?.metrics?.["P2:e2e_mean"]?.role;
    const primary = evidence.s5_stress?.primary_metrics?.includes("e2e_mean");
    const role = measuredRole === "primary" ? "主验收"
      : measuredRole === "ni" ? "非劣验收"
      : measuredRole ? "仅报告"
      : primary ? "主验收"
      : evidence.s5_stress?.role === "stress_only" ? "仅压测" : "口径待核对";
    other.push([`S5 P2 平均端到端耗时 · ${role}`, [p2.O, p2.Q].map((row) => quantity(row?.e2e_mean_s, 1, 2, " 秒")).join(" → ")]);
  }
  const traced = evidence.s5_mechanism?.arms;
  if (traced) other.push(["S5 机制追踪", `${traced.TRACE_O?.kernel_calls ?? "—"} → ${traced.TRACE_Q?.kernel_calls ?? "—"} 次 kernel 调用`]);
  const s6 = evidence.s6_quality;
  if (s6) {
    other.push(["S6 质量验收", s6.verdict]);
    other.push(["S6 正确率变化", quantity(s6.accuracy?.diff_pp, 1, 2, " 个百分点")]);
  }
  if (run?.delivery?.status === "awaiting_build") other.push(["S7 补丁交付", "暂无通过校验的匹配补丁"]);
  if (run?.delivery?.status === "not_eligible") other.push(["S7 补丁交付", "本轮不交付"]);
  const reportLink = $("s7-report-link");
  const hasReport = Boolean(evidence.s7_report);
  reportLink.hidden = !hasReport;
  // 展示本轮补丁的适用提交，切换任务时清除旧链接。
  const patchLink = $("s7-patch-link");
  const patchLabel = run?.delivery?.status === "patch_ready" ? (runtimePatch(run) ? "下载运行时补丁" : "下载 SGLang 补丁") : "";
  patchLink.textContent = patchLabel;
  patchLink.hidden = !patchLabel;
  if (patchLabel) {
    if (runtimePatch(run)) other.push(["交付范围", "运行时补丁，尚未完成独立源码复测"]);
    if (run.delivery.base_commit) other.push(["补丁适用的 SGLang 提交", rawElement("dd", run.delivery.base_commit)]);
  }
  const hasEvidence = Boolean(other.length || hasReport || patchLabel);
  $("other-evidence").hidden = !hasEvidence;
  $("evidence-items").replaceChildren(...other.map(([term, value]) => {
    const item = document.createElement("div");
    item.append(typeof term === "string" ? element("dt", term) : term, value instanceof HTMLElement ? value : element("dd", value));
    return item;
  }));
  renderReview();
  if (canvas) {
    const stopped = run.control === "stopping" || run.status === "pausing";
    const approval = run.automation?.phase === "approval";
    const s3 = run.next_stage === "S3";
    const dev = s3 && developmentInfo(run);
    const submissions = s3 && s3Submissions(run);
    const researching = s3 && (automating(run) || dev?.status === "running");
    const held = s3 && (["held", "idle_timeout", "probe_timeout"].includes(run.automation?.phase) || dev?.status === "held");
    const badge = stopped ? "正在暂停" : approval ? "待审批" : researching || held ? labelFor(run)
      : run.candidate_result === "pass" ? "验收通过" : run.candidate_result === "fail" ? "验收未通过" : statusNames[run.status] || "待核对";
    const tone = stopped || approval || held ? "warn" : researching ? "live"
      : run.candidate_result === "fail" || ["needs_human", "failed", "interrupted"].includes(run.status) ? "warn"
      : run.candidate_result === "pass" ? "ready" : run.status === "running" || automating(run) ? "live" : "idle";
    canvas.render({run, stages, evidence, badge, tone, submissions, archive, readOnly: readOnlyReason(), status: labelFor(run), start: nextStart(run),
      runtime: runtimePatch(run), hasReport, patchLabel, hasEvidence, problem: progressError || reportError});
  }
}

function syncStatus(message, stale = false) {
  const status = $("progress-status");
  status.toggleAttribute("data-stale", stale);
  status.textContent = lastSync ? `${message} · 上次同步 ${lastSync}` : message;
}

function stopSync() {
  clearTimeout(progressTimer);
  watcher++;
  syncing = false;
}

function checkRun(run, id) {
  // PAA can return HTTP 200 with a read_error placeholder while a file is being written.
  if (run?.read_error || run?.run_id !== id || !Array.isArray(run.completed_stages) || !run.status) {
    throw Error("实验进度与当前选择不符。");
  }
  return run;
}

// Lists are limited to recent runs and omit the managed developer's state.
// Never replace the open inspector with a list row or infer deletion from absence.
async function loadList(preferredId, current) {
  listGeneration++;
  more.disabled = true;
  const data = await pages.load(api, current);
  if (!current()) return;
  const runs = data.items;
  const id = preferredId || state.id;
  let linked;
  if (id && !runs.some(run => run.run_id === id)) {
    try {
      linked = checkRun(await snapshot(endpoint(id)), id);
      runs.push(linked);
    } catch (error) {
      if (error.runtimeError || error.status !== 404 || preferredId) throw error;
    }
    if (!current()) return;
  }
  more.hidden = !data.hasMore;
  more.disabled = false;
  const index = runs.findIndex(run => run.run_id === id);
  if (index >= 0 && id === state.id) runs[index] = state.run;
  const selected = runs[index];
  state.runs = runs.sort((a, b) => b.run_id.localeCompare(a.run_id));
  const next = selected || state.runs[0];
  if ((next?.run_id ?? null) !== state.id) selectRun(next);
  else renderRuns();
  return linked;
}

// A single generation owns the list, detail, report and next timer. Background,
// navigation or a different selection invalidates all late responses together.
async function sync({list = false, preferredId, checkTarget, force = false} = {}) {
  if (signal.aborted || !isVisible()) return;
  stopSync();
  const version = watcher;
  const current = () => !signal.aborted && isVisible() && watcher === version;
  syncing = true;
  runtimeFailed = false;
  pendingList = list ? {list, preferredId, checkTarget} : undefined;
  let delay = 3000;
  if (force || list) syncStatus("正在同步");
  try {
    if (checkTarget) {
      const settings = await snapshot("/settings");
      if (!current() || !checkTarget(settings)) return;
      if (!state.run) showEntry();
    }
    const linked = list && await loadList(preferredId, current);
    if (!current()) return;
    pendingList = undefined;
    const id = state.id;
    if (!id) {
      if (progressError) showEntry();
      progressError = "";
      return;
    }
    const run = linked || checkRun(await snapshot(endpoint(id)), id);
    if (!current()) return;
    const redraw = !fresh || force || list || JSON.stringify(run) !== JSON.stringify(state.run);
    const needReport = redraw || reportError || !state.report;
    fresh = true;
    progressError = "";
    lastSync = formatDate($("progress-status"), new Date(), "clock");
    if (redraw) renderRun(run);
    if (needReport) {
      try {
        const report = await snapshot(endpoint(id, "/report"));
        if (!current()) return;
        if (report?.read_error || report?.run_id !== id || !report.evidence) throw Error("报告与实验不符。");
        reportError = "";
        renderReport(report, state.run);
      } catch (error) {
        if (error.runtimeError) throw error;
        if (!current()) return;
        reportError = "报告读取失败，正在重试。";
        renderReport(state.report, state.run);
        delay = 4000;
      }
    }
    syncStatus(reportError ? "报告重试中" : archive ? "历史快照" : "实时同步", Boolean(reportError));
  } catch (error) {
    if (!current()) return;
    delay = 4000;
    runtimeFailed = Boolean(error.runtimeError);
    if (!runtimeFailed && error.status === 404 && !pendingList) pendingList = {list: true};
    progressError = runtimeFailed ? error.message : "暂时无法同步，正在重试。";
    fresh = false;
    syncStatus(runtimeFailed ? "读取失败" : "重新连接中", true);
    if (state.run) renderRun(state.run);
    else {
      $("runs-empty").textContent = runtimeFailed ? error.message : "任务列表读取失败，正在重试。";
      canvas?.render({run: null, archive, problem: progressError});
      if (runtimeFailed) $("placeholder").querySelector("p").textContent = error.message;
    }
  } finally {
    if (current()) {
      syncing = false;
      if (!runtimeFailed && !document.hidden && (state.id || pendingList) && (!archive || progressError || reportError)) {
        progressTimer = setTimeout(() => sync(pendingList), delay);
      }
    }
  }
}

async function deliver(kind) {
  if (signal.aborted || !isVisible() || !state.run || $("s7-" + kind + "-link").hidden) return;
  const selection = state.selectionVersion;
  try {
    const data = await request(endpoint(state.id, "/s7/" + kind));
    if (selection !== state.selectionVersion) return;
    if (kind === "report") showReport(root, data, state.id);
    else savePatch(data);
  } catch (error) {
    if (selection === state.selectionVersion) notice(error.message, true);
  }
}
for (const kind of ["report", "patch"]) {
  $("s7-" + kind + "-link").addEventListener("click", (event) => {
    event.preventDefault();
    void deliver(kind);
  });
}

function selectRun(run) {
  automation.clear();
  state.selectionVersion++;
  state.id = run?.run_id ?? null;
  state.run = run ?? null;
  state.report = null;
  lastSync = progressError = reportError = "";
  fresh = false;
  $("review-form").reset();
  notice();
  renderRuns();
  if (run) {
    syncStatus("正在同步");
    renderRun(run);
  } else {
    $("detail").hidden = true;
    $("delete-run").hidden = true;
    showEntry();
    canvas?.render({run: null, archive});
  }
}

function refresh(preferredId) {
  return sync({list: true, preferredId});
}

function switchRelease(release) {
  if (archive === release) return;
  stopSync();
  listGeneration++;
  pages.reset();
  pendingList = undefined;
  archive = release;
  if (release && !Array.from(versions.options).some(option => option.value === release)) {
    versions.add(new Option(`历史版本 · ${release.slice(0, 12)}`, release));
  }
  versions.value = release;
  versions.hidden = false;
  historyNote.textContent = readOnlyReason();
  more.hidden = true;
  state.runs = [];
  selectRun(null);
  $("runs-empty").textContent = "正在读取任务…";
}

versions.onchange = () => {
  switchRelease(versions.value);
  void refresh();
};
historyButton.onclick = async () => {
  historyButton.disabled = true;
  historyNote.textContent = "正在查找当前用户的历史实验…";
  try {
    const { releases } = await request("/history");
    versions.replaceChildren(new Option("当前工作区", ""));
    for (const { release, reason, modified } of releases) {
      const option = new Option("", release);
      const date = modified ? formatDate(option, new Date(modified * 1000), "date") + " · " : "";
      option.text = `${date}${release.slice(0, 12)} · 只读`;
      option.dataset.reason = option.title = reason;
      versions.add(option);
    }
    if (archive && !releases.some(row => row.release === archive)) versions.add(new Option(`历史版本 · ${archive.slice(0, 12)}`, archive));
    versions.value = archive;
    versions.hidden = !archive && !releases.length;
    historyButton.textContent = "刷新历史版本";
    historyNote.textContent = readOnlyReason() || (releases.length ? "切换版本查看历史记录，不影响当前任务。" : "当前工作区暂无其他版本。");
  } catch (error) {
    historyNote.textContent = `未能读取历史版本：${error.message}`;
  } finally {
    historyButton.disabled = false;
  }
};
more.onclick = async () => {
  const version = ++listGeneration;
  more.disabled = true;
  try {
    const current = () => version === listGeneration && isVisible() && !signal.aborted;
    const page = await pages.load(api, current, true);
    if (!current()) return;
    const runs = page.items;
    if (state.run) {
      const index = runs.findIndex(row => row.run_id === state.id);
      if (index < 0) runs.push(state.run);
      else runs[index] = state.run;
    }
    state.runs = runs.sort((a, b) => b.run_id.localeCompare(a.run_id));
    more.hidden = !page.hasMore;
    renderRuns();
  } catch (error) {
    if (version === listGeneration) notice(`读取更多实验失败：${error.message}`, true);
  } finally {
    if (version === listGeneration) more.disabled = false;
  }
};

$("runs").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-run-id]");
  if (!button) return;
  if (button.dataset.runId !== state.id) {
    selectRun(state.runs.find(row => row.run_id === button.dataset.runId));
    void sync();
  }
  canvas?.inspect("stage");
});
$("refresh").addEventListener("click", () => {
  notice();
  void reloadExperiments();
});

$("delete-run").addEventListener("click", async (event) => {
  const run = state.run;
  if (readOnlyReason() || !run?.managed || run.task_managed || $("delete-run").disabled || automating(run) || ["queued", "running", "pausing"].includes(run.status)) return;
  if (!window.confirm(translate(event.currentTarget, "删除任务 " + run.run_id + "？任务将从控制台移除，实验数据会保留。"))) return;

  const button = event.currentTarget;
  deleting = true;
  button.disabled = true;
  try {
    await request(endpoint(run.run_id), {method: "DELETE"});
    await refresh();
    notice("任务已删除。");
  } catch (error) {
    notice(error.message, true);
  } finally {
    deleting = false;
    if (state.run) renderDelete(state.run);
  }
});

let checkSequence = 0;
// 预检结果只对应当时的模型和卡数，改动任一项立即作废。
let checkedModel = null;
const createButton = $("create-form").querySelector('button[type="submit"]');
const modelPath = $("create-model-path");
const picker = modelPicker($("create-model"), modelPath, supportsRunModel);
const optimization = mountOptimization($, context, () => {
  $("create-error").hidden = true;
  if (checkedModel) createButton.disabled = !optimization.valid();
});
async function checkModel(delay = false) {
  const sequence = ++checkSequence;
  const invalid = picker.validate();
  const model = picker.value();
  const gpuNum = $("create-gpus").valueAsNumber;
  const message = $("model-check");
  checkedModel = null;
  createButton.disabled = true;
  createButton.textContent = "提交任务";
  $("create-error").hidden = true;
  message.hidden = false;
  message.dataset.state = "";
  if (optimization.blocked()) {
    message.hidden = true;
    return;
  }
  if (invalid) {
    message.textContent = invalid;
    return;
  }
  if (!Number.isSafeInteger(gpuNum) || gpuNum < 1) {
    message.textContent = "GPU 张数请填写正整数。";
    return;
  }
  message.textContent = "正在服务器上检查权重和 GPU…";
  // Only preflight the last directory and GPU count while typing.
  if (delay) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (sequence !== checkSequence) return;
  }
  try {
    const info = await request(preflightPath(model, gpuNum));
    if (sequence !== checkSequence) return;
    if (!info.ready || info.busy) throw new Error(info.reason || "当前没有足够的可用 GPU。");
    if (info.development_enabled === false) throw new Error("服务器当前无法运行 AI 自主开发，暂不能提交任务。启用后请重新检查。");
    checkedModel = {model, gpuNum};
    message.dataset.state = "ready";
    const details = directoryDetails(model, info);
    message.textContent = details;
    message.hidden = !details;
    createButton.disabled = !optimization.valid();
  } catch (error) {
    if (sequence !== checkSequence) return;
    // 失败后仍可修改卡数，或重查同一组合。
    message.dataset.state = "error";
    message.textContent = error.message;
    createButton.textContent = "重新检查";
    createButton.disabled = false;
  }
}
function changeSelection(event) {
  optimization.clearConsent();
  void checkModel(event.type === "input");
}
$("create-model").addEventListener("change", changeSelection);
modelPath.addEventListener("input", changeSelection);
$("create-gpus").addEventListener("input", changeSelection);
async function openCreate(modelId) {
  if (archive || !settings().configured) return;
  if (settings().agent?.engine === "agh" && !settings().agent.ready) return context.openAgent();
  if ($("new-run").disabled || $("create-dialog").open) return;
  canvas?.close();
  const sequence = ++checkSequence;
  const current = () => !signal.aborted && sequence === checkSequence && $("create-dialog").open;
  checkedModel = null;
  optimization.reset();
  $("create-gpus").disabled = true;
  createButton.disabled = true;
  createButton.textContent = "提交任务";
  $("model-check").hidden = true;
  $("create-error").hidden = true;
  $("create-dialog").showModal();
  await picker.load(request, current, modelId);
  if (!current()) return;
  $("create-gpus").disabled = false;
  await checkModel();
}
$("cancel-create").addEventListener("click", () => $("create-dialog").close());
// 提交已发出时避免用 Esc 关闭后重开，导致旧响应操作新表单。
$("create-dialog").addEventListener("cancel", (event) => {
  if ($("cancel-create").disabled) event.preventDefault();
});
$("create-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!$("create-dialog").open || createButton.disabled || $("create-model").disabled || $("create-gpus").disabled) return;
  const payload = Object.fromEntries(new FormData(event.currentTarget));
  payload.model = picker.value();
  payload.gpu_num = Number(payload.gpu_num);
  // 重查只更新预检结果，用户核对后再提交。
  if (!checkedModel || checkedModel.model !== payload.model || checkedModel.gpuNum !== payload.gpu_num) {
    await checkModel();
    return;
  }
  if (!optimization.valid()) return;
  Object.assign(payload, optimization.payload());
  // 提交期间固定本次选择，失败后重试沿用同一个提交编号。
  const controls = [createButton, $("create-model"), $("create-gpus"), $("cancel-create"), $("new-run"), optimization.fields];
  if (!modelPath.disabled) controls.push(modelPath);
  for (const control of controls) control.disabled = true;
  $("create-error").hidden = true;
  let created;
  try {
    // Reconfirming consent after a lost response must not start a second experiment.
    const selection = JSON.stringify([settings().revision, payload]);
    if (state.createKey?.selection !== selection) state.createKey = {selection, key: crypto.randomUUID()};
    created = await post(api, payload, state.createKey.key);
  } catch (error) {
    if (signal.aborted) return;
    if (!$("create-dialog").open) {
      notice();
      optimization.clearConsent();
      $("create-dialog").showModal();
    }
    $("create-error").textContent = error.message;
    $("create-error").hidden = false;
    return;
  } finally {
    for (const control of controls) control.disabled = false;
    if (checkedModel) createButton.disabled = !optimization.valid();
  }
  state.createKey = null;
  $("create-dialog").close();
  await refresh(created.run_id);
  if (isVisible() && !signal.aborted && state.id === created.run_id) canvas?.inspect("stage");
  notice("任务已创建。");
});

$("start-stage").addEventListener("click", startStage);
async function startStage() {
  const button = $("start-stage");
  if (signal.aborted || !isVisible() || !state.run || button.disabled) return;
  const id = state.id;
  const start = nextStart(state.run);
  if (!start) return;
  if (start.setup) return context.openAgent();
  let body = start.body;
  // 机制核对需要复核人填写实际看到的证据和结论。
  if (start.mechanismReview) {
    const finding = window.prompt(translate(button, "请填写你在两份追踪中核对的目标算子、耗时变化和结论。"));
    if (finding === null) return;
    if (finding.trim().length < 10) {
      notice("请填写至少 10 个字符的机制核对结论。", true);
      return;
    }
    body = {...body, finding: finding.trim()};
  }
  button.disabled = true;
  if (canvas) canvas.start.disabled = true;
  try {
    const result = await post(endpoint(id, start.url), body);
    if (result.status === "needs_human") throw new Error(result.reason || "恢复检查未通过，请核对中断现场。");
    await refresh();
    // 旧测量尚在收尾时，不提前提示暂停成功。
    notice(start.url === "/pause" ? (result.status === "pausing" ? "已请求暂停，等待当前测量保存。" : "任务已暂停。") : start.url === "/resume" ? "已提交续跑请求。" : start.mechanismReview ? "S5 已登记。" : "PAA 已收到阶段启动请求。");
  } catch (error) {
    notice(error.message, true);
  } finally {
    button.disabled = false;
    if (canvas) canvas.start.disabled = false;
  }
}

$("review-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (signal.aborted || !isVisible() || readOnlyReason() || !fresh || reportError || state.run?.task_managed || state.run?.required_action !== "accept_baseline") return;
  const id = state.id;
  // 绑定提交时的任务与选择版本。
  const selectionVersion = state.selectionVersion;
  const isCurrent = () => state.id === id && state.selectionVersion === selectionVersion;
  const form = event.currentTarget;
  const input = new FormData(form);
  const decision = input.get("decision");
  const criteria = input.get("criteria").trim();
  const digest = state.report?.evidence?.baseline_performance?.aa_sha256;
  if (!digest || !criteria || !decisionNames[decision]) {
    notice("请选择决定并填写验收口径。", true);
    return;
  }
  const button = event.submitter;
  button.disabled = true;
  try {
    await post(endpoint(id, "/s1/review"), {
      decision, criteria, aa_sha256: digest, confirmation: "通过控制台提交：" + decisionNames[decision] + "。",
    });
    // 提交前捕获的任务与选择版本必须仍匹配，才操作当前表单。
    if (!isCurrent()) {
      notice(`任务 ${id} 的验收决定已提交。`);
      return;
    }
    form.reset();
    await refresh();
    if (isCurrent()) notice("验收决定已提交。");
  } catch (error) {
    notice(isCurrent() ? error.message : `任务 ${id}：${error.message}`, true);
  } finally {
    button.disabled = false;
  }
});

function leave() {
  stopSync();
  listGeneration++;
  fresh = false;
  automation.clear();
  state.selectionVersion++;
  pendingList = undefined;
  checkSequence++;
  for (const dialog of root.querySelectorAll("dialog[open]")) dialog.close();
}
signal.addEventListener("abort", leave, {once: true});
function show(link) {
  if (link) switchRelease(link.release);
  state.selectionVersion++;
  showEntry();
  if (canvas && state.run) renderRun(state.run);
  void refresh(link?.id);
}
function wake() {
  if (document.hidden || !isVisible() || syncing || runtimeFailed || signal.aborted) return;
  if (state.id || pendingList) void sync(pendingList || {force: true});
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return wake();
  stopSync();
}, {signal});
for (const event of ["focus", "pageshow", "online"]) window.addEventListener(event, wake, {signal});
show.reload = (checkTarget, preferredId) => sync({list: true, preferredId, checkTarget});
show.create = model => {
  if (archive) {
    switchRelease("");
    void refresh();
  }
  return openCreate(model);
};
show.leave = leave;
return show;
}

