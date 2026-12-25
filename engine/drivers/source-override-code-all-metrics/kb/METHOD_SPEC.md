# 方法知识条目标准（method_spec_version 1.0）

知识库分两类：

| | 案例知识（case） | 方法知识（method） |
|---|---|---|
| 回答的问题 | 这个 kernel 或算子以前做过什么，结果如何 | 遇到某种现象时，该怎么找优化方向；或者怎么测量、怎么验收才不出错 |
| 最小单元 | 一项具体优化，有代码、数据和生效条件 | 一条可执行的方法：现象 → 检查步骤 → 产出 |
| 标准 | `kb/SPEC.md` | 本文件 |
| 存放 | `kb/entries/<id>/`（`entry.json` + `KNOWLEDGE.md`） | `kb/methods/<id>/`（`method.json` + `METHOD.md`） |
| 检索 | `kb.py lookup`（S3）、`kb.py search`（S4） | `kb.py methods --stage <阶段>` |

实测过、决定不再做的方向另有第三类“已关闭方向”，标准见 `kb/CLOSED_SPEC.md`。

方法只收有案例支撑的经验，不收泛泛之谈。找到优化方向的方法、测量和验收的教训都可以写成方法，用 `stages` 区分用在哪个阶段。

## 1. 提交与评审

1. 新建分支，执行 `python3 bin/kb.py method-new <id>`，生成 `kb/pending/<id>/`（`method.json` + `METHOD.md`）。`id` 规则同案例：`YYYYMMDD-作者-简称`。
2. 填写后执行 `python3 bin/kb.py validate kb/pending/<id>`，直到没有错误。
3. 提交 PR，只改 `kb/pending/<id>/`（需要时连同 `kb/vocab.json`）。
4. 评审通过后，评审人执行 `python3 bin/kb.py accept <id> --reviewer <姓名>`，把包移到 `kb/methods/<id>/`，写入 `kb/methods-index.jsonl`。新方法收录时只能是 `proposed`。
5. 以后每次改状态都由评审人执行 `kb.py promote`，同样走 PR（见第 4 节）。

`pending` 和案例共用；有 `method.json` 的目录是方法，有 `entry.json` 的是案例，两者不能在同一个包里。

## 2. `method.json` 字段

完整约束见 `kb/schema/method.schema.json`。

| 字段 | 必填 | 含义 |
|---|---|---|
| `kind` | 是 | 固定 `"method"` |
| `method_spec_version` | 是 | 固定 `"1.0"` |
| `id`、`title`、`author`、`date` | 是 | 同案例；`date` 等于 id 的日期部分 |
| `status` | 是 | `proposed` / `validated` / `adopted` / `retired`，见第 4 节；只能通过 `accept` 和 `promote` 设置 |
| `stages` | 是 | 用在哪些阶段：`S2`～`S6`，可多项。找优化方向的方法一般是 `S3`；测量和验收的教训写 `S4`、`S5`、`S6` |
| `phase` | 否 | 关注的批类型：`prefill`、`decode`、`verify`、`draft`、`other` |
| `applies_when` | 是 | 适用条件，结构和维度与案例的 `constraints` 相同（SPEC 第 5.3 节）：`requires`、`excludes`、`reason`，取值来自 `kb/vocab.json`。对所有环境都适用时 `requires`、`excludes` 留空，`reason` 写"无前提"及理由 |
| `signals` | 是 | 在哪个产物里看到什么：`{"artifact", "look_for", "threshold"}`，`threshold` 可省 |
| `procedure` | 是 | 检查步骤，要细到能直接执行：写出命令或工具、读哪些文件、产出什么 |
| `produces` | 是 | 能产出什么：`dispatch`、`modify_kernel`、`new_kernel`、`fusion`、`precision`、`runtime`、`no_go`（"不做"的结论）、`measurement_rule`、`acceptance_rule` |
| `pitfalls` | 是 | 误判与局限，可以为空数组 |
| `evidence` | 是 | 至少一条：`{"role", "case_id", "report", "note"}`，见第 3 节 |
| `related` | 否 | 相关的案例或方法 id |
| `adopted_in` | 否 | `adopted` 时必填：规则写进了 STAGES/GATES 的哪一处 |
| `retired_reason` | 否 | `retired` 时必填 |
| `history` | 是 | 状态变化记录，由 `kb.py promote` 追加，不手写 |
| `unknown` | 是 | 没验证过的内容及原因，例如 `{"validation": "还没有 found 案例"}` |

## 3. 证据

每条证据说明方法在一个案例里起了什么作用：

| `role` | 含义 |
|---|---|
| `found` | 方法找到了这个优化方向（或拦住了一个错误的测量/验收） |
| `missed` | 本该由方法找到，但当时没用、没找到，事后才发现 |
| `false_positive` | 方法指出了方向，结果没有收益或被否定 |

- `case_id` 写知识库里的案例 id（`kb/entries` 或 `kb/pending`），`kb.py validate` 会检查它存在。案例还没成包时写 `null`，在 `report` 里写报告路径或链接。两者至少写一个。
- 漏报和误报与成功案例同样记录。
- 案例的 `entry.json` 可以选填 `discovered_by: [方法 id]`，表示这个优化是用哪些方法发现的。`run.py kb-draft` 从 S3 的 `methods.json` 自动填写（见第 5 节）。
- 方法的找到、漏报、误报次数由 `kb.py methods` 从方法的 `evidence` 和已收录案例的 `discovered_by` 汇总，同一个案例只计一次，不手填。

## 4. 状态

| 状态 | 含义 | 怎么到这个状态 |
|---|---|---|
| `proposed` | 有案例支撑，还没在新的 run 上验证 | 评审人 `kb.py accept` |
| `validated` | 至少一条 `role=found` 且有 `case_id` 的证据 | 评审人 `kb.py promote <id> --to validated --reviewer <姓名> --reason <依据>` |
| `adopted` | 规则已写进 STAGES 或 GATES | 先把规则写进 STAGES/GATES，再 `promote --to adopted --adopted-in <位置>` |
| `retired` | 不再使用 | 任何状态都可以 `promote --to retired --reason <原因>` |

- 只能 `proposed → validated → adopted`，不能跳级；任何状态都可以退役。
- 规则只有一个权威出处：方法升为 `adopted` 后，执行细节以 STAGES/GATES 为准，方法条目只保留证据和局限。
- `promote` 改写 `method.json`，在 `kb/methods-index.jsonl` 追加一行新的 `package_sha256`。`kb.py index --check` 以每个方法的最后一行为准，未记录的改动会被查出来。
- 已收录的方法也可以改内容（最常见的是补一条 `missed` 或 `false_positive` 证据、补误判）：在 PR 里改 `kb/methods/<id>/`，评审通过后评审人执行 `python3 bin/kb.py amend <id> --reviewer <姓名> --reason <改了什么>`。`amend` 重新校验并追加一行索引，不能借它改状态。

## 5. 各阶段怎么用

- **S3（强制回应，不强制执行）**：`kb.py methods --stage S3 --site <run>/site.json --out <run>/S3/methods.json` 列出全部未退役的 S3 方法，并对照本 run 的环境标出适用性（适用 / 不适用 / 无法核对）。每一行都要在 `response` 里回应：
  - 执行了：`{"action": "executed", "result": "<结果>", "candidates": ["<由它发现的候选 id>"]}`；
  - 没执行：`{"action": "skipped", "reason": "<理由>"}`。违反适用条件的行，工具已预填 `skipped`；条件写错时可以改成执行。
  `run.py done S3` 校验每一行都有回应、没有删行、文件由本 run 的 `site.json` 生成。是否执行由 Agent 判断，`validated` 也不强制执行；要强制执行的规则写进 STAGES，状态升为 `adopted`。
- **S4、S5、S6（供参考）**：`kb.py methods --stage S5 --site <run>/site.json` 列出测量和验收方法，开始前读一遍。不写回应文件，`run.py` 不校验。
- 默认只列已收录的方法；加 `--pending` 同时列出待评审的方法，S3 用了 `--pending` 时 `run.py` 也按同样的范围核对。

## 6. `METHOD.md` 章节

必须按顺序包含以下 6 个二级标题，标题文字照抄：

```
## 1. 适用情境
## 2. 现象与信号
## 3. 检查步骤
## 4. 产出
## 5. 误判与局限
## 6. 案例证据
```

第 6 节逐条说明 `evidence` 里的案例，并写出 `case_id`（校验会对没提到的 id 给警告）。用中文平实地写，不贴代码。

## 7. 校验

`python3 bin/kb.py validate`（检查全部 pending，包括案例和方法）或 `python3 kb/tools/kb_validate.py <包目录>`（只依赖标准库，不检查 `case_id` 是否存在）。

- 错误：字段缺失或取值不合法、适用条件取值不在词表里、缺少依据、证据没有 `case_id` 也没有 `report`、`case_id` 不在知识库里、状态与证据或 `history` 不符、占位符未替换、章节缺失。
- 警告：`METHOD.md` 第 6 节没有提到某个证据案例。
