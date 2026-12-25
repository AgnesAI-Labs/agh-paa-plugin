# LT_SMALL_DENSE 独立补采

只在亳州执行器内对已完成 S2、尚未登记 S3 的单卡原版任务使用。补采会占用任务配置中的 GPU 和端口，重放冻结的 S0 请求，并沿用 S2 诊断窗口。它另外生成带标记的追踪，不重跑 S0、S1，也不改写 S2。运行时不要同时恢复任务。

<!-- 新增：区分新任务的自动采集和旧任务的手工采集。 -->
## 自主研究任务

仅在建任务时明确授权自动补采的原版任务可用。S3 检测到单张 SM120、BF16、Qwen3.5 的 4096/12288 投影及相符的解码记录后，使用 `--research` 预检，使用 `--research --capture` 执行。脚本只读已核验的 GPU 运算签名表，不安装预置补丁。没有授权、已暂停、已有待用确认、显卡或端口正忙时不会发起新的回放。

启动凭据注明本次自动补采的授权来源。报告保存冻结输入和运算签名表指纹，逐层观察只供 AI 分析，不作为加速结论。结束后须校验原始证据，继续 S3 正常复核。

<!-- 新增：按需补采严格独立于旧的投影录制。 -->
## 开发中按需补采

新版控制台勾选允许按需多次补采，或两个创建接口同时传入 `auto_capture=true` 与 `capture_policy="on_demand"`。只授权一次的实验不能自动升级。AI 在 S3 开发中提交单独的 `draft/capture.json`。格式与统计解释见 [开发任务](../../docs/paa-development.md)。

- `latency` 从本次 S2/DIAG_NSYS/trace.sqlite 提取指定内核的单次耗时及上下文分布。追踪缺失时可用原版回放补齐。原始追踪指纹或调用计数不匹配则停止。
- `replay` 通过固定采集器的 `--research --capture --demand-lines` 对单卡原版执行独立回放。S2 行号决定分析范围，沿用 S0 请求、批次标记和 S2 窗口。程序实际启动前核对授权、冻结输入、GPU、端口及启动确认。按需会话名为 DEMAND_NSYS，不安装 LT 投影标记。
- 统计使用实际内核名、网格、线程块、批次类型和批量精确配对。Attention、KV Cache、GDN 或矩阵相关内核都必须实际出现在本次解码热点中。一个融合内核的耗时不能拆作各部分耗时。

## 旧任务手工补采

需要原任务环境、支持 sm_120 的 nvcc、原有 Nsight Systems 与模型权重。下列命令用执行器原来的 PAA_RUNS_ROOT 和站点 Python，先检查该路径确实指向任务。只适用于仓库内的 drivers/source-override-code 驱动。若使用定制驱动，先核对部署版本。确保留有另一份 Nsight 追踪及 SQLite 导出的空间。

```bash
set -eu
RUN="${PAA_RUNS_ROOT:?请使用执行器的任务根目录}/${PAA_RUN_ID:?请指定原实验的任务 ID}"
BIN="$PWD/drivers/source-override-code/bin"
test -f "$RUN/site.json"
PY=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["python"])' "$RUN/site.json")
"$PY" tools/lt_capture/collect.py --run "$RUN"
```

预检只核对输入并编译标记，不启动推理。确认原任务仍停在 S3，站点配置、原版 SGLang、启动参数和卡号都与本轮一致后，在同一个终端执行以下命令。按原驱动要求输入本次沿用冻结启动参数的真实确认原文。遇到已有启动确认或已存在的补采目录，请保留现场。

```bash
test ! -e "$RUN/launch-confirmation.json"
read -r -p '本次沿用冻结站点启动命令的确认原文：' CONFIRM
"$PY" "$BIN/run.py" launch-confirm --run "$RUN" --choice custom --user-response "$CONFIRM"
"$PY" tools/lt_capture/collect.py --run "$RUN" --capture
```

成功后查看 `S3/lt-capture/report.json` 和 `complete.json`，核对执行器输出，再用原任务的 MCP 恢复入口重新复核。仅部署代码或仅发 resume 不会启动补采。失败时请提供脱敏的命令错误及 `S3/lt-capture/LT_LAYER_NSYS/server.log` 末尾信息。请勿外发原始追踪、请求或环境配置。

## 结果如何理解

- `rows` 按模型层、投影、实际 M/N/K、图回放标记和签名编号记录次数与纳秒数。编号从 0 开始，对应候选的 signature-map.json。
- `total_ns` 是独立追踪扣除标记的 GPU 内核时间总和，包含非目标计算。它不是请求耗时。
- `matched_ns` 是能关联到解码批次的候选签名时间。`confirmed_ns` 只计入同进程、同设备流、边界完整、形状符合条件的部分，图节点还需属于同一次回放。`unmatched_ns` 是这些签名中未能确认的部分。缺少批次证据的内核不计入已确认时间。
- 这是对另一轮采样的观察。标记会带来开销，不能将结果直接覆盖原 S2 的 20.75%，也不能据此宣称加速。S3 仍须核实归属，S4–S7 保持原验收条件。
