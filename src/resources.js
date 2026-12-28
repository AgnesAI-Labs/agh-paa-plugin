import { validModel } from "./model.js";
import { formatDate } from "./i18n.js";
import { action, el, icon } from "./canvas-ui.js";
import { detailDrawer } from "./studio-detail.js";
import boardHtml from "./resource-board.html";

export function supportsRunModel(model) {
  return (model.id === "Qwen/Qwen3.5-9B" && model.quant === "BF16") ||
    model.id === "Qwen/Qwen3.8-27B-NVFP4-RadixArk";
}

// Experiments have a fixed preset list; API tasks can use any valid catalog ID.
export function modelPicker(select, path, accepts = item => validModel(item?.id)) {
  const manual = ":path";
  function value() {
    return select.value === manual ? path.value : select.value;
  }
  function validate() {
    const custom = select.value === manual;
    path.disabled = path.parentElement.hidden = !custom;
    if ((custom && !path.value.startsWith("/")) || !validModel(value())) {
      return "请填写以 / 开头的服务器模型目录，不允许 . 或 .. 路径段。";
    }
  }
  async function load(request, current, preferred) {
    const previous = select.value;
    select.disabled = path.disabled = path.parentElement.hidden = true;
    select.replaceChildren(new Option("正在读取模型…", ""));
    const catalog = new Map();
    let label = "手动填写服务器模型目录";
    try {
      const { models } = await request("/v1/models");
      if (!current()) return;
      for (const item of models) {
        if (item && accepts(item)) catalog.set(item.id, item);
      }
    } catch {
      if (!current()) return;
      label = "预置列表不可用，手动填写服务器模型目录";
    }
    // Never silently switch to another model when a resource card goes stale.
    if (preferred && !catalog.has(preferred)) {
      path.value = "";
      label = "模型目录已变化，手动填写服务器模型目录";
    }
    const models = [...catalog.values()];
    select.replaceChildren(...models.map(item => {
      const option = new Option([item.display_name || item.id, item.quant].filter(Boolean).join(" · "), item.id);
      option.translate = false;
      return option;
    }), new Option(label, manual));
    select.value = preferred ? (catalog.has(preferred) ? preferred : manual)
      : previous === manual || catalog.has(previous) ? previous
      : models.find(item => !item.reason)?.id || models[0]?.id || manual;
    select.disabled = false;
  }
  return { load, validate, value };
}

export function directoryDetails(model, info) {
  return model.startsWith("/") && info.quant && info.shards
    ? `目录检查通过，模型精度 ${info.quant}，共 ${info.shards} 个权重文件。` : "";
}

function element(tag, className, text, original = false) {
  const node = document.createElement(tag);
  if (original) node.translate = false;
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function facts(entries) {
  const list = element("dl", "resource-facts");
  for (const [label, value, localized] of entries) {
    const item = element("div");
    item.append(element("dt", "", label), element("dd", "", value ?? "—", !localized));
    list.append(item);
  }
  return list;
}

function usage(label, value, max, description) {
  const row = element("div", "resource-usage");
  row.append(element("span", "", label), element("strong", "", description));
  if (Number.isFinite(value) && max > 0 && value >= 0 && value <= max) {
    const meter = element("progress");
    meter.setAttribute("aria-label", label);
    meter.max = max;
    meter.value = value;
    row.append(meter);
  }
  return row;
}

function availability(gpu) {
  if (gpu.available) return ["ready", "可分配"];
  if (gpu.busy) return ["busy", "占用中"];
  if (gpu.reserved) return ["reserved", "保留卡"];
  return ["blocked", "不可分配"];
}

function gpuCard(gpu) {
  const card = element("article", "resource-item resource-gpu");
  const heading = element("div", "resource-heading");
  const [, state] = availability(gpu);
  heading.append(element("span", "resource-index", `GPU ${gpu.index}`), element("h3", "", gpu.name, true),
    element("span", gpu.available ? "resource-state" : "resource-state resource-warning", state));
  const {memory_total_mib: total, memory_used_mib: used, memory_free_mib: free, utilization_pct: util} = gpu;
  card.append(heading);
  if (gpu.uuid) card.append(element("p", "resource-id", gpu.uuid, true));
  const metrics = element("div", "resource-metrics");
  metrics.append(usage("GPU 利用率", util, 100, util == null ? "未知" : `${util}%`),
    usage("已用 / 总显存", used, total, `${used ?? "未知"} / ${total ?? "未知"} MiB`));
  card.append(metrics);
  if (gpu.sm || gpu.compute_capability || gpu.compute_processes != null || free != null) {
    card.append(facts([["架构", gpu.sm], ["计算能力", gpu.compute_capability], ["计算进程", gpu.compute_processes],
      ["剩余显存", free == null ? null : `${free} MiB`]]));
  }

  const reasons = [];
  if (gpu.locked) reasons.push("GPU 或端口已锁定");
  if (gpu.pending) reasons.push("任务启动预留");
  if (gpu.reserved) reasons.push("服务器保留卡");
  if (!gpu.supported) {
    if (!gpu.sm) reasons.push("无法识别 GPU 架构");
    if (!total || free == null || free < 0 || free > total) reasons.push("显存信息缺失或异常");
  }
  if (reasons.length) card.append(element("p", "resource-warning", reasons.join(" · ")));
  return card;
}

function inventory(data, board, info, selection) {
  if (!Array.isArray(data?.gpus)) throw new Error("服务器未返回 GPU 清单。");
  const content = element("div", "resource-inventory");
  const counts = element("div", "resource-counts");
  for (const [label, count, detail] of [
    ["可见 GPU", data.total_gpus, "当前环境可见的整卡"],
    ["空闲 GPU", data.free_gpus, "无计算进程、任务锁或启动预留"],
    ["可分配 GPU", data.available_gpus, "空闲且未保留，架构与显存信息有效"],
  ]) {
    const item = element("div");
    const labelNode = element("span", "", label);
    labelNode.title = detail;
    item.append(labelNode, element("strong", "", count ?? "未知"));
    counts.append(item);
  }
  content.append(counts);
  if (!data.gpus.length) {
    el(content, "p", "未发现可见 GPU，请检查实验服务器的设备分配和 CUDA 可见范围。", "muted");
    return content;
  }
  const stack = el(content, "div", null, "resource-stack");
  const pager = el(content, "div", null, "resource-pager");
  const pageSize = 4;
  const prev = action(pager, "上一页", () => draw(start - pageSize), "secondary");
  const range = el(pager, "span", null, "muted");
  const next = action(pager, "下一页", () => draw(start + pageSize), "secondary");
  pager.hidden = data.gpus.length <= pageSize;
  let start;

  function inspect(gpu, selected) {
    selection.id = gpu.uuid ?? gpu.index;
    for (const button of stack.children) button.setAttribute("aria-pressed", String(button === selected));
    info.replaceChildren(gpuCard(gpu));
    info.parentElement.scrollTop = 0;
  }

  function draw(index) {
    start = index - index % pageSize;
    const end = Math.min(data.gpus.length, start + pageSize);
    prev.disabled = start === 0;
    next.disabled = end === data.gpus.length;
    range.textContent = `${start + 1}–${end} / ${data.gpus.length}`;
    stack.replaceChildren();
    for (let i = start; i < end; i++) {
      const gpu = data.gpus[i];
      const button = board.cloneNode(true);
      const [tone, state] = availability(gpu);
      button.dataset.tone = tone;
      button.querySelector("b").textContent = `GPU ${gpu.index}`;
      button.querySelector("small").textContent = state;
      button.onclick = () => inspect(gpu, button);
      stack.append(button);
    }
    inspect(data.gpus[index], stack.children[index - start]);
  }
  const previous = data.gpus.findIndex(gpu => (gpu.uuid ?? gpu.index) === selection.id);
  draw(Math.max(0, previous));
  el(content, "p", "选择板卡查看最近一次读取的利用率和显存。", "muted");
  const drivers = el(content, "details");
  el(drivers, "summary", "驱动与环境");
  if (data.driver_version || data.cuda_driver_max || data.torch_version || data.torch_cuda) {
    drivers.append(facts([["NVIDIA 驱动", data.driver_version], ["驱动最高支持 CUDA", data.cuda_driver_max],
      ["PyTorch", data.torch_version], ["PyTorch 编译用 CUDA", data.torch_cuda]]));
  }
  el(drivers, "p", "多卡任务需使用相同型号、架构和显存容量的 GPU，实际张数以模型预检为准。", "muted");
  return content;
}

function catalog(data, newRun, drawer) {
  if (!Array.isArray(data?.models)) throw new Error("服务器未返回模型目录。");
  if (!data.models.length) return element("p", "muted", "未找到预置模型，可在新建任务时手动填写服务器模型目录。");
  const content = element("div", "resource-models");
  for (const model of data.models) {
    const card = el(content, "article", null, "resource-item resource-model");
    const open = action(card, "", () => {
      const detail = element("div", "resource-detail");
      detail.append(element("h3", "", model.display_name || model.id, true));
      if (model.display_name && model.display_name !== model.id) detail.append(element("code", "", model.id, true));
      detail.append(facts([["架构", model.architecture], ["精度 / 量化", model.quant],
        ["参数量", model.params_b == null ? null : `${model.params_b}B`],
        ["预计 GPU", model.estimated_gpus == null ? "待预检" : `${model.estimated_gpus} 张`, true]]));
      if (model.reason) el(detail, "p", `不符合实验要求：${model.reason}`, "resource-warning");
      if (supportsRunModel(model)) {
        action(detail, model.reason ? "重新预检" : "新建任务", () => {
          drawer.close();
          newRun(model.id);
        }, "primary", "plus");
      } else el(detail, "span", "仅展示", "muted");
      drawer.show(detail);
    }, "resource-open", "flask");
    open.append(element("strong", "", model.display_name || model.id, true));
    if (model.quant) open.append(element("small", "", model.quant, true));
    open.insertAdjacentHTML("beforeend", icon("right"));
  }
  el(content, "p", `共 ${data.models.length} 个模型。打开详情后可发起预检，不会自动提交。仅展示的模型可在新建任务时手动填写目录并预检。`, "muted");
  return content;
}

export function mountResources(panel, {request, signal, settings, openServer, openRun, newRun}) {
  const header = element("div", "page-head");
  const needsL3 = settings().host && !settings().configured;
  const title = el(header, "div");
  el(title, "h1", "GPU 与模型");
  const tools = el(header, "div", null, "resource-heading");
  action(tools, needsL3 ? "查看深度优化状态" : "服务器设置", needsL3 ? () => openRun() : openServer, "secondary", "adjust");
  const setup = element("p", "panel-card muted", needsL3
    ? "SSH 服务器已配置。启用 L3 后可在这里选择深度优化的 GPU 和模型。"
    : "请先在服务器设置中配置实验环境，再查看 GPU 和模型目录。");
  const sections = element("div", "studio-split");
  const scene = el(sections, "section", null, "studio-scene");
  const pane = el(sections, "aside", null, "studio-pane");
  const info = el(pane, "div");
  info.id = "gpu-details";
  info.setAttribute("aria-live", "polite");
  const modelHead = el(pane, "div", null, "resource-heading");
  el(modelHead, "h2", "模型目录");
  const models = el(pane, "div");
  panel.replaceChildren(header, setup, sections);
  const drawer = detailDrawer(panel, "模型详情");
  const template = document.createElement("template");
  template.innerHTML = boardHtml;
  const selection = {};

  function section(heading, controls, body, label, path, render) {
    const status = el(heading, "p", null, "muted");
    status.setAttribute("role", "status");
    const refresh = action(controls, label, load, controls === tools ? "secondary" : "text-button", "refresh");

    let pending;
    async function load() {
      const config = settings();
      if (!config?.configured) {
        pending = null;
        refresh.hidden = true;
        status.textContent = "";
        body.replaceChildren();
        return;
      }
      if (signal.aborted || (pending && pending.revision === config.revision)) return;
      refresh.hidden = false;
      const query = pending = {revision: config.revision};
      const current = () => !signal.aborted && pending === query && settings()?.revision === query.revision;
      refresh.disabled = true;
      if (body === scene) info.replaceChildren();
      status.textContent = "正在读取…";
      body.replaceChildren();
      try {
        const data = await request(path);
        if (!current()) return;
        body.replaceChildren(render(data));
        status.textContent = `更新于 ${formatDate(status, new Date(), "time")}`;
      } catch (error) {
        if (!current()) return;
        status.textContent = "读取失败";
        const message = element("p", "notice", error.message);
        message.dataset.error = "true";
        body.replaceChildren(message);
      } finally {
        if (pending === query) {
          pending = null;
          refresh.disabled = false;
        }
      }
    }
    return load;
  }

  const loadGpus = section(title, tools, scene, "刷新GPU 清单", "/v1/gpus",
    data => inventory(data, template.content.firstElementChild, info, selection));
  const loadModels = section(modelHead, modelHead, models, "刷新模型目录", "/v1/models",
    data => catalog(data, newRun, drawer));
  return () => {
    setup.hidden = Boolean(settings()?.configured);
    sections.hidden = !setup.hidden;
    void loadGpus();
    void loadModels();
  };
}
