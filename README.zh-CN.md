# AGH PAA · SGLang 推理优化

[English](./README.md) | 简体中文

AGH PAA 是 [Agnes Harness（AGH）](https://github.com/AgnesAI-Labs/agnes-harness) 的推理优化插件。你可以在**自己的 NVIDIA GPU 服务器**上对比 SGLang 启动参数，也可以分析性能热点，验证代码改动相对原版的效果。插件不训练模型权重，也不会自动把改动部署到线上服务。

**第一次建议从 L1 开始。** 服务器上准备好空闲显卡和本地模型即可，不需要 AI 账户、自备数据集或单独启动 PAA 服务。

| 模式 | 测试内容 | 结果 |
| --- | --- | --- |
| L1 · 自动调优 | 静态显存分配和请求并发数 | 默认参数与三组候选的吞吐量对比及推荐参数 |
| L2 · 自动调优 | CUDA Graph 和注意力后端 | 对比默认参数与三组图执行或注意力配置的吞吐量 |
| L3 · 深度优化 | 固定基线后分析性能热点，对代码改动做 GPU 实测和质量验收 | 实验报告；有通过校验且版本匹配的补丁时可下载 |

## 安装

请使用可信维护者提供的**已构建插件 `.tgz`**，或[自行构建](#从源码构建)。GitHub 源码压缩包已包含引擎源码，但源码包和 Git 仓库地址不能直接用于安装。

| 机器 | SSH 模式要求 |
| --- | --- |
| AGH 主机 | AGH Extension API `^5.33.0`（5.x 中的 5.33.0 或更高版本）、Node.js ≥ 24.10 和 OpenSSH 客户端。随包运行时支持 Apple 芯片的 macOS、使用 glibc 的 Linux x64、Windows x64。 |
| GPU 服务器 | Linux、Git、非交互式 SSH 可直接调用的 `python3` **3.12**、`nvidia-smi`、空闲 NVIDIA GPU、CUDA 版 PyTorch、兼容的 SGLang，以及含 `config.json` 和 `safetensors` 权重的本地模型目录。 |

在 **插件 → 添加插件 → 本地路径** 选择 AGH 主机上的 `.tgz`，核对来源和权限后信任并启用。也可以在主机上执行以下命令，将示例文件名替换为实际包名：

```sh
agh plugins add ./agh-paa-plugin-0.21.2.tgz
```

## 跑通第一次调优

**AGH 主机**指运行 AGH 后台服务的机器，不一定是打开浏览器的电脑。

1. **验证 SSH。** 向管理员核对服务器指纹，写入运行 AGH 的系统用户的 `known_hosts`。用该用户执行 `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes gpu-lab true`，将 `gpu-lab` 替换为实际 SSH 目标。插件无法交互输入密码或确认主机指纹。
2. 在 **服务器环境 → SSH 连接** 填写主机、端口和用户名。可选的私钥**路径**位于 AGH 主机，切勿粘贴私钥内容。SGLang Python、模型目录和可选的 SGLang 源码目录均填写 **GPU 服务器**上的路径。
3. 点击 **检测环境**，核对解释器、模型和显卡，再点击 **初始化并使用**。插件会在远端 `~/.agh/paa/` 下创建隔离的运行环境，不会安装 GPU 驱动、CUDA 或 SGLang。可以跳过可选的 L3 向导。
4. 打开 **自动调优**，选择模型、一张空闲显卡、**L1** 和 **模拟请求**，然后启动任务。每组配置测量三次，按总吞吐量中位数比较。若候选均未超过默认基准，建议保留默认参数。

L1 和 L2 **只测吞吐量，不评判回答质量**。上线前请用实际业务负载验证推荐参数。如果源码版未被识别，请指定推理虚拟环境的 `bin/python` 和 SGLang 仓库根目录或其 `python/` 子目录，再次检测。

## 使用自己的评测请求

在 **评测数据** 中，可以选择内置的 GSM8K-1319 测试集，也可以为 L1/L2 导入 UTF-8 编码的 JSON 数组或 JSONL 文件（每行一个对象）。以下是 JSONL 示例：

```jsonl
{"prompt":"请用一句话解释天空为什么是蓝色的。"}
{"messages":[{"role":"user","content":"17 乘以 23 等于多少？"}]}
```

- 每条记录在 `prompt`、`question` 和 `messages` 中三选一。对话最后一条必须是 `user`。调优时忽略 `answer`。
- 最多 10,000 条，原文件不超过 4 MiB，gzip 压缩后不超过 512 KiB。
- 导入时数据保存在 AGH 主机。授权部署或启动调优后，即使只抽取部分样本测试，**完整数据集**也会同步到 SSH 工作区。删除本地副本不会删除远端副本。请在导入前脱敏。

## 进行 L3 深度优化实验

L3 为可选功能，**仅使用 GSM8K-1319**。公开经验目录供离线检索，插件不会从中直接套用现成补丁。

1. 单独检出官方 SGLang `v0.5.22`（`baa9befa3815`），保持 Git 工作树干净，不能用安装包或修改版代替。选择装有 CUDA 版 PyTorch、NumPy、Transformers 和可执行 `ninja` 的推理虚拟环境，并准备 NVIDIA Nsight Systems（`nsys`）。本地模型还需要分词器和 `chat_template.jinja`。
2. 在 **服务器环境 → L3 环境初始化向导** 选择模型和显卡，同步 GSM8K，检查依赖与启动参数，执行 41 条请求的冒烟测试。**冒烟通过不等于初始化完成**，还要核对结果并确认 **封存 S0**，固定参考配置。
3. 在托管 SSH 工作区新建深度优化实验需要 [AGH 模型](./docs/2026-12-24-agh-model-access.md#简体中文)。选择并测试模型后，在 **深度优化 → 新建实验** 中核对本次实验的数据发送、补采与补丁审批授权。
4. 查看基线测量、性能分析、研究、验证和质量验收进度。到达 S7 后查看报告，并下载可用的匹配补丁。应用到其他环境前请先审查。

**建议使用隔离的非 root 账户。** 实验会占用 GPU。经授权的源码片段和测量结果可能发送给所选模型服务商并产生费用。验证期间，生成的代码以 SSH 用户的权限运行。除非能接受该实验的执行风险，否则请保留人工审批。

## 从源码构建

只需 Node.js ≥ 24.10，就能运行以下测试，无需构建插件、安装 AGH、连接 GPU 或配置模型账户：

```sh
node --test test/agh-models.test.mjs test/agh-material.test.mjs
```

仓库已包含 [PAA 引擎源码](./engine/)，基于上游版本 `e7f7504bc054f432584f0eb54d95e84194bc95f3`。不需要同级仓库、子模块、上游 Git 凭据或提交历史。引擎目录的 README 介绍独立部署方式，使用插件时由 AGH 自动启动引擎。

在 Apple 芯片的 macOS 或 Linux x64 上准备 Git ≥ 2.29、Python ≥ 3.9（`python3`）、`tar`、`uv`、npm 和 pnpm 10.34.5，在插件仓库根目录运行：

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm test
npm pack
```

首次构建会下载三种主机平台的 Python 运行时和锁定版本的依赖。`npm pack` 生成 `agh-paa-plugin-<version>.tgz`。如需测试与底座的集成，请另外在 `../../agnes-harness` 准备好 AGH 工作区。打包后运行 `pnpm run check:activation` 检查激活流程，或在安装浏览器依赖后运行 `pnpm run test:e2e`。

驱动需要用 Git 版本标识记录测量环境。[打包脚本](./scripts/engine.py) 会生成不含历史的独立快照，并按 [src/release.py](./src/release.py) 的 `CHECKOUT` 核对版本和全部文件摘要。升级引擎时请先审查源码差异，再更新这两项校验值并检查旧实验的封存兼容性。不要将工作仓库的 `.git`、凭据或实验数据复制到 `engine/`。

## 参与贡献

反馈问题请附上插件版本、AGH Extension API 版本、主机系统、SGLang 版本、运行模式或阶段和最小复现步骤。请对主机名、内部路径、提示词和日志脱敏，不要上传密钥、令牌、模型权重或私有数据集。提交 PR 时请说明用户可见的变化及已运行的检查。

## 许可证

插件及内置 PAA 引擎使用 [Apache-2.0](./LICENSE)。内置的 [GSM8K](https://github.com/openai/grade-school-math) 测试数据遵循 [OpenAI 的 MIT 许可证](./assets/gsm8k/LICENSE)。公开经验目录快照标注为 CC0-1.0。模型权重和其他依赖各自适用其原有条款。
