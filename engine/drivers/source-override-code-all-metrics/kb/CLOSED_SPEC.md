# 已关闭方向标准（closed_spec_version 1.0）

知识库有三类条目：

| | 案例（case） | 方法（method） | 已关闭方向（closed） |
|---|---|---|---|
| 回答的问题 | 某个 kernel 或算子做过什么优化，结果如何 | 遇到某种现象，怎么找方向、怎么测量验收 | 哪个方向已经实测过、为什么不再做、什么情况下值得重新打开 |
| 标准 | `kb/SPEC.md` | `kb/METHOD_SPEC.md` | 本文件 |
| 存放 | `kb/entries/<id>/` | `kb/methods/<id>/` | `kb/closed/<id>/`（`closed.json` + `CLOSED.md` + `evidence/`） |
| 检索 | `kb.py lookup`（S3）、`kb.py search`（S4） | `kb.py methods` | `kb.py closed`（S3） |

已关闭方向是一个**弱约束**：S3 必须看到并回应，但不拦截。S3 认为条件变了，写明理由就可以重新打开，不需要先改知识库。它防止的是"不知道已经试过"，不是"不许再试"。

和案例里 `status: abandoned` 的区别：放弃的案例是一项具体实现（有代码），挂在它的 kernel 上；已关闭方向是一个**方向**的结论，可能没有代码（例如调度、确定性、负载形态），也可能覆盖多次尝试。一项具体实现做完失败了，提交案例即可；同一个方向的结论需要让以后的 S3 主动看到时，再写成已关闭方向，`related` 里引用相关案例。

## 1. 提交与评审

1. 新建分支，执行 `python3 bin/kb.py closed-new <id>`，生成 `kb/pending/<id>/`（`closed.json`、`CLOSED.md`、`evidence/`）。id 规则同案例：`YYYYMMDD-作者-简称`。
2. 填写，把原始结果放进 `evidence/`，执行 `python3 bin/kb.py validate kb/pending/<id>` 直到没有错误。
3. 提交 PR，只改 `kb/pending/<id>/`（需要时连同 `kb/vocab.json`）。
4. 评审通过后，评审人执行 `python3 bin/kb.py accept <id> --reviewer <姓名>`，移到 `kb/closed/<id>/`，写入 `kb/closed-index.jsonl`。收录时 `status` 必须是 `closed`。
5. 收录后改内容（例如补一个重新打开的条件），走 PR，评审人执行 `kb.py amend <id> --reviewer <姓名> --reason <理由>` 记录。
6. 某次 run 证明这个方向现在值得做了，评审人执行 `kb.py reopen <id> --reviewer <姓名> --reason <哪个条件成立了、哪次 run 的数字>`。状态变成 `reopened` 后，`kb.py closed` 不再列出它；新的结果按案例提交。

`kb/pending/` 和案例、方法共用；有 `closed.json` 的目录是已关闭方向，同一个包里不能同时有 `entry.json`、`method.json`、`closed.json` 中的两个。

## 2. `closed.json` 字段

完整约束见 `kb/schema/closed.schema.json`。

| 字段 | 必填 | 含义 |
|---|---|---|
| `kind` | 是 | 固定 `"closed"` |
| `closed_spec_version` | 是 | 固定 `"1.0"` |
| `id`、`title`、`author`、`date` | 是 | 同案例；`date` 等于 id 的日期部分 |
| `status` | 是 | `closed` / `reopened`；`reopened` 只能由 `kb.py reopen` 设置 |
| `direction` | 是 | `{"op", "kernels", "phase", "m_ranges", "approach"}`。`kernels` 写受影响 kernel 的完整名，检索按 kernel 家族匹配（SPEC 第 9 节）；方向和具体 kernel 无关（调度、运行时、负载）时留空数组，每次 S3 都会列出。`approach` 写到别人能判断"新想法是不是同一个方向" |
| `environment` | 是 | 关闭时测过的环境：`hardware`（`gpu`、`arch`）、`framework`（`name`、`version`、`base`）、`models`、`tested`（同案例 SPEC 第 5.2 节，取值来自 `kb/vocab.json`）、`switches`（相关开关及取值）、`workload`（负载） |
| `measurements` | 是 | **至少一项实测数字**：`{"metric", "workload", "unit"?, "source"}`，再加 `speedup`、`change_pct`（百分比，正值表示数值变大），或同时写 `baseline` 和 `candidate`。`source` 指向包内 `evidence/` 的原始文件 |
| `reason` | 是 | 为什么关闭，引用上面的数字 |
| `reopen_when` | 是 | **至少一条**重新打开的条件：出现什么情况应当重新评估（换 GPU、换模型、框架版本、负载形态、业务要求） |
| `related` | 是 | 相关的案例、方法或其他已关闭方向 id，可以为空；`kb.py validate` 检查 id 存在 |
| `history` | 是 | `kb.py reopen` 追加的记录，新条目写 `[]` |
| `unknown` | 是 | 没记录的环境项及原因，规则同案例：`tested.kv_dtype`、`tested.quant` 为 `null` 或 `tested.model_arch` 为空时必须写 |

## 3. `CLOSED.md` 章节

必须按顺序包含以下 6 个二级标题，标题文字照抄：

```
## 1. 关闭的方向
## 2. 测过的环境
## 3. 实测数字
## 4. 关闭理由
## 5. 重新打开的条件
## 6. 证据来源
```

数字和 `measurements` 一致；校验在正文里找不到某个数值时给警告。

## 4. 规则

1. **关闭要有实测数字。** 没测过、只凭判断"应该没用"的方向不收。数字从原始文件复制，原始文件放进 `evidence/`（原始报告、JSON 原样复制，不改写）。
2. **必须写重新打开的条件。** 结论只在当时的环境下成立，条件要具体到能判断"现在是否成立"。
3. **记录测过的环境。** 换了 GPU、框架、模型或负载，`kb.py closed` 会把差异列出来，S3 据此判断结论是否还适用。
4. 不写内部代号，用描述性名称。

## 5. S3 怎么用

```bash
python3 bin/kb.py closed --kernels $RUNS/<run>/S2/kernels.csv --site $RUNS/<run>/site.json --model-arch <模型结构> --out $RUNS/<run>/S3/closed.json
```

- 列出的行：`status` 为 `closed`、且 `direction.kernels` 和 S2 中占比 ≥1% 的某个 kernel 属于同一家族的方向；`kernels` 为空的方向总是列出。已收录（`kb/closed/`）和待评审（`kb/pending/`）的都列。
- 每行带 `matched_kernels`（命中的 kernel、占比、匹配程度）和 `applicability`：同环境，或未在此环境测过（列出环境差异）。
- 每行必须在 `response` 里回应：
  - 不做：`{"action": "avoided", "reason": "<为什么本 run 结论仍然成立>"}`；
  - 重新打开：`{"action": "reopened", "reason": "<哪个重新打开的条件成立了，或为什么当时的数字不适用于本 run>", "candidates": ["<接手的候选 id>"]}`。
- `run.py done S3` 校验：文件来自本 run 的 `S2/kernels.csv` 和 `site.json`，没有漏掉应列出的已收录方向，每行回应合法、理由非空、`reopened` 带候选 id。**不校验理由是否成立**，那是 Agent 和用户的判断。
- 重新打开的候选照常走 S4～S6。有收益时，S7 后提交案例，并提议评审人用 `kb.py reopen` 更新这个方向。

## 6. 版本

| 版本 | 变化 |
|---|---|
| 1.0 | 初版（2026-11-19，借鉴 SpecPilot 附录 F 的"已关闭方向"，扩展为知识库条目） |
