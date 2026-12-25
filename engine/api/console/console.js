"use strict";

const api = "/v1/paa/runs";
const $ = (id) => document.getElementById(id);
// S7 展示补丁交付状态，保留接口的已有状态值。
const stageNames = ["冻结与冒烟", "基线测量", "性能分析", "候选筛选", "补丁开发", "性能对比", "质量验收", "引擎交付"];
const statusNames = {
  pausing: "正在暂停，等待本次测量结束", paused: "已暂停", pending: "待执行", queued: "已排队", running: "运行中", needs_human: "待确认",
  stopped: "已停止", failed: "执行失败", candidate_closed: "候选已结束",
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
  s3_review_incomplete: "请先补齐候选结论和知识库核对材料。",
  s3_review_rejected: "S3 筛选证据未通过 PAA 校验，请重新核对。",
  s3_not_completed: "请先完成 S3 筛选和登记。",
  s4_candidate_not_eligible: "当前冻结配置或 S3 结论未支持该候选。",
  existing_s4_evidence: "已有 S4 任务或产物，请先核对。",
};
const state = {runs: [], id: null, run: null, report: null, stream: null, reportVersion: 0, selectionVersion: 0, createKey: null, listVersion: 0, progressVersion: 0}; // 修改：跟踪列表请求与实时更新。

// 新增：只显示服务器实际记录的开发步骤，暂停或离开 S3 后不再报运行中。
function developmentInfo(run) {
  const dev = run.s3?.development;
  if (!dev) return null;
  // 修改：补采按后台真实步骤显示，保留历史开发记录的名称。
  const steps = {analysis: "分析热点与源码", lookup: "查阅公开知识库", port: "移植知识库代码", idea: "按知识库思路开发",
    capture_check: "核对补采条件", capture: "在本轮 GPU 上补采数据", capture_analysis: "分析补采结果",
    coding: "编写补丁和测试", check: "检查候选文件",
    repair: "修复候选代码", review: "复核候选方案", ready: "候选已就绪", hold: "等待处理"};
  const statuses = {running: "开发中", held: "待处理", failed: "开发失败", ready: "候选已就绪", paused: "已暂停"};
  const active = run.next_stage === "S3" && !["resume", "stopping"].includes(run.control)
    && (run.status === "running" || (run.status === "needs_human" && run.control === "pause"));
  const status = run.status === "paused" && run.next_stage === "S3" ? "paused"
    : dev.status === "running" && !active ? "inactive" : dev.status;
  const step = steps[dev.step] || "候选开发";
  const attempt = Number.isInteger(dev.attempt) && dev.attempt > 0 ? dev.attempt : null;
  const limit = Number.isInteger(dev.max_attempts) && dev.max_attempts >= attempt ? "/" + dev.max_attempts : "";
  const round = attempt ? ` · 第 ${attempt}${limit} 轮` : "";
  return {step: step + round, label: statuses[status], status, dev};
}

// 新增：开发候选交付运行时补丁，单独标明与独立引擎复测的区别。
function runtimePatch(run) {
  return run?.delivery?.kind === "runtime_patch" || /^DEV_/.test(run?.delivery?.candidate || run?.candidate || "");
}

function stageTitle(run, code) {
  if (code === "S7" && runtimePatch(run)) return "补丁交付";
  // 新增：按创建时记录的策略展示阶段，保留历史任务的原名称。
  if (code === "S3" && run.candidate_policy === "research_only") return "AI 自主研究";
  if (code === "S4" && (run.candidate_policy === "research_only" || run.s3?.development)) return "补丁验证";
  return stageNames[Number(code.slice(1))];
}

function labelFor(run) {
  // 新增：首先显示任务控制状态，保留下面的阶段进度。
  if (run.control === "stopping") return "正在暂停";
  // 修改：新任务按本轮 AI 研发进度显示状态。
  if (run.next_stage === "S3") {
    const dev = developmentInfo(run);
    if (dev?.label) return "S3 · " + dev.label;
    if (run.s3?.blocked && run.control === "resume" && !dev && run.status !== "paused") return "S3 可接续开发";
  }
  if (run.s3?.blocked && !run.s3.development && run.status === "needs_human") return "S3 等待 AI 开发";
  if (run.control === "resume") return run.status === "paused" ? "已暂停" : "自动推进已停止";
  // 报告登记后没有后台构建任务，明确告知用户能否下载。
  if (run.delivery?.status === "patch_ready") return runtimePatch(run) ? "运行时补丁可下载" : "报告完成 · 补丁可下载";
  if (run.delivery?.status === "awaiting_build") return "报告完成 · 暂无匹配补丁";
  if (run.delivery?.status === "not_eligible") return "失败报告已登记";
  if (run.next_stage === "S6" && run.status === "running" && run.s6?.planned_sessions) {
    if (run.s6.worker_step === "probes") return "长上下文探针运行中";
    // 修改：顶部显示真实答题轮次，汇总期间不显示下一轮。
    if (run.s6.worker_step === "register") return "正在登记质量结果";
    if (run.s6.completed_sessions >= run.s6.planned_sessions) return "正在汇总答题结果";
    return qualityRoundLabel(run, run.s6) || "准备质量验收";
  }
  // 修改：S5 分别显示当前测试次数和已完成次数，机制追踪另有状态。
  if (run.next_stage === "S5" && run.status === "running" && run.s5) {
    if (run.s5.worker_step === "mechanism") return "机制核对中";
    const {completed_sessions: completed, planned_sessions: total, current_session: current} = run.s5;
    if (total) {
      // 修改：全部测完时显示汇总，不出现“第 9/8 次”。
      if (completed >= total) return `已完成 ${completed}/${total} 次 · 正在汇总结果`;
      // 修改：确认有当前测试时才显示进行中的次数，O/Q 分别对应原版/补丁版。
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

async function request(url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const detail = typeof data.detail === "string" ? errors[data.detail] || data.detail : null;
    // 保留状态码，报告读取可以识别临时服务端错误。
    throw Object.assign(new Error(detail || "请求失败（HTTP " + response.status + "）。"), {status: response.status});
  }
  return response.json();
}

async function readWithRetry(url, isCurrent = () => true) {
  try {
    return await request(url);
  } catch (error) {
    if (!isCurrent() || (!(error instanceof TypeError) && !(error.status >= 500))) throw error;
    await new Promise((resolve) => setTimeout(resolve, 800));
    if (!isCurrent()) throw error;
    return request(url);
  }
}

function post(url, data, headers = {}) {
  return request(url, {method: "POST", headers: {"Content-Type": "application/json", ...headers}, body: JSON.stringify(data)});
}

function notice(message = "", isError = false) {
  const element = $("notice");
  element.textContent = message;
  element.dataset.error = String(isError);
  element.hidden = !message;
}

function connection(text, value) {
  $("connection").textContent = text;
  $("connection").dataset.state = value;
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function renderRuns() {
  $("runs").replaceChildren(...state.runs.map((run) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "run-button";
    button.dataset.runId = run.run_id;
    button.setAttribute("aria-current", String(state.id === run.run_id));
    button.append(element("strong", run.model), element("span", labelFor(run)), element("small", run.run_id));
    return button;
  }));
  $("runs-empty").hidden = state.runs.length > 0;
  $("runs-empty").textContent = "还没有实验任务。";
}

// 新增：子步骤只读取当前任务的进度和报告。完成登记与验收通过分开显示。
function baselineRoundLabel(run, info) {
  // 新增：已暂停、已结束或尚未启动时，不把下一轮报成测试中。
  const finished = info.rounds_completed;
  if (run.next_stage === "S1" && run.status === "running" && finished < 4 && !info.performance_ready) {
    if (info.current_round === finished + 1 && Number.isInteger(info.round_elapsed_minutes)) {
      const time = info.round_elapsed_minutes ? `已运行 ${info.round_elapsed_minutes} 分钟` : "已运行不到 1 分钟";
      return `原版性能测试 · 第 ${info.current_round}/4 轮测试中 · ${time}`;
    }
    return `原版性能测试 · 准备第 ${finished + 1}/4 轮`;
  }
  return finished == null ? "原版性能测试" : `原版性能测试 · 已完成 ${finished}/4 轮`;
}

// 新增：当前测试和累计完成数分别显示，暂停时不再显示计时。
function comparisonRoundLabel(run, info) {
  const {planned_sessions: total, completed_sessions: count, current_session: current} = info;
  if (run.next_stage !== "S5" || run.status !== "running" || info.worker_step !== "ab" || !(count < total)) return "";
  if (!/^[OQ]\d+$/.test(current)) return `准备第 ${count + 1}/${total} 轮`;
  const version = current.startsWith("O") ? "原版" : "补丁版";
  const minutes = info.round_elapsed_minutes;
  const time = Number.isInteger(minutes) ? (minutes ? ` · 已运行 ${minutes} 分钟` : " · 已运行不到 1 分钟") : "";
  return `第 ${count + 1}/${total} 轮测试中（${version}）${time}`;
}

// 新增：qO 为原版，qQ 为补丁版。只有收到启动记录才显示运行时长。
function qualityRoundLabel(run, info) {
  const {planned_sessions: total, completed_sessions: count, current_session: session,
    current_round: number, round_elapsed_minutes: minutes} = info;
  if (run.next_stage !== "S6" || run.status !== "running" || info.worker_step !== "quality" || !(count < total)) return "";
  if (!/^q[OQ]\d+$/.test(session) || number !== count + 1 || !Number.isInteger(minutes)) return `准备第 ${count + 1}/${total} 轮答题`;
  const version = session.startsWith("qO") ? "原版" : "补丁版";
  const time = minutes ? `已运行 ${minutes} 分钟` : "已运行不到 1 分钟";
  return `第 ${number}/${total} 轮答题中（${version}）· ${time}`;
}

// 修改：只展示外部参考。旧任务没有公开结果时不显示知识库统计。
function screeningInfo(summary) {
  const network = summary.supplemental?.network;
  return Array.isArray(network) ? [["外部参考", network]] : [];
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
      [smoke ? `冒烟测试 · ${smoke.requests} 条请求` : "发送请求，检查模型能否正常回复", files.smoke_recorded],
      // 新增：排队时先显示真正的等待原因。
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
      // 新增：草稿完成只代表可以送审，复核和登记仍以阶段证据为准。
      const dev = developmentInfo(run);
      const summary = screen || info;
      // 修改：把补充资料附在筛查步骤下，不增加执行步骤。
      const groups = screeningInfo(summary);
      return [
        [Number.isInteger(summary.kernel_count)
          ? `筛查 ${summary.kernel_count} 个热点` : "用外部知识库匹配耗时热点", info.screening_ready, null, groups],
        ...(dev ? [[`AI · ${dev.step}`, dev.status === "ready", dev]] : []),
        [info.blocked && !dev ? info.reason : "复核可用的优化方案", info.required_action === "register_s3"],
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

// 新增：所有候选名称、文件和原因均经 textContent 显示，不执行模型输出。
function appendDevelopment(row, info) {
  const {candidate, files, reason, updated_at} = info.dev;
  const detail = element("div", "");
  detail.className = "dev-detail";
  if (candidate) detail.append(element("p", "候选 " + candidate));
  if (Array.isArray(files) && files.length) detail.append(element("p", "已生成 " + files.join("、")));
  if (reason) {
    const note = element("p", reason);
    if (["held", "failed"].includes(info.status)) note.className = "dev-reason";
    detail.append(note);
  }
  if (updated_at) detail.append(element("small", "最近更新 " + updated_at));
  if (detail.childElementCount) row.append(detail);
}

function renderStageDetail(run) {
  const current = run.next_stage; // 已结束的 S7 不再显示为正在执行。
  const code = inspectedStage || current || run.completed_stages.at(-1) || "S0";
  const evidence = state.report?.run_id === run.run_id ? state.report.evidence || {} : {};
  const registered = run.completed_stages.includes(code);
  const skipped = code === "S6" && !registered && (current === "S7" || run.completed_stages.includes("S7"));
  const failedPerf = evidence.s5_performance?.verdict === "性能未通过" || run.s5?.worker_step === "performance_gate";
  const paused = ["paused","interrupted","pausing"].includes(run.status) || run.control === "resume";
  const heading = element("div", "");
  // 修改：切换阶段和刷新进度时，只展示当前阶段的操作。
  const start = code === current ? nextStart(run) : null;
  $("stage-action").hidden = !start;
  if (start) {
    $("stage-action-copy").textContent = start.detail;
    $("start-stage").textContent = start.label;
  }
  heading.className = registered && code !== current ? "step-heading completed" : "step-heading";
  // 修改：S5 和 S6 的步骤行显示本轮进度，标题显示累计完成数。
  const progress = run[code.toLowerCase()] || {};
  const showCount = (code === "S5" && comparisonRoundLabel(run, progress))
    || (code === "S6" && qualityRoundLabel(run, progress));
  const summary = showCount
    ? `已完成 ${progress.completed_sessions}/${progress.planned_sessions} 轮`
    : code === current ? labelFor(run) : registered ? "已完成" : skipped ? "已跳过" : "未开始";
  heading.append(element("strong", code + " " + stageTitle(run, code)), element("span", summary));
  const list = element("ol", "");
  list.className = "step-list";
  let next = true;
  stageSteps(run, code, evidence).forEach(([text, recorded, dev, groups], i) => {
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
    // 新增：每组最多展示前三项，标题或编号只作为纯文本显示。
    if (groups?.length) {
      const detail = element("div", "");
      detail.className = "dev-detail";
      for (const [label, items] of groups) {
        const titles = items.slice(0, 3).map(item => item?.title || item?.id).filter(Boolean);
        const preview = titles.length ? " · " + titles.join("、") : "";
        detail.append(element("p", `${label} ${items.length} 条${preview}`));
      }
      row.append(detail);
    }
    list.append(row);
  });
  $("stage-detail").replaceChildren(heading, list);
  $("stages").querySelectorAll("button").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.code === code)));
}

function renderStages(run) {
  // 修改：自动跟随当前阶段，查看其他阶段不会触发任何任务操作。
  const context = run.run_id + "/" + run.next_stage;
  if (context !== stageContext) inspectedStage = null;
  stageContext = context;
  $("stages").replaceChildren(...stageNames.map((_, index) => {
    const code = "S" + index;
    const name = stageTitle(run, code);
    const item = element("li", "");
    item.className = "stage";
    const button = element("button", "");
    button.type = "button";
    button.dataset.code = code;
    button.setAttribute("aria-controls", "stage-detail");
    if (run.completed_stages.includes(code)) {
      item.classList.add("done");
      button.setAttribute("aria-label", code + " " + name + "，已完成");
    } else if (run.next_stage === code) {
      item.classList.add("current");
      if (run.status === "running" || (code === "S3" && developmentInfo(run)?.status === "running")) item.classList.add("running");
      button.setAttribute("aria-current", "step");
    }
    button.append(element("strong", code), element("span", name));
    button.addEventListener("click", () => {
      inspectedStage = code;
      renderStageDetail(run);
    });
    item.append(button);
    return item;
  }));
  renderStageDetail(run);
}

function nextStart(run) {
  // 新增：只恢复排队，不跳过 9B 的验收。
  if (run.next_stage === "S0" && run.s0?.worker_step === "wait_for_9b_s7") {
    if (run.control === "pause") return {url: "/pause", label: "暂停排队", detail: "冒烟结果已保存。等 9B 完成 S7 后，27B 会自动继续。", body: {}};
    if (run.control === "resume") return {url: "/resume", label: "断点续跑", detail: "恢复排队，保留冒烟结果。9B 完成 S7 后才会继续。", body: {}};
    return null;
  }
  // 新增：自动任务全流程使用同一组控制按钮。
  if (run.control === "stopping") return {url: "/pause", label: "确认暂停", detail: "正在释放资源，如长时间未结束可重新检查。", body: {}};
  // 修改：续跑使用已保存的测量结果，查看进度不会派发任务。
  if (run.control === "resume" && run.next_stage === "S3" && run.s3?.blocked && !run.s3.development) {
    return {url: "/resume", label: "接续开发", detail: "保留已有测量结果，从 S3 继续由 AI 研究并开发新补丁。", body: {}};
  }
  if (run.control === "pause") return {url: "/pause", label: "暂停", detail: "立即停止当前任务。已完成的结果保留，没跑完的这轮下次重跑。", body: {}};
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
        detail: "按 S2 实测数据整理热点和知识库命中，供候选复核。",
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
        // 修改：界面说明和请求都沿用冻结门槛。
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

function renderRun(run) {
  state.run = run;
  $("placeholder").hidden = true;
  $("detail").hidden = false;
  $("model").textContent = run.model;
  $("run-id").textContent = run.run_id;
  $("run-status").textContent = labelFor(run);
  const developing = run.next_stage === "S3" && developmentInfo(run)?.status === "running";
  $("run-status").dataset.status = developing ? "running" : run.status;
  // 只有后端标记为可管理的任务才显示删除入口。
  $("delete-run").hidden = !run.managed;
  $("delete-run").disabled = developing || ["queued", "running", "pausing"].includes(run.status);
  renderStages(run);
  const index = state.runs.findIndex((row) => row.run_id === run.run_id);
  if (index >= 0) {
    // 修改：缓存始终更新，只有展示标签变化才重绘列表。
    const changed = labelFor(state.runs[index]) !== labelFor(run);
    state.runs[index] = run;
    if (changed) renderRuns();
  }
  renderReview();
}

function renderReview() {
  const run = state.run;
  const baseline = state.report?.evidence?.baseline_performance;
  const accepting = run?.required_action === "accept_baseline";
  $("review-form").hidden = !accepting || !baseline?.aa_sha256;
  let copy = "S1 测量完成后，可以提交基线验收决定。";
  if (run?.s1?.review_decision) {
    copy = "已记录决定：" + decisionNames[run.s1.review_decision] + "。";
  } else if (accepting) {
    copy = baseline ? "四轮性能和两轮质量结果已出齐。核对报告后提交决定。" : "测量已完成，正在读取验收所需报告。";
  }
  $("review-copy").textContent = copy;
}

function quantity(value, scale, places, unit) {
  return Number.isFinite(value) ? (value * scale).toFixed(places) + unit : "—";
}

function renderReport(report, run) {
  state.report = report;
  if (run && state.run?.run_id === run.run_id) renderStageDetail(state.run); // 新增：补充报告里的实测数字。
  const evidence = report?.evidence || {};
  const baseline = evidence.baseline_performance;
  $("report-meta").textContent = baseline ? (baseline.human_accepted ? "已验收" : "待验收") : "";
  $("report-empty").hidden = Boolean(baseline);
  $("report-empty").textContent = run?.s1?.performance_ready
    ? "正在读取基线报告。" : "基线测量完成后会显示报告。";
  $("measurement-content").hidden = !baseline;
  if (baseline) {
    const phases = baseline.phases;
    const quality = evidence.baseline_quality;
    $("noise").textContent = quantity(baseline.noise_log_sd, 100, 3, "%");
    $("errors").textContent = String(Object.values(phases).reduce((total, phase) => total + phase.errors, 0));
    $("quality").textContent = quality
      ? Object.values(quality.rounds).map((row) => row.correct).join("、") + " / " + quality.questions : "—";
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
  if (evidence.s0_smoke) other.push(["S0 冒烟请求", String(evidence.s0_smoke.requests) + " 条"]);
  if (evidence.profiling) other.push(["S2 GPU 时间归因覆盖率", quantity(evidence.profiling.coverage_pct, 1, 2, "%")]);
  if (evidence.s3_screening) {
    const screening = evidence.s3_screening;
    // 修改：报告只列出热点数和本轮公开资料数。
    const groups = screeningInfo(screening);
    other.push(["S3 筛查范围", screening.kernel_count + " 个热点"]);
    for (const [label, items] of groups) other.push(["S3 " + label, items.length + " 条"]);
    for (const row of screening.categories.slice(0, 3)) {
      other.push(["S3 热点占比 · " + row.name, quantity(row.pct_gpu, 1, 2, "%")]);
    }
  }
  const s5 = evidence.s5_performance?.metrics?.["P1:tpot_tokw"];
  if (s5) other.push(["S5 P1 每输出 token 耗时变化", quantity(s5.change_pct, 1, 2, "%")]);
  const p2 = evidence.s5_stress?.arms;
  if (p2) {
    // 修改：依据实际指标角色标注；缺少证据时不猜验收口径。
    const measuredRole = evidence.s5_performance?.metrics?.["P2:e2e_mean"]?.role;
    const primary = evidence.s5_stress?.primary_metrics?.includes("e2e_mean");
    const role = measuredRole === "primary" ? "主验收"
      : measuredRole === "ni" ? "非劣验收"
      : measuredRole ? "仅报告"
      : primary ? "主验收"
      : evidence.s5_stress?.role === "stress_only" ? "仅压测" : "口径待核对";
    other.push([`S5 P2 平均端到端耗时 · ${role}`, [p2.O, p2.Q].map((row) => quantity(row.e2e_mean_s, 1, 2, " 秒")).join(" → ")]);
  }
  const traced = evidence.s5_mechanism?.arms;
  if (traced) other.push(["S5 机制追踪", `${traced.TRACE_O.kernel_calls} → ${traced.TRACE_Q.kernel_calls} 次 kernel 调用`]);
  const s6 = evidence.s6_quality;
  if (s6) {
    other.push(["S6 质量验收", s6.verdict]);
    other.push(["S6 正确率变化", quantity(s6.accuracy?.diff_pp, 1, 2, " 个百分点")]);
  }
  if (run?.delivery?.status === "awaiting_build") other.push(["S7 补丁交付", "暂无通过校验的匹配补丁"]);
  if (run?.delivery?.status === "not_eligible") other.push(["S7 补丁交付", "本轮不交付"]);
  // 新增：知识草稿尚未入库，运行时补丁尚未完成独立源码复测。
  if (run?.delivery?.knowledge_draft) other.push(["知识库草稿", "已生成，待审核"]);
  const reportLink = $("s7-report-link");
  reportLink.hidden = !evidence.s7_report;
  if (evidence.s7_report) reportLink.href = endpoint(run.run_id, "/s7/report");
  // 新增：展示本轮补丁的适用提交，切换任务时清除旧链接。
  const patchLink = $("s7-patch-link");
  patchLink.textContent = runtimePatch(run) ? "下载运行时补丁" : "下载 SGLang 补丁";
  patchLink.hidden = run?.delivery?.status !== "patch_ready";
  if (patchLink.hidden) patchLink.removeAttribute("href");
  else {
    patchLink.href = endpoint(run.run_id, "/s7/patch");
    if (runtimePatch(run)) other.push(["交付范围", "运行时补丁，尚未完成独立源码复测"]);
    other.push(["补丁适用的 SGLang 提交", run.delivery.base_commit]);
  }
  $("other-evidence").hidden = !other.length && reportLink.hidden && patchLink.hidden;
  $("evidence-items").replaceChildren(...other.map(([term, value]) => {
    const item = document.createElement("div");
    item.append(element("dt", term), element("dd", value));
    return item;
  }));
  renderReview();
}

async function loadReport(id) {
  const version = ++state.reportVersion;
  const isCurrent = () => state.id === id && state.reportVersion === version;
  try {
    const report = await readWithRetry(endpoint(id, "/report"), isCurrent);
    if (isCurrent()) renderReport(report, state.run);
  } catch (error) {
    if (isCurrent()) {
      renderReport(null, state.run);
      notice("读取报告失败：" + error.message, true);
    }
  }
}

function watch(id) {
  const stream = new EventSource(endpoint(id, "/stream"));
  state.stream = stream;
  stream.onopen = () => {
    if (state.stream === stream) connection("PAA 已连接", "live");
  };
  stream.onmessage = (message) => {
    if (state.stream !== stream) return;
    const run = JSON.parse(message.data);
    if (JSON.stringify(run) === JSON.stringify(state.run)) return;
    state.progressVersion++; // 修改：记录实时更新，防止旧列表覆盖。
    renderRun(run);
    void loadReport(id);
  };
  stream.onerror = () => {
    if (state.stream !== stream) return;
    connection("进度连接重试中", "error");
    // HTTP 握手失败可能直接关闭流，主动重连一次并继续监听。
    if (stream.readyState === EventSource.CLOSED) {
      setTimeout(() => {
        if (state.stream === stream && state.id === id) watch(id);
      }, 4000);
    }
  };
}

function selectRun(id) {
  const run = state.runs.find((row) => row.run_id === id);
  if (!run) return;
  state.stream?.close();
  state.stream = null;
  state.id = id;
  state.report = null;
  $("review-form").reset();
  notice();
  renderRuns();
  renderRun(run);
  renderReport(null, run);
  connection("正在读取报告", "pending");
  // 先取报告，再连接进度流，减少切换任务时同时发起的远端读取。
  const version = ++state.selectionVersion;
  void loadReport(id).finally(() => {
    if (state.id === id && state.selectionVersion === version) watch(id);
  });
}

async function refresh(preferredId) {
  // 修改：绑定本次列表请求、当前选择和实时进度版本。
  const requestVersion = ++state.listVersion;
  const selectionVersion = state.selectionVersion;
  const progressVersion = state.progressVersion;
  const isCurrent = () => requestVersion === state.listVersion
    && selectionVersion === state.selectionVersion;
  try {
    const data = await readWithRetry(api, isCurrent);
    if (!isCurrent()) return;
    let runs = data.runs;
    if (progressVersion !== state.progressVersion && state.run) {
      runs = runs.filter((run) => run.run_id !== state.id).concat(state.run);
    }
    state.runs = [...runs].sort((a, b) => b.run_id.localeCompare(a.run_id));
    renderRuns();
    const selected = state.runs.find((run) => run.run_id === (preferredId || state.id)) || state.runs[0];
    if (!selected) {
      // 最后一条任务移除后关闭它的进度流，并回到空状态。
      state.stream?.close();
      state.stream = null;
      state.id = null;
      state.run = null;
      state.report = null;
      state.selectionVersion++;
      $("placeholder").hidden = false;
      $("detail").hidden = true;
      connection("PAA 已连接", "live");
      return;
    }
    if (selected.run_id !== state.id) selectRun(selected.run_id);
    else {
      renderRun(selected);
      await loadReport(selected.run_id);
    }
  } catch (error) {
    if (!isCurrent()) return; // 修改：过期请求不改变当前页面提示。
    connection("PAA 暂不可用", "error");
    notice("读取任务失败：" + error.message, true);
  }
}

$("runs").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-run-id]");
  if (button && button.dataset.runId !== state.id) selectRun(button.dataset.runId);
});
$("refresh").addEventListener("click", () => {
  notice();
  void refresh();
});

$("delete-run").addEventListener("click", async (event) => {
  const run = state.run;
  if (!run?.managed || ["queued", "running", "pausing"].includes(run.status)) return;
  if (!window.confirm("删除任务 " + run.run_id + "？任务将从控制台移除，实验数据会保留。")) return;

  const button = event.currentTarget;
  button.disabled = true;
  try {
    await request(endpoint(run.run_id), {method: "DELETE"});
    await refresh();
    notice("任务已删除。");
  } catch (error) {
    notice(error.message, true);
  } finally {
    if (state.run) button.disabled = ["queued", "running"].includes(state.run.status);
  }
});

let checkSequence = 0;
// 新增：预检结果只对应当时的模型和卡数，改动任一项立即作废。
let checkedModel = null;
const createButton = $("create-form").querySelector('button[type="submit"]');
// 新增：手填时保留完整目录，预检和提交读取同一个值。
const pathOption = ":path";
const modelPath = $("create-model-path");
// 新增：补采权限只属于这次任务，不参与模型与显卡预检。
const autoCapture = $("create-auto-capture");
function selectedModel() {
  const selection = $("create-model").value;
  return selection === pathOption ? modelPath.value : selection;
}
async function checkModel(delay = false) {
  const sequence = ++checkSequence;
  // 修改：切换模式后，隐藏的路径框不参与表单校验。
  const custom = $("create-model").value === pathOption;
  $("create-path-field").hidden = !custom;
  modelPath.disabled = !custom;
  const model = selectedModel();
  const gpuNum = $("create-gpus").valueAsNumber;
  const message = $("model-check");
  checkedModel = null;
  createButton.disabled = true;
  createButton.textContent = "提交任务";
  $("create-error").hidden = true;
  message.hidden = false;
  // 新增：目录不完整时清空旧预检，不发出请求。
  if (custom && (!model.startsWith("/") || model === "/")) {
    message.textContent = "请填写以 / 开头的服务器模型目录。";
    return;
  }
  if (!Number.isSafeInteger(gpuNum) || gpuNum < 1) {
    message.textContent = "GPU 张数请填写正整数。";
    return;
  }
  message.textContent = "正在服务器上检查权重和 GPU…";
  // 修改：连续输入时只查询最后一次填写的目录和卡数。
  if (delay) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (sequence !== checkSequence) return;
  }
  try {
    const info = await request(api + "/preflight?model=" + encodeURIComponent(model) + "&gpu_num=" + gpuNum);
    if (sequence !== checkSequence) return;
    if (!info.ready || info.busy) throw new Error(info.reason || "当前没有足够的可用 GPU。");
    // 修改：只在服务明确无法自主开发时拦截，兼容未返回此字段的旧服务。
    if (info.development_enabled === false) {
      throw new Error("服务器当前无法运行 AI 自主开发，暂不能提交任务。启用后请重新检查。");
    }
    checkedModel = {model, gpuNum};
    // 新增：手填目录通过检查后，显示实际识别到的模型精度和权重文件数。
    const verified = custom && info.quant && info.shards
      ? `目录检查通过，模型精度 ${info.quant}，共 ${info.shards} 个权重文件。` : "";
    message.textContent = verified;
    message.hidden = !message.textContent;
  } catch (error) {
    if (sequence !== checkSequence) return;
    // 修改：失败后仍可修改卡数，或重查同一组合。
    message.textContent = error.message;
    createButton.textContent = "重新检查";
  }
  createButton.disabled = false;
}
function changeSelection(event) {
  state.createKey = crypto.randomUUID();
  void checkModel(event.type === "input");
}
$("create-model").addEventListener("change", changeSelection);
// 新增：修改目录立即作废旧的预检结果和提交编号。
modelPath.addEventListener("input", changeSelection);
$("create-gpus").addEventListener("input", changeSelection);
// 新增：授权变更后不复用之前的提交编号。
autoCapture.addEventListener("change", () => { state.createKey = crypto.randomUUID(); });
$("new-run").addEventListener("click", async () => {
  const sequence = ++checkSequence;
  const selector = $("create-model");
  const previous = selector.value;
  selector.disabled = true;
  // 新增：刷新列表期间停用上次的路径框。
  $("create-path-field").hidden = true;
  modelPath.disabled = true;
  selector.replaceChildren(new Option("正在读取模型…", ""));
  $("create-gpus").disabled = true;
  createButton.disabled = true;
  createButton.textContent = "提交任务";
  $("model-check").hidden = true;
  $("create-error").hidden = true;
  $("create-dialog").showModal();
  // 修改：保留两种预置模型，预置列表为空或读取失败时仍可填写路径。
  let models = [];
  let pathLabel = "手动填写服务器模型目录";
  try {
    const {models: catalog} = await request("/v1/models");
    models = catalog.filter(m =>
      (m.id === "Qwen/Qwen3.5-9B" && m.quant === "BF16") ||
      m.id === "Qwen/Qwen3.8-27B-NVFP4-RadixArk");
  } catch {
    pathLabel = "预置列表不可用，手动填写服务器模型目录";
  }
  if (sequence !== checkSequence) return;
  selector.replaceChildren(...models.map(m => new Option(
    [m.display_name, m.quant].filter(Boolean).join(" · "), m.id)), new Option(pathLabel, pathOption));
  selector.value = previous === pathOption ? pathOption
    : models.find(m => m.id === previous)?.id || models.find(m => !m.reason)?.id || models[0]?.id || pathOption;
  if (!state.createKey || previous !== selector.value) state.createKey = crypto.randomUUID();
  selector.disabled = false;
  $("create-gpus").disabled = false; // 修改：预检期间允许切换卡数。
  await checkModel();
});
$("cancel-create").addEventListener("click", () => $("create-dialog").close());
// 新增：提交已发出时避免用 Esc 关闭后重开，导致旧响应操作新表单。
$("create-dialog").addEventListener("cancel", (event) => {
  if ($("cancel-create").disabled) event.preventDefault();
});
$("create-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!$("create-dialog").open || createButton.disabled || $("create-model").disabled || $("create-gpus").disabled) return;
  const payload = Object.fromEntries(new FormData(event.currentTarget));
  payload.model = selectedModel(); // 新增：提交真实模型标识或完整路径。
  payload.gpu_num = Number(payload.gpu_num);
  // 新增：显式提交布尔值，取消勾选时也要传 false。
  payload.auto_capture = autoCapture.checked;
  // 新增：只有勾选后才提交本次实验的按需补采授权。
  if (autoCapture.checked) payload.capture_policy = "on_demand";
  // 修改：重查只更新预检结果，用户核对后再提交。
  if (!checkedModel || checkedModel.model !== payload.model || checkedModel.gpuNum !== payload.gpu_num) {
    await checkModel();
    return;
  }
  // 修改：不再按旧补丁匹配情况二次确认，提交期间锁定本轮授权。
  const controls = [createButton, $("create-model"), $("create-gpus"), autoCapture, $("cancel-create")];
  if (!modelPath.disabled) controls.push(modelPath); // 新增：提交期间锁定路径。
  for (const control of controls) control.disabled = true;
  $("create-error").hidden = true;
  let created;
  try {
    created = await post(api, payload, {"Idempotency-Key": state.createKey});
  } catch (error) {
    $("create-error").textContent = error.message;
    $("create-error").hidden = false;
    return;
  } finally {
    for (const control of controls) control.disabled = false;
  }
  state.createKey = null;
  $("create-dialog").close();
  await refresh(created.run_id);
  notice("任务已创建。");
});

$("start-stage").addEventListener("click", async (event) => {
  const id = state.id;
  const start = nextStart(state.run);
  if (!start) return;
  let body = start.body;
  // 机制核对需要复核人填写实际看到的证据和结论。
  if (start.mechanismReview) {
    const finding = window.prompt("请填写你在两份追踪中核对的目标算子、耗时变化和结论。");
    if (finding === null) return;
    if (finding.trim().length < 10) {
      notice("请填写至少 10 个字符的机制核对结论。", true);
      return;
    }
    body = {...body, finding: finding.trim()};
  }
  const button = event.currentTarget;
  button.disabled = true;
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
  }
});

$("review-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const id = state.id;
  // 修改：绑定提交时的任务与选择版本。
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
    // 修改：提交前捕获的任务与选择版本必须仍匹配，才操作当前表单。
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

void refresh();

