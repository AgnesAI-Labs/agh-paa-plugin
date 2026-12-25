# 候选 `<id>`

复制本目录到 `$RUNS/<run>/cand/<id>/` 后填写。本文件就是 S3 `candidates.md` 里该候选的那一节，S4～S6 的结论也追加在这里。

## 1. 来源（S2 → S3）

- 热点：`S2/kernels.csv` 中的哪一行（kernel 名、批类型、bs、占比）。
- 筛查规则：1 形状悬崖 / 2 分发漏配 / 3 其他（说明）。
- 证据：微基准数据或源码位置（文件:行号）。

## 2. 目标与修改

| 项 | 填写 |
|---|---|
| 目标算子 | 层名、dtype、(N, K)、量化方法 |
| 触发条件 | M 范围、prefill/decode、哪些层 |
| 开发类型 `development_type` | `new_kernel` / `modify_kernel` / `dispatch`，定义见 `docs/STAGES.md` S4 |
| 分类依据 | 是否新增或修改 kernel 实现；复用哪个现有实现 |
| 修改方式 | 具体实现文件或调用点；混合改动列出额外验证项 |
| 开关 | 环境变量 `CAND_<ID>=1`，未设置时与原版一致 |
| 代码量 | 行数 |

## 3. 预估（S3 规则 3）

`可省时间 = 调用次数/步 × 省下的 µs/次 × 关键路径暴露比例 × 该批类型的时间占比`

| 调用次数/步 | 省 µs/次 | 暴露比例 | 批类型占比 | 预估端到端 |
|---|---|---|---|---|
| | | | | |

暴露比例的依据：主 stream 还是 alt_stream？与谁并行？

## 4. 数值契约

- 是否逐位一致：是 / 否。
- 不一致时的最大绝对差和来源，例如累加顺序。

## 5. S4 局部验证

按 `docs/STAGES.md` S4 中对应开发类型的专项要求填写；混合改动覆盖所有涉及类型。

- 分类依据 `type_reason`：实际改动与 S3 标注是否一致。
- 专项验证 `type_checks`：逐项记录检查内容、结果、证据路径；未完成项及原因。
- `micro.py` 结果：冷 L2 / 热 L2 下完整原路径与候选路径的中位数耗时，以及最大绝对差和是否逐位一致。`dispatch` 的补零、转换、拷贝、裁剪必须放在候选 callable 内计时。
- 参考误差：`reference_kind`、原路径与候选路径的误差、`err_ratio` 与结论（每个 M 的 eager/冷/热）。不通过不进入 S5。
- 启动命令确认：`launch-confirmation.json` 的确认时间与 `launch_sha256`。
- coverage：两个 rank × 全部触发形状 × eager/Graph 都已命中；补丁关闭时没有记录。
- 命中份额：`hit-share.json` 的命中/未命中调用数、命中份额、收益上界；未命中的形状及原因。
- 回退：触发边界及未触发输入走当前基线原路径的证据；服务冒烟错误数。

汇总到 `S4.json`：`development_type`、`type_reason`、`type_checks`、`micro_file`、`launch_confirmation_file`、`hit_share_file` 及上述公共验证结果。做不到的门槛在 `waivers` 写明理由，由用户决定。三类统一进入 S5/S6，不以局部提速或复用已有 kernel 代替端到端性能与质量验收。

## 6. S5 / S6 结论

原样抄写 `analysis_perf_ab.json` 和 `analysis_quality.json` 的判定词。质量如有下降，写在本节第一行。

**开关关闭检查（L17 第 5 点）**：`micro.py` 里实现 `candidate_off(*inputs)`，即开关关闭时的候选代码路径（`patch.py` 候选不设 `CAND_<ID>`；源码内开关设为 0）。脚本对每个 M 比较它与 `original` 是否逐位一致，结果写在输出的 `switch_off` 里；不一致退出码 2，`run.py done S4` 也会拒绝。
