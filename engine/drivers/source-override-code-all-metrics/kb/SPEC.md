# 推理优化知识包标准（spec_version 1.1）

本标准规定同事用 Codex 或 Claude Code 做完一项推理优化后，如何输出一个**知识包**。知识包通过校验后直接进入本仓库的知识库，供方案A v4 的 S3 筛选和 S4 开发检索。

做完的、没做成的、已放弃的优化都要提交。失败的方案能避免别人重复试错，价值不低于成功的方案。

本文件规定**案例知识**（一项具体优化）。怎么找优化方向、怎么测量和验收的经验是**方法知识**，标准见 `kb/METHOD_SPEC.md`。实测过、决定不再做的方向是**已关闭方向**，标准见 `kb/CLOSED_SPEC.md`。

## 1. 提交流程

1. 在本仓库新建分支，执行 `python3 bin/kb.py new <id>`，生成 `kb/pending/<id>/` 骨架。
2. 按本标准填写知识包。
3. 执行 `python3 bin/kb.py validate kb/pending/<id>`，直到没有错误。警告要么消除，要么在 PR 描述里说明原因。评审人在有框架源码的机器上再加 `--tree <源码树>` 做套用核对（第 3 节）。
4. 提交 PR，只改 `kb/pending/<id>/`。
5. 评审通过后，评审人执行 `python3 bin/kb.py accept <id> --reviewer <姓名>`，把包移到 `kb/entries/<id>/` 并写入 `kb/index.jsonl`，随同一个 PR 合并。

Claude Code 用 `/kb-export`，Codex 用 `$kb-export`，可以自动完成第 1～3 步。没装技能时，把本文件交给 Agent 照做即可。

## 2. 目录结构

```
kb/pending/<id>/
  entry.json        机器读取的字段，知识库只读这个文件
  KNOWLEDGE.md      给人读的说明，固定 9 个章节
  code/             真实实现：patch 和新增文件的完整源码
  bench/            复现脚本和原始结果（json / csv / log / txt）
  evidence/         可选，其他小体积证据
```

- **id**：`YYYYMMDD-作者-简称`，只用小写字母、数字和连字符，例如 `20261105-zhangsan-bole-spec`。日期部分必须等于 `entry.json` 的 `date`，目录名必须等于 `id`。
- **自包含**：包里必须有完整代码，不能只写"见某仓库某提交"。读包的人不需要访问任何私有仓库。
- **大小**：整个包不超过 5 MiB。不放 trace、模型权重、编译产物（`.sqlite`、`.nsys-rep`、`.qdrep`、`.ncu-rep`、`.safetensors`、`.pt`、`.pth`、`.ckpt`、`.bin`、`.so`、`.o`）。这类文件放在包外，在 `external_files` 里记路径、sha256 和字节数。
- 不放符号链接、隐藏文件和 `__pycache__`。

## 3. 代码（`code/`）

- **改已有文件**：放 unified diff（`.patch` 或 `.diff`），可以一个文件一个 patch，也可以合成一个。**用 `git diff` 导出**（带 `diff --git` 和 `index <改前>..<改后>` 行），这样评审时能核对 patch 套到基线上是否逐字复现源系统的代码（见下文“套用核对”）；手写或去掉 index 行的 diff 只能核对“能套上”。`entry.json` 的 `code` 里写明 `applies_to`（被改文件在框架中的相对路径）和 `base_sha256`（被改文件**改之前**的 sha256）。一个 patch 改了多个文件时，`applies_to` 写主文件，其余写进 `KNOWLEDGE.md` 第 1 节。
- **新写的文件**：完整源码原样放进 `code/`，`kind` 写 `source`。
- 代码原样复制，不删注释、不改写、不只贴片段。
- 框架基线写在 `framework.base`：基于公开上游的写上游版本或 commit；基于私有分支的写"分支名@commit"。代码仍然要放进包里。
- **套用核对**（2026-11-18 起，借鉴 SpecPilot：条目套到原版上必须能逐字复现源系统代码）：`python3 bin/kb.py validate <包> --tree <含基线的 git 源码树>`。对每个 `patch`：按 diff 的 index 行（没有时按 `applies_to` 的 `base_sha256` 在该文件历史里找）还原改前文件，核对 `base_sha256`，在临时目录套用，再核对套用结果的 blob 等于 diff 记录的改后 blob。套不上、基线不符、结果不一致都是错误；源码树里没有基线、diff 没有 index 行是警告。

## 4. `entry.json` 字段

字段的完整约束见 `kb/schema/entry.schema.json`（1.0 为 `entry-1.0.schema.json`），下面是含义和取值。

| 字段 | 必填 | 含义 |
|---|---|---|
| `spec_version` | 是 | 固定 `"1.1"`（1.0 的旧包仍可校验，见第 11 节） |
| `id`、`title`、`author`、`date` | 是 | `date` 为 `YYYY-MM-DD` |
| `agent` | 是 | `{"tool": "codex" \| "claude-code" \| "other" \| "none", "model": "…"}`，`model` 可省略 |
| `status` | 是 | `production` 生产在用；`merged_off` 已合入但默认关闭；`experimental` 实验中；`abandoned` 已放弃 |
| `category` | 是 | `dispatch` 调用与分发（复用已有 kernel、改选核或形状适配）；`new_kernel` 新算子实现；`fusion` 融合；`precision` 精度/量化；`runtime` 调度/运行时 |
| `framework` | 是 | `{"name", "version", "base"}` |
| `hardware` | 是 | `{"gpu", "arch"}`，可加 `count`、`tp`；`arch` 写 `sm120` 这样的计算能力，取值必须在词表里 |
| `models` | 是 | 测过的模型名列表，至少一个 |
| `target` | 是 | 见下表 |
| `tested` | 是 | 测过的环境中 `hardware`、`target` 之外的部分，见第 5 节 |
| `constraints` | 是 | 硬性前提：必须满足什么、什么情况下不适用，见第 5 节 |
| `tags` | 否 | 主题标签，只用于浏览和文本检索，不参与适用性判断；小写字母、数字、下划线，例如 `small_m`、`padding` |
| `discovered_by` | 否 | 发现这个优化方向用到的方法 id（`kb/METHOD_SPEC.md`），`kb.py validate` 检查 id 存在；v4 的自动草稿从 S3 的 `methods.json` 填写 |
| `switch` | 是 | `{"kind": "cli_flag" \| "env" \| "default_on" \| "code_path", "name", "default", "production"}`；`default` 是框架默认是否开启，`production` 是生产是否开启 |
| `requires`、`conflicts` | 否 | 依赖或冲突的其他开关、其他知识包 id |
| `code` | 是 | 至少一项，见第 3 节：`{"path": "code/…", "kind": "patch" \| "source", "applies_to", "base_sha256"}` |
| `correctness` | 是 | 对象或 `null`，见下文 |
| `performance` | 是 | 数组，可以为空，见下文 |
| `quality` | 是 | 对象或 `null`，见下文 |
| `evidence_level` | 是 | `A` / `B` / `C`，见第 7 节 |
| `v4_run` | A 级必填 | 复测所用的 v4 run 目录 |
| `limits` | 是 | 已知限制，字符串数组 |
| `abandoned` | 是 | 试过但放弃的方案：`{"approach", "result", "source"}`，`source` 可为 `null` |
| `reproduce` | 是 | 复现脚本在包内的路径，B 级至少一个 |
| `external_files` | 是 | 包外大文件：`{"path", "sha256", "bytes"}` |
| `unknown` | 是 | 没测过的内容及原因，例如 `{"quality": "没有做质量测试"}` |

`target`：

| 字段 | 必填 | 含义 |
|---|---|---|
| `op` | 是 | 算子或功能名，例如 `linear_attention_verify`、`in_proj_ba` |
| `kernels` | 是 | 受影响的 GPU kernel 完整名（nsys 的 demangledName 优先，其次 torch profiler 的名字），原样复制，不要自己删模板参数；拿不到就留空数组并写进 `unknown.kernels`。检索按 kernel 家族匹配，见第 9 节 |
| `layers` | 否 | 层名或模块路径 |
| `phase` | 是 | `prefill`、`decode`、`verify`、`draft`、`other` 中的若干项 |
| `m_ranges` | 是 | 生效的 M（token 行数）范围，`[[下限, 上限], …]`，闭区间；与 M 无关时写 `[]` 并写进 `unknown.m_ranges` |
| `shapes` | 否 | 其他维度，自由对象，例如 `{"N": 48, "K": 5120}` |
| `dtype` | 是 | 目标算子的 dtype，例如 `{"input": "bf16", "weight": "nvfp4", "accum": "fp32"}`；取值必须在词表里 |

`correctness`（没做时为 `null`，并写 `unknown.correctness`）：

```json
{"reference": "fp64", "metric": "max_rel_err", "baseline_err": 1.413e-3, "candidate_err": 1.413e-3, "source": "bench/correctness.json"}
```

`reference` 取值：`fp64`、`fp32`、`dequant_fp64`（量化值精确还原到 FP64）、`fp64_long`（长递推跑满序列）、`bitwise`（逐位一致）、`discrete`（比较离散选择结果）、`other`。参考结果自身的误差要比被测路径小两个数量级以上。`bitwise` 和 `discrete` 可以不写 `baseline_err`、`candidate_err`，但要有 `source`。

`performance` 每项：

```json
{"level": "op", "workload": "M=8，冷 L2，CUDA Graph", "metric": "latency", "unit": "us", "baseline": 25.4, "candidate": 9.1, "source": "bench/micro.json"}
{"level": "e2e", "workload": "并发 1，输入真实题目，输出 128 token", "metric": "e2e_latency", "speedup": 1.081, "pairs": 2, "source": "bench/e2e.json"}
```

- `level`：`op` 算子层、`step` 单步（一次 forward）、`e2e` 端到端。三层分开写，不能把算子层提速当成端到端提速。
- 每项要么有 `speedup`（大于 1 表示更快），要么同时有 `baseline` 和 `candidate`。
- `workload` 写清并发、输入输出长度、是否投机解码等，让读的人知道在什么条件下测的。

`quality`（没做时为 `null`，并写 `unknown.quality`）：

```json
{"benchmark": "GSM8K 1319 题", "metric": "accuracy", "baseline": 95.45, "candidate": 95.11, "delta_pp": -0.34, "ci95_low_pp": -0.76, "runs": 4, "source": "bench/quality.json"}
```

## 5. 环境：测过的环境与硬性前提

条目要分开记录两件事：**在什么环境下测过**，和**必须满足什么才能用**。在 sm120 上测过不代表只能用在 sm120；反过来，用了 sm120 专属指令的实现换到 sm90 就跑不起来。检索时两者分别对照（见第 9 节）。

### 5.1 词表

所有环境取值都来自受控词表 `kb/vocab.json`，校验脚本只接受表内的值。词表有 5 部分：`arch`、`dtype`、`quant`、`feature`、`model_arch`。**需要新取值时，在同一个 PR 里改词表，由评审把关**，不能自造写法（例如只能写 `fp8_e4m3`，不能写 `fp8`、`FP8`、`e4m3`）。

### 5.2 测过的环境

测过的环境 = `hardware`（GPU、`arch`）+ `target.dtype` + `tested`：

```json
"tested": {
  "kv_dtype": "fp8_e4m3",
  "quant": "nvfp4_block16",
  "features": ["cuda_graph", "radix_cache", "chunked_prefill", "tp"],
  "model_arch": ["hybrid", "gdn"]
}
```

- `kv_dtype`：KV 缓存 dtype；`quant`：权重量化方法；`features`：测试时**开着的全部**框架特性；`model_arch`：模型结构。
- 不知道的：`kv_dtype`、`quant` 写 `null`，`model_arch` 写 `[]`，并在 `unknown` 里写同名键和原因。
- `features` 要写全。少写一个特性，检索时就会被当成"测试时没开"。

### 5.3 硬性前提

```json
"constraints": {
  "requires": {"arch": ["sm120"], "weight_dtype": ["nvfp4"], "features": ["cuda_graph"]},
  "excludes": {"features": ["spec_decode:dflash"]},
  "reason": "依赖 M=16 的专用 GEMM 路径；开 DFLASH 后 verify 阶段的 M 不在补零范围内"
}
```

- 可用的维度：`arch`、`input_dtype`、`weight_dtype`、`kv_dtype`、`quant`、`features`、`model_arch`，取值都列成数组。
- 单值维度（arch、各 dtype、quant）：`requires` 表示必须是其中之一，`excludes` 表示不能是其中任何一个。
- 集合维度（features、model_arch）：`requires` 表示全部都要有，`excludes` 表示一个都不能有。
- `arch` 只能列举，不能写"≥ sm90"：sm120 的编号比 sm100 大，但没有 sm100 的 tcgen05 指令，编号大小不代表能力。
- **只写有依据的前提**，`reason` 写明依据。确实没有硬性前提，`requires`、`excludes` 留空，`reason` 写"无硬性前提"和理由；不清楚的，三项都留空并写 `unknown.constraints`。不能猜。
- 校验会检查测过的环境满足自己的硬性前提，不满足说明前提写错了。

## 6. 数字规则

1. **每个数字都要有原始文件。** `source` 指向包内 `bench/` 或 `evidence/` 里工具产出的文件，数值从文件里复制，不能手算后再填，也不能凭记忆填。可以四舍五入，至少保留 4 位有效数字。没有原始文件的数字不要写。
2. **缺项不能留空，也不能猜。** 没测的写进 `unknown`，说明原因。`correctness`、`quality` 为 `null`，或 `performance` 为空数组时，`unknown` 里必须有对应的键。
3. **`KNOWLEDGE.md` 里的数字要和 `entry.json` 一致。** 校验脚本会检查 `performance` 和 `quality` 的数值是否出现在正文里，找不到就给警告。
4. `source` 中的 `.json` 文件必须能解析。
5. **占位符必须替换。** 模板和自动草稿里的 `<待填写：…>` 出现在 `entry.json` 或 `KNOWLEDGE.md` 的任何位置，校验都会报错。

## 7. 证据等级

| 等级 | 条件 |
|---|---|
| A | 按方案A v4 的门槛复测过，`v4_run` 写明 run 目录 |
| B | 有可执行的复现脚本（`reproduce` 至少一个），且至少有一项正确性或性能数据 |
| C | 不满足 B，例如只有原始数据没有脚本，或者只有文字说明 |

只有端到端数据、没有微基准的包也收，按上表标 B 或 C。

## 8. `KNOWLEDGE.md` 章节

必须按顺序包含以下 9 个二级标题，标题文字照抄：

```
## 1. 做了什么
## 2. 为什么有效
## 3. 生效条件与不生效的情况
## 4. 正确性验证
## 5. 性能结果
## 6. 质量结果
## 7. 已放弃的方案
## 8. 已知限制与风险
## 9. 复现步骤
```

- 第 2 节写瓶颈和证据：瓶颈在哪、用什么指标或 profiling 看出来的。
- 第 3 节写哪些配置、形状、并发下生效，哪些下不生效；硬性前提的依据和 `constraints.reason` 一致。
- 第 5 节按算子、单步、端到端三层写。
- 没做的章节写"未做"和原因，不能删掉标题。
- 用中文平实地写。代码只放在 `code/`，正文不贴代码摘要。

## 9. 校验

`python3 bin/kb.py validate <包目录>`，或在任何地方运行 `python3 kb/tools/kb_validate.py <包目录>`（只依赖 Python 标准库）。

- 错误：字段缺失或取值不合法、环境取值不在词表里、硬性前提缺少依据或与测过的环境矛盾、占位符未替换、文件不存在、patch 格式不对、超大或禁止的文件、章节缺失、`unknown` 缺项、证据等级条件不满足。有错误时退出码为 1。
- 警告：正文里找不到 `entry.json` 的某个数值。加 `--strict` 时警告也算错误。

### 检索时怎么匹配 kernel 名

检索不要求 kernel 名逐字相同，而是先把名字规范成**家族名**再比较：

- 去掉返回类型、函数参数和数值模板参数（形状、tile、stage、开关），例如 `sglang::sm120_fp8_gemv_kernel<8192, 5120, 2, 1, 8>` 和 `<7168, 5120, 1, 1, 8>` 是同一家族；
- 去掉名字里的 tile 形状（`64x32x64`）、tile 之后的数字和 `align8` 这类后缀，例如 nvjet 的不同 tile 配置是同一家族；
- `cutlass::device_kernel`、`Kernel2`、`kernel` 这类通用外层名，从模板参数里取真正的 kernel 类型（例如 `MainloopSm120TmaWarpSpecializedBlockScaled`、`kda_sm120_fp8_skinny::Fp8Gemm`），类型不同就不是同一家族。

每个命中标一种匹配程度：

| 匹配 | 含义 |
|---|---|
| `exact` | 名字完全相同（不区分大小写） |
| `family` | 同一家族，形状或 tile 可能不同 |
| `prefix` | 一方是 nsys 截断的短名（`…_8...`），前缀对得上 |
| `generic` | 只有 `device_kernel` 这类通用外层名对得上，看不出是不是同一个 kernel。仍然列出，由 Agent 判断；S2 用完整名可以消除这种命中 |

### 检索时怎么用环境字段

`kb.py lookup --site <run>/site.json`（S3）和 `kb.py search --site …`（S4）从 run 的启动参数和 site 推出本 run 的环境（GPU 架构、KV dtype、量化方法、开着的特性；模型结构从 `stack.model.arch` 或 `--model-arch` 读取），给每个命中标一种适用性：

| 标注 | 含义 |
|---|---|
| 不适用 | 违反条目的硬性前提。**仍然列出**，因为前提本身可能写错，由 Agent 确认后写结论 |
| 前提未知 | 条目没记录硬性前提（如 1.0 的包），或本 run 缺少要核对的信息 |
| 未在此环境测过 | 满足硬性前提，但和条目测过的环境不同（列出差异），条目里的数字不能直接用 |
| 同环境 | 满足硬性前提，且测过的环境一致 |

## 10. 方案A v4 的自动草稿

v4 的候选不自动生成知识包。一轮优化有收益（S5 判定为 pass）且 S7 完成后，由用户确认是否生成；同意后执行 `run.py kb-draft`，在 `kb/pending/` 生成证据等级为 A 的草稿，规则见 `docs/STAGES.md` 的"知识包"一节。草稿能从证据里拿到的都已填好，拿不到的写成 `<待填写：…>`，由人补全后再按第 1 节走 PR。

## 11. 版本

标准升级时提高 `spec_version`。校验脚本同时支持所有已发布的版本，旧包不需要重写。

| 版本 | 变化 |
|---|---|
| 1.0 | 初版 |
| 1.1 | 增加 `tested`、`constraints`、`tags` 和受控词表 `kb/vocab.json`（2026-11-17）。1.0 的包按 1.0 的规则校验，检索时标为"前提未知" |
| 1.1 | 增加选填字段 `discovered_by`（2026-11-18，方法知识上线，旧包不受影响） |
