# PAA 实验驱动

两套驱动并排存放，供 API 的 S0～S7 阶段使用。S5 和续跑逻辑按固定的同级目录名查找另一套驱动。部署时保留下表中的目录名和 Git 工作树。

| 路径 | 用途 |
| --- | --- |
| `source-override-code/bin/run.py` | 常规入口，环境变量 `PAA_DRIVER` 填此文件的绝对路径 |
| `source-override-code-all-metrics/bin/run.py` | 适用相应验收规则时，由 API 选择的另一套入口 |
| 两套目录下的 `bin/drive.py` | 组织测量、分析、验证和阶段推进 |
| 两套目录下的 `templates/` | 候选微基准、补丁及报告模板 |
| 两套目录下的 `kb/tools/kb_validate.py` | 供 `bin/kb.py` 导入的校验代码 |

## 运行前

- 在 Linux 上使用 Python 3.12 和 Git。保留完整仓库检出，运行时需要读取当前提交并确认各自的 `bin/` 没有未提交的改动。
- 按[项目说明](../README.md)配置站点、参考记录和实验输出位置。实验目录放在版本库之外。按需提供 `SCHEME_A_SITE` 或使用 `--site` 指定站点文件。若选择默认启动配置，还要在对应驱动的 `config/launch-defaults.json` 提供本机参数。
- 两套驱动均保留校验工具、词表、模板和规则。保留 `kb/tools/`、`kb/schema/` 和 `kb/vocab.json` 的相对位置。
- GPU 驱动、推理框架、模型、诊断工具和实际实验记录均须由运行环境提供。不要将原机的配置和凭据提交到 Git。
- 此处的文件来自两套正式驱动。移除了帮助信息中的个人目录和说明中的历史实验名称。新检出的 Git 提交标识与旧任务冻结时的标识不同，旧断点请保留原工作树。

<!-- 修改：两套驱动共用唯一的公开目录。 -->
## API 任务使用的外部知识库

两套驱动都只查 [公开目录](knowledge/kb/network/)。部署时将 `drivers/knowledge` 与两套驱动放在同一层。程序忽略外部指定的知识库路径。公开目录缺失、校验失败或混入其他库时停止筛选。旧版已完成初筛的任务可以查看性能统计，需要继续开发或复核时请新建任务。

外部经验来自 [Inference Techniques](https://inference-optimization.lxe.co/) 的 CC0-1.0 目录快照，共 905 条摘要、20 类。查询复用上游的分词和打分逻辑，仅在实验机离线执行。系统对每个占用 GPU 时间至少 1% 的热点取前三条，优先覆盖耗时最高的不同热点，去重后最多保留 8 条。每条均标注模型与硬件匹配情况。使用前须核对实际调用路径。

本轮线索保存在 `S3/api-screening/summary.json` 的 `supplemental` 中，供 S3 页面、复核和开发时的 `context/knowledge.json` 使用。外部条目只供参考，不能充当移植代码或测试结果。首次筛选失败时不会发布半份结果。更新离线目录时要同步核对元数据、目录指纹和版本，并回归验证历史任务。

## 知识库校验

在仓库根目录执行 `python3 -m pytest -q tests/test_knowledge_flow.py`。用临时任务检查两套驱动的外部检索、旧记录隔离、复核和引用校验，不启动 GPU。

## 检查入口

在仓库根目录执行以下命令查看帮助。它们不会启动 GPU 实验。

```sh
python3 drivers/source-override-code/bin/run.py --help
python3 drivers/source-override-code/bin/drive.py --help
python3 drivers/source-override-code-all-metrics/bin/run.py --help
python3 drivers/source-override-code-all-metrics/bin/drive.py --help
```
