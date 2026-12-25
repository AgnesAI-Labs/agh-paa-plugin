# 自动开发和验证候选补丁

<!-- 新增：面向部署和实验维护人员的使用说明。 -->

## 什么时候启动

<!-- 修改：新任务只走本轮 AI 研究，旧任务保留原来的流程。 -->
控制台、/v1/paa/runs 和 /v1/tasks 新建的任务会写入 candidate_policy=research_only。S2 和 S3 初筛完成后，程序请 AI 根据原版实测热点写新补丁。即使有现成的补丁，也不会加载、移植或和它做对比。AI 不可用或找不到可靠方案时保留原版并暂停。已有实验按创建时的规则继续。

服务需要正确配置 `PAA_RUNS_ROOT`、`PAA_RUN_DIR`、`PAA_DRIVER` 和站点配置。OpenCode 需要能调用 `deepseek/deepseek-flash`，用 `PAA_OPENCODE_BIN` 指定可执行文件或放入 PATH。凭据由部署环境提供。请同时部署 `.opencode/agents/paa-dev.md` 和 `docs/paa-development.md`。

同机模式默认启用，设 `PAA_AUTO_DEVELOP=0` 可关闭。通过 `PAA_SSH_TARGET` 跨机操作或使用 Windows 时，不会在 API 主机生成和执行候选。发布后，已停在 S3 的任务仍需在控制台点击继续。只查看进度不会触发开发。

## 运行边界

<!-- 修改：公开资料用于分析，是否额外回放由创建时的授权决定。 -->
### 从热点到草稿

1. 从本轮 S2 测量中找出慢的操作，查找公开知识库中相关的经验。AI 必须先读公开参考，再对照模型和源码写草稿。没有匹配经验也可以研究实测热点。
<!-- 修改：区分已授权一次的旧任务和允许按需多次补采的新任务。 -->
2. 新版控制台勾选自动补采即允许本次实验多次按需上卡，取消勾选不额外占卡。调用 /v1/paa/runs 或 /v1/tasks 时，按需补采须一起提交 `"auto_capture": true` 和 `"capture_policy": "on_demand"`。只传前者仍沿用一次投影补采。旧实验及已排队的旧任务不扩大授权。
3. 已有的逐层投影补采仍适用于单卡 SM120、BF16、Qwen3.5 的 4096/12288 维投影，解码热点达到初筛下限时触发一次。投影数据仍在 S3/development/projections.json。按需补采则面向单卡且有 NVTX 批次记录的本次 S2 前 100 个解码热点，在 S3 开发、修复中按具体行号申请。能从已有追踪计算的耗时分布优先离线计算。原始追踪未保留或确实需要独立复测时，按本轮原版、请求、窗口、显卡及端口上卡回放。每次回放执行完整的冻结负载，行号指定的是要分析的运算。
   已有同模式同一行的合格结果会复用。每次请求可以包含多行，只补未覆盖部分。结果在 S3/development/captures.json，报告和完成标记按需求分别保存在 S3/demand/ 下，复核和登记时核对。中断或资料损坏会保留现场，不自动覆盖。补采不扣开发次数，连续重复申请已经提供的数据会暂停。补采不能证明已经提速。
4. 新实验最多提交三版草稿检查。写作中断、主动报告证据不足、连续无进展暂停都不会消耗次数。进入检查就计入一版，检查失败也不退还。续跑不重置次数，更新前已编号的历史记录保持原样。没有完成实测和验收的补丁不得交付。公开参考和本轮开发记录都不会自动写入团队知识库。

### 执行和验证

- 开发会话通过文件工具读取筛选结果、模型结构摘要和冻结版本的部分 SGLang 源码。它只能在草稿目录编辑，不能调用命令。独立复核会话读取待审代码和证据。确认这些材料允许发给所配置的模型服务后再启用。
- Python 静态检查与进程环境过滤不能代替系统级隔离。请用独立低权限运行环境，避免让生成的代码接触控制面凭据。模型和共享源码应只读挂载。
<!-- 修改：说明单次开发、GPU 测试和草稿检查的独立规则。 -->
- AI 单次开发不设固定总时长。首次成功读取工作区文件的新位置或草稿出现新内容会重新计时。连续 10 分钟没有这些进展就暂停，未完成的草稿留在本次开发目录的 pending-* 下。重复读取同一位置、反复写入相同内容或只有日志输出都不会续时。任务本身的时间预算仍生效。
- S3 复核通过后，先在任务原有 GPU 锁下运行独立的真实权重微基准。单次最多 30 分钟，超时保留候选和日志，续跑时重新复核并测试。此时限不影响补采和正式 S4。
- 缺文件、脚本错误或开发测试数值失败时，把原因交给开发角色修复。静态检查发现同一文件多处禁用调用时，反馈文件名、行号和规则。首版也计入最多 3 次的预算。改过的候选必须重新复核。证据不足、显卡忙、任务暂停或正式验收失败时不会自动改门槛。
- S4 按原实验配置测量真实层、数值和服务命中。新内核或修改内核还需要独立的 `compute-sanitizer` 访存检查。S5 性能和 S6 质量通过后才允许交付。
- S7 校验封存文件后生成运行时补丁包。它包含补丁、清单和使用说明。独立 SGLang 源码集成与复测需要另外完成。知识草稿保留在实验目录，未经审核不写回共享知识库。

## 如何核对

控制台展示当前步骤、轮次、候选和停止原因。可在任务目录的 `S3/development` 查看进度、事件、各轮草稿和开发测试记录。S3 登记后以 `S3/agent-candidate-review.json` 及其固定的清单为准。S7 产物位于对应候选的 `S7-delivery` 目录。

在仓库根目录执行以下测试即可检查开发、审核、实测结果判定、交付和控制台逻辑。测试使用临时目录和样例数据，不会启动正式实验。

```sh
python -m pytest -q tests/test_demand_flow.py tests/test_demand_collect.py tests/test_demand_evidence.py tests/test_capture_metrics.py tests/test_research_flow.py tests/test_research_creation.py tests/test_research_collect.py tests/test_kb_priority.py tests/test_profile_hotspots.py tests/test_development.py tests/test_dev_budget.py tests/test_dev_idle.py tests/test_dev_probe_timeout.py tests/test_dev_diagnostics.py tests/test_dev_s4.py tests/test_dev_delivery.py tests/test_dev_console.py
```
