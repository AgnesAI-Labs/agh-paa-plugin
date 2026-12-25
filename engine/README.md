# PAA 推理优化 API

本仓库包含 FastAPI 服务、网页控制台、任务推进器、候选输入、交付补丁及配套测试。控制台用于查看模型与显卡、提交任务和跟踪实验进度。

## 部署入口

请先阅读 [部署说明](deploy/README.md) 和 [驱动与知识库说明](drivers/README.md)。[站点示例](config/site.example.json) 和 [环境变量示例](config/runtime.env.example) 只展示配置结构，不能替代已核验的站点与参考实验。

控制台的新建任务列表只显示服务器上存在的 Qwen3.5-9B BF16 和 Qwen3.8-27B-NVFP4-RadixArk。后者的目录名包含 NVFP4，服务报告的量化类型为 MIXED_PRECISION。模型发现接口仍返回完整清单。

## 在本机查看控制台

使用 Python 3.12，在独立虚拟环境里从项目根目录运行以下命令。

```sh
python -m pip install -r requirements.txt
python -m uvicorn api.main:app --host 127.0.0.1 --port 8000
```

打开 [控制台](http://127.0.0.1:8000/console/) 或 [接口文档](http://127.0.0.1:8000/docs)。仅启动 API 时可以检查页面和接口。真实实验需要另行配置实验环境。

## 运行实验所需配置

| 环境变量 | 作用 |
| --- | --- |
| `PAA_RUNS_ROOT` | 可写的实验目录 |
| `PAA_RUN_DIR` | 只读参考实验目录 |
| `PAA_DRIVER` | 实验驱动入口文件 |
| `PAA_SITE_CONFIG` | 当前部署的运行配置模板 |
| `PAA_OPENCODE_BIN` | 自动推进需要 OpenCode，未在 PATH 中时指定可执行文件路径 |

<!-- 修改：仅提供外部知识库。 -->
[两套 PAA 驱动](drivers/README.md)随仓库提供。两套驱动只查询随项目提供的公开优化经验。SGLang 源码按 [固定版本](config/sglang.lock.json) 单独检出。GPU 环境、OpenCode 程序、模型、评测资料和参考实验由部署环境提供。远程执行所需的连接配置和凭据只在运行时注入。请勿把环境文件、私钥、数据库或真实运行记录加入版本库。

## 代码与校验

- `api/` 提供服务、控制台和阶段控制。客户端静态资源位于 `api/console/`。
- `tools/` 包含自动推进与候选关闭工具。
- `delivery/` 保留候选脚本、源码片段和补丁。两份 LT 交付补丁包含构建好的动态库。使用前应核对目标平台、原生依赖和源码版本。
- `tests/` 包含随源码运行的测试。使用 `python -m pip install pytest` 安装测试工具，再执行 `python -m pytest -q tests`。
- `tests/test_api.py` 的独立入口使用早期接口场景，依赖实验服务和可用模型。离线运行时不能用它判定真实任务是否通过。

仓库副本去掉了原实例的连接默认值、历史任务特例和原始运行日志。9B 微基准通过阶段命令传入的扫描器查找驱动目录。相关清单按仓库文件重新计算散列，交付补丁本体保持原始字节。曾经冻结的实验仍应使用各自的原始快照。此版本未进行新的 GPU 性能或质量验收。
