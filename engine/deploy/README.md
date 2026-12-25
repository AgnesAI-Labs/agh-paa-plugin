# 在 Linux 上启动 PAA

## 浏览控制台

在仓库根目录使用 Bash 和 Python 3.12。已有独立环境且依赖齐全时，只需执行最后一行。

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r requirements.txt
bash deploy/start.sh
```

打开 [控制台](http://127.0.0.1:8000/console/) 或 [接口文档](http://127.0.0.1:8000/docs)，用 [健康检查](http://127.0.0.1:8000/v1/health) 确认服务已启动。默认只监听本机，可用 `PAA_HOST` 和 `PAA_PORT` 调整。服务会初始化本地任务数据库，请为每个独立部署提供可写的 `data/` 目录。

启动脚本不会提交实验。未配置实验环境时可打开页面，任务列表会提示未配置，健康检查显示可用 GPU 为 0。

## 连接本机实验环境

按 [环境变量示例](../config/runtime.env.example) 在仓库外准备配置，启动前由调用方导出变量。脚本不会自动加载环境文件。凭据只通过部署环境注入。

| 变量 | 用途 |
| --- | --- |
| `PAA_SITE_CONFIG` | 已核验的站点模板绝对路径。仓库中的 `config/site.example.json` 仅展示结构，不能直接用于冻结校验。 |
| `PAA_RUN_DIR` | 已完成并封存 S0 的参考实验目录，保留原始记录。 |
| `PAA_RUNS_ROOT` | 可写的新实验根目录，放在仓库外。 |
| `PAA_DRIVER` | 正式驱动入口绝对路径。设置站点后，若未定义此变量，脚本使用仓库内的 `drivers/source-override-code/bin/run.py`。 |
| `PAA_OPENCODE_BIN` | 网页提交会启动自动推进，需要可执行的 OpenCode，也可通过 `PATH` 提供 `opencode`。另须配置可用的模型服务。 |
| `SCHEME_A_LOCK_DIR` | GPU 和端口锁目录。同机共享 GPU 的进程使用同一可写目录。 |

## 实验前核对

- 两套驱动保持同级目录，保留 Git 元数据，确保各自的 `bin/` 没有未提交的更改。推理环境还需 NVIDIA 驱动、CUDA、PyTorch、NumPy、Transformers、模型权重和分词器。S2 采集需要 Nsight Systems。
- [官方 SGLang 源码](https://github.com/sgl-project/sglang.git) 使用 `v0.5.22`，提交为 `baa9befa381511cd4d56f83980951e5a45fffc6d`。源码目录须干净，路径和提交须与参考实验的 `sglang-source.json` 一致。
- 参考目录须保留 `state.json`、`site.json`、`sglang-source.json` 以及 `S0/` 下的 `benchmark-selection.json`、`freeze.json`、`workload.json`、`workload-dev.json` 和 `probes.json`。GSM8K 的题目、任务和评分程序须在冻结记录指定的路径可读，并通过哈希校验。
- 站点模板的 SHA-256 须与参考配置一致或符合已核准的配对。迁移时若路径或文件发生变化，应重新核验参考环境，保留原始冻结记录。

配置完成后重新启动 API，通过 [GPU 清单](http://127.0.0.1:8000/v1/gpus) 和 [模型清单](http://127.0.0.1:8000/v1/models) 检查环境。点击控制台的“提交任务”会启动真实实验。
