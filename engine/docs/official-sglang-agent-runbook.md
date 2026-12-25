# PAA 官方 SGLang 实验操作手册

从仓库根目录执行以下命令。部署方式和外部依赖见[部署说明](../deploy/README.md)。控制台的“提交任务”会启动真实实验，单独启动 API、检查环境和生成评测输入都不会提交任务。

## 1. 先判断要做什么

- **接手已有任务**时，直接按第 4 节核对运行状态。保留原实验的代码、路径、题库、配置和哈希。
- **使用已核验的参考实验新建任务**时，先确认参考资料齐全，再按第 3 节预检。已有评测文件时可跳过第 2 节。
- **为新环境重建评测输入**时，按第 2 节生成独立副本。生成文件只是准备评测资料，仍需核验站点配置和 S0 参考实验。

## 2. 准备 Qwen3.5-9B 的 GSM8K 评测文件

[生成脚本](../benchmarks/gsm8k/build_inputs.py)使用本地分词器，依赖已安装的 Transformers。原始题库和模型需单独挂载。将下面三项替换为本机路径。输出目录应在仓库外，与原始题库和旧实验分开。

~~~bash
python3 benchmarks/gsm8k/build_inputs.py \
  --src /datasets/gsm8k-source \
  --model /models/Qwen3.5-9B \
  --out /datasets/gsm8k-new
~~~

| 位置 | 必须准备的内容 |
| --- | --- |
| `--src` | `full-tasks.json` 是按原顺序排列的 1,319 道题。每项有字符串 `question` 和完整的 `answer`，保留推理过程和最终的 `#### 数值`。同目录的 `plan.json` 必须包含原协议的 `prompt_suffix` 字符串 |
| `--model` | 与目标模型一致的本地分词器文件和生产模板 `chat_template.jinja` |
| `--out` | 生成 `full-inputs.json`、`full-tasks.json`、`grading.py` 和 `provenance.json`。同名文件已存在时停止，避免覆盖 |

脚本按题序编码，关闭思考模式并保留生成提示。默认模板和生产模板编码不同则使用生产模板。每题为生成预留 512 个 token，同时检查 131,072 的上下文上限和原协议的 4,096 窗口。换分词器或模板后要重新核验输入，不能直接假定 9B 输入适用于其他模型。

在**新站点**的 `quality` 中核对下面四项。路径使用运行机器能读取的绝对路径。

| 配置字段 | 取值 |
| --- | --- |
| `inputs` | 输出目录中的 `full-inputs.json` |
| `tasks` | 输出目录中的 `full-tasks.json`，与输入行数和顺序一致 |
| `grader` | 输出目录中的 `grading.py`。注意[配置示例](../config/site.example.json)中的 `grader.py` 只是占位名 |
| `input_sha256` | `provenance.json` 中的 `input_sha256`，应等于 `full-inputs.json` 的 SHA-256 |

~~~bash
cd /datasets/gsm8k-new
sha256sum full-inputs.json full-tasks.json grading.py
cd -
~~~

[评分脚本](../benchmarks/gsm8k/grading.py)取最后一个能匹配的 `####` 数值，去掉千位逗号并规范化十进制表示。没有匹配项时返回 `None`。参考答案必须能提取数值。评测驱动分别调用 `grade()` 处理模型输出和参考答案，数值匹配且输出未截断才计为正确。

冻结后，S0 会核对原始路径和文件哈希。不得通过更改参考实验记录来接受新文件。题库、生成结果、实际路径和凭据留在部署环境中。

## 3. 启动服务并预检

1. 按[环境变量示例](../config/runtime.env.example)在仓库外配置运行环境。`PAA_RUN_DIR` 指向已经封存 S0 的参考实验，`PAA_RUNS_ROOT` 指向可写的任务根目录，`PAA_SITE_CONFIG` 指向已核验的站点模板。`PAA_DRIVER` 使用常规驱动的 `bin/run.py`，两套驱动保持同级。
2. 核对[官方 SGLang 固定版本](../config/sglang.lock.json)与参考实验一致。原版源码保持干净，候选改动使用独立目录。检查 OpenCode、模型服务凭据和 Nsight Systems 已配置。不要把密钥写入版本库。
3. 在一个终端运行 `bash deploy/start.sh`。另开终端执行下面的只读检查。以下示例使用本机默认端口和 9B 单卡。

~~~bash
curl -fsS http://127.0.0.1:8000/v1/health
curl -fsS http://127.0.0.1:8000/v1/gpus
curl -fsS http://127.0.0.1:8000/v1/models
curl -fsSG http://127.0.0.1:8000/v1/paa/runs/preflight \
  --data-urlencode 'model=Qwen/Qwen3.5-9B' \
  --data-urlencode 'gpu_num=1'
~~~

在[控制台](http://127.0.0.1:8000/console/)点击“新建任务”，选择模型并填写卡数。确认预检结果、显存和候选兼容提示，再按获准的范围提交。需要只测到某一阶段时使用单阶段入口，避免触发全流程自动推进。预检通过仅说明满足启动条件，模型是否能实际加载要看 S0。

## 4. 接手、暂停和恢复

1. 先看任务目录中的 `state.json`、`site.json`、`sglang-source.json`，再查 `GET /v1/paa/runs/{run_id}` 和 `GET /v1/paa/runs/{run_id}/report`。核对 `completed_stages`、`next_stage`、`required_action`。
2. 比较 `site.json` 的 SHA-256 和 `state.json` 中的 `site_sha256`。核对 SGLang 提交、工作区状态、分配的 GPU、阶段进程及锁。已有进程在测量时只观察，不重复启动。
3. 暂停前看清当前阶段的提示。恢复前核对原配置和设备，保留中断记录。遇到 `needs_human` 时按第 5 节复核证据，再通过对应入口登记决定。
4. 记录操作者、授权范围、输入文件与哈希、实测指标、门槛、结论和下一步。仅在确实得到授权时标注“代理依据用户授权作出”。旧实验的单次授权和门槛例外不自动延续。

## 5. 各阶段验收

| 阶段 | 检查内容 | 通过后 |
| --- | --- | --- |
| S0 启动和冒烟 | 冻结配置及官方源码，核对 `S0/smoke.json` 的 41 个请求，零错误且输出长度符合预期 | 登记 S0 |
| S1 基线 | 核对 `S1/aa.json`、`S1/quality_aa.json` 和原始结果，性能轮数及逐题记录齐全，无中止和请求错误，`s_gate <= site.gates.aa_max_sd` | 用当前 `aa.json` 的 SHA-256 提交复核并登记 S1 |
| S2 性能分析 | 核对 `S2/breakdown.json`、`S2/kernels.csv`，`coverage_pass` 为真，覆盖率在 95% 到 100% 之间 | 确认 S2 已登记 |
| S3 候选筛选 | 以本次 S2 热点、`S3/api-screening/`、知识库、方法与已关闭方向为依据，核对生产调用、形状、数值和整机收益上限 | 核对 `candidates.md`、`kb-lookup.json`、`methods.json`、`closed.json` 后登记 |
| S4 实现 | 候选来自本次 S3，清单与补丁、签名映射和固定版本一致，微基准、数值、冒烟、命中份额达到冻结门槛 | 进入 S5 |
| S5 性能对比 | 按同一冻结负载复核 A/B、成对统计、机制追踪、错误和中断记录，按原门槛判断 | 通过后进入 S6 |
| S6 质量验收 | 核对封存集、长上下文探针、使用次数和质量报告 | 进入 S7 |
| S7 报告与交付 | 报告引用本次候选的真实证据，确认 S5 和 S6 均通过 | 将补丁应用到独立交付源码，验证启动、推理、性能与质量 |

## 6. 候选源码与停止条件

按本次 S2 和 S3 的生产命中、可重复收益、热点占比、回退成本和数值证据排序。旧分支结果只作参考。换候选前按正式流程关闭上一项，没有合适候选就记录原因并停止。归档知识库的核验方法见[驱动说明](../drivers/README.md)。

当前 9B 的 `LT_SMALL_DENSE` 在 S4 需要一份与原版同级的独立候选源码。仅在选择该候选且与[候选清单](../delivery/candidates.json)匹配时使用下面的示例。从仓库根目录执行，将 `BASE` 替换为已核验的原版目录，目标目录必须尚不存在。命令只对新检出的副本应用补丁。

~~~bash
(
  set -eu
  BASE=/opt/paa/sglang
  TARGET="$(dirname "$BASE")/sglang-official-v0.5.22-lt-dense-decode-budget"
  PATCH="$PWD/delivery/official-v0522-lt-dense-decode-budget/lt-small-dense.patch"
  REV=baa9befa381511cd4d56f83980951e5a45fffc6d
  test "$(git -C "$BASE" rev-parse HEAD)" = "$REV"
  test -z "$(git -C "$BASE" status --porcelain)"
  test ! -e "$TARGET"
  git clone --no-checkout "$BASE" "$TARGET"
  git -C "$TARGET" checkout --detach "$REV"
  git -C "$TARGET" apply --check "$PATCH"
  git -C "$TARGET" apply "$PATCH"
)
~~~

保留补丁应用后的工作区状态，不要将候选改动提交或暂存。核对[补丁清单](../delivery/official-v0522-lt-dense-decode-budget/manifest.json)中的文件哈希和 `candidate_source.dirty_sha256`。S4 会复查提交和指纹。该补丁含原生动态库，使用前还需核对目标环境。不同模型、量化类型或卡数不能直接套用旧补丁。

发现证据缺失、哈希变化、阶段状态冲突、指标未通过或性能机制不清时，保留现场，停止推进。检查阶段的 `api-status.json`、`api-worker.log` 和实际产物后再决定是否重试。不得放宽门槛、重写旧证据或混入额外样本来制造通过。S5 或 S6 未通过时不交付补丁。
