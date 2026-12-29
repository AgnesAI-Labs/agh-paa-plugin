# AGH PAA · SGLang 推理优化

[English](./README.md) | 简体中文

AGH PAA 是 [Agnes Harness（AGH）](https://github.com/AgnesAI-Labs/agnes-harness) 的推理优化插件。你可以在**自己的 NVIDIA GPU 服务器**上对比 SGLang 启动参数，也可以分析性能热点，验证代码改动相对原版的效果。插件不训练模型权重，也不会自动把改动部署到线上服务。

[安装](#安装) · [首次调优](#跑通第一次调优) · [自定义评测数据](#使用自己的评测请求) · [L3 实验](#进行-l3-深度优化实验) · [源码构建](#从源码构建)

## 选择优化模式

**第一次建议从 L1 开始。** 使用 L1 或 L2 时，无需配置 AI 账户、准备自己的数据集或初始化 L3。AGH 会自动启动内置的 PAA 引擎。

| 模式 | 测试内容 | 结果 |
| --- | --- | --- |
| L1 · 自动调优 | 静态显存分配和请求并发数 | 默认参数与三组候选的吞吐量对比及推荐参数 |
| L2 · 自动调优 | CUDA Graph 和注意力后端 | 对比默认参数与三组图执行或注意力配置的吞吐量 |
| L3 · 深度优化 | 固定基线后分析性能热点，对代码改动做 GPU 实测和质量验收 | 实验报告；有通过校验且版本匹配的补丁时可下载 |

## 安装

按需下载可选 **Git 安装**；AGH 主机无法访问 GitHub Releases 时，请用**完整离线 `.tgz`**。两种方式都包含 PAA 引擎，无需另起服务，也不用在 AGH 主机上手动安装 Python。

**AGH 主机**是运行 AGH 后台服务的机器，不一定是打开浏览器的电脑。**GPU 服务器**负责运行 SGLang 和执行评测。

| 机器 | SSH 模式要求 |
| --- | --- |
| AGH 主机 | AGH Extension API `^5.33.0`（5.x 中的 5.33.0 或更高版本）、Node.js ≥ 24.10、`tar` 和 OpenSSH 客户端。支持 Apple 芯片的 macOS、使用 glibc 的 Linux x64、Windows x64。 |
| GPU 服务器 | Linux、Git、`nvidia-smi`、空闲 NVIDIA GPU、兼容的驱动，以及含 `config.json` 和 `safetensors` 权重的本地模型目录。可以复用已有 SGLang 环境，或按下方步骤准备。工作区使用 Python 3.12。 |

**Git 安装**（需要 Git）。在 AGH 主机上执行：

```sh
agh plugins add 'git:https://github.com/AgnesAI-Labs/agh-paa-plugin.git#v0.27.1'
```

首次调用本地引擎时，插件只下载 AGH 主机对应的 [Python 3.12 运行时](https://github.com/AgnesAI-Labs/agh-paa-plugin/releases/tag/runtime-v1)，工作台显示进度。插件按[内置清单](./runtime-lock.json)核对大小和 SHA-256 后再解压，使用前还会校验解释器。缓存位于 `AGH_HOME/data/paa/python/`（Windows 为 `py/`），升级插件时只要运行时摘要不变就可复用。这个过程不会在 GPU 服务器上安装 Python。

要提前准备 Python，请打开 **服务器环境 → 本地 Python**。打开页面只检查本地文件，不会自动下载。点击 **下载并安装** 或 **从内置包安装**，在 AGH 中批准操作后即可准备运行时。点击 **重新检测** 可核对缓存中的解释器。全程无需 SSH，不会配置远程 SGLang 环境。

下载失败时，请检查 AGH 主机能否通过 HTTPS 访问 `github.com`、`release-assets.githubusercontent.com` 和 `objects.githubusercontent.com`，然后刷新对应页面重试。只有查询会自动继续。如果提交操作因运行时尚未就绪而被拦截，请等待准备完成后重新提交。

**离线安装**。下载[完整插件包](https://github.com/AgnesAI-Labs/agh-paa-plugin/releases/download/v0.27.1/agh-paa-plugin-0.27.1.tgz)，按同一发布页的 `SHA256SUMS` 核对文件摘要，传到 AGH 主机。在 **插件 → 安装或创建 → 从本地或链接安装插件** 中选择 **本地文件**（不是“文件夹或归档路径”），或执行：

```sh
agh plugins add ./agh-paa-plugin-0.27.1.tgz
```

完整包内置三个平台的运行时。GitHub 自动生成的源码压缩包和单独的运行时压缩包都不是离线插件包。SSH、模型调用以及可选的 OpenCode 安装仍需访问各自的服务。

核对安装包来源和请求的权限后，再信任并启用插件。如需在侧栏显示入口，安装时勾选“在当前工作台添加此插件的界面”，或在插件详情中批准当前版本的界面。插件原生界面与 AGH 工作台在同一文档中运行。

工作台和待处理的审批卡片跟随 AGH 切换简体中文和英文，无需刷新，不会清空表单或中断实验。日志、模型名、路径和科研产物按原文展示。

## 跑通第一次调优

### 1. 验证 SSH 连接

向管理员核对服务器指纹，写入运行 AGH 的系统用户的 `known_hosts`。在 AGH 主机上以该用户执行以下命令，将 `gpu-lab` 替换为实际 SSH 目标：

```sh
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes gpu-lab true
```

命令应能直接执行成功。插件无法交互输入密码或确认主机指纹。

### 2. 初始化工作区

在 **服务器环境 → SSH 连接** 填写主机、端口和用户名，切换到 **推理路径** 指定远程推理环境。填写路径时，注意区分两台机器：

| 配置项 | 路径所在位置 |
| --- | --- |
| 私钥路径（可选） | AGH 主机。只填写路径，切勿粘贴私钥内容。 |
| SGLang Python 路径 | GPU 服务器。使用虚拟环境时，填写该环境的 `bin/python`。 |
| 模型目录 | GPU 服务器。可填写模型目录或其父目录。 |
| SGLang 源码目录（可选） | GPU 服务器。使用源码版时，填写仓库根目录或其 `python/` 子目录。 |

点击 **检测环境**。插件只读检查包元数据和 Git 提交，不会启动推理解释器。可以选用推荐的 Python 和源码，也可以手填路径。AGH 本地运行时、远端工作区控制器和推理 Python 各有用途，只有远端工作区指定使用 3.12。

- **缺少工作区 Python**：在 Linux x86_64 上准备好可写的私有主目录、`tar`、`flock` 和 `sha256sum`。审批后由 AGH 传输已校验的 Linux 运行时，安装到独立的 `~/.agh-paa-python-<摘要>`，不替换系统 Python。
- **保留推理环境，准备匹配源码**：为可确认版本的安装包独立检出对应提交。优先使用服务器已有的 Git 对象，否则从官方 SGLang 仓库获取。不会切换原仓库分支，不会根据有歧义的短哈希猜测版本。
- **新建隔离推理环境**：需要 Linux x86_64、glibc ≥ 2.34 和支持 CUDA 13 的 NVIDIA 驱动。查看[版本清单](./src/environment-profiles.json)和[依赖锁](./src/environment-wheels.json)。计划包括 SGLang 0.5.22、带开发头文件的 Python 3.12、CUDA 版 PyTorch、ninja 和配套依赖。仅 wheel 下载量约 4.45 GB，请确认数据盘空间。插件不安装系统驱动、CUDA Toolkit、Nsight Systems 或模型权重。

GPU 服务器不能访问外网时，选择 **AGH 主机下载后通过 SSH 上传**。AGH 主机需有 Git 用于下载源码，并可通过 HTTPS 访问 GitHub、PyPI 或清华镜像及 NVIDIA 软件包索引。两种方式都不接受任意下载链接，安装前校验文件。请在 AGH 核对目标与来源。中断后重新预览相同计划可续传；已完成的匹配环境会重新校验，不会覆盖。在计划里只能清理所选位置下归属已核实且未使用的托管目录。

准备完成后，核对路径、模型和显卡，再点击 **初始化工作区 → 初始化并使用**。此次独立审批会在服务器 `~/.agh/paa/` 下部署运行器并切换配置。此时可以跳过 L3 向导。

### 3. 对比吞吐量

打开 **自动调优**，选择模型、一张空闲显卡、**L1** 和 **模拟请求（默认）**，然后启动任务。每组配置测量三次，取总吞吐量的中位数进行比较。若候选均未超过默认基准，建议保留默认参数。

L1 和 L2 **只测吞吐量，不评判回答质量**。上线前请用实际业务负载验证推荐参数。

数据集回放会在 GPU 服务器的 `/tmp` 下创建独立的短路径通信目录，用完自动清理。若基准失败，可打开失败的配置，选择 **查看脱敏诊断**。任务记录只保留可用的退出码或信号、识别出的异常类型及部分堆栈位置，不保存原始日志和请求正文。

在 **GPU 与模型** 中选择板卡，可查看最近一次读取的显存、利用率和分配状态。需要最新读数时请刷新清单。选择板卡不会预留显卡。打开模型详情后，可对支持的预设发起预检。

## 使用自己的评测请求

在 **评测数据** 中，可以选择内置的 GSM8K-1319 测试集，也可以为 L1/L2 导入 UTF-8 编码的 JSON 数组或 JSONL 文件（每行一个对象）。以下是 JSONL 示例：

```jsonl
{"prompt":"请用一句话解释天空为什么是蓝色的。"}
{"messages":[{"role":"user","content":"17 乘以 23 等于多少？"}]}
```

- 每条记录在 `prompt`、`question` 和 `messages` 中三选一。对话最后一条必须是 `user`。调优时忽略 `answer`。
- 最多 10,000 条，原文件不超过 4 MiB，gzip 压缩后不超过 512 KiB。

**数据存放位置：** 导入时数据保存在 AGH 主机。授权部署或启动调优后，即使只抽取部分样本测试，**完整数据集**也会同步到 SSH 工作区。删除本地副本不会删除远端副本。请在导入前脱敏。

## 进行 L3 深度优化实验

需要定位性能瓶颈并验证补丁时，再使用 L3。L3 **仅使用 GSM8K-1319**。公开经验目录供离线检索，插件不会从中直接套用现成补丁。

在 **公开经验** 中，每个光点代表一条经验。选择星群可按分类筛选，也可以搜索标题、摘要或 ID，点击条目查看完整摘要。

**L3 需要干净的 Git 源码**，只有安装包不够。官方基线为 `v0.5.22`（`baa9befa3815`），也可选择其他可信提交，包括 nightly 构建对应的准确提交。向导按源码的 `python/pyproject.toml` 核对关键依赖，不会安装软件。还需 CUDA 版 PyTorch、`ninja`、[NVIDIA Nsight Systems](https://developer.nvidia.com/nsight-systems)、模型分词器和 `chat_template.jinja`。未找到 `nsys` 时可填写绝对路径。静态匹配不等于上卡验证：S0 验证模型启动和请求，完整实验才衡量性能和质量。

**切换提交后**，需重新检测环境、初始化工作区并完成 S0。预检通过不代表一定能启动或采集性能数据。S1 基线测量和 S2 性能分析使用 S0 封存的源码。S3 仍可检索公开经验，但不跨提交复用补丁，助手会基于本次源码开发。

1. **固定参考配置。** 在 **服务器环境 → L3 环境向导** 中选择模型和显卡，同步 GSM8K，检查依赖与启动参数，执行 41 条请求的冒烟测试。通过后核对结果，点击 **确认封存 S0 并启用 L3**。仅通过冒烟测试不会启用 L3。
2. **选择智能助手。** 打开 **服务器环境 → L3 智能助手**，[选择并测试 AGH 模型](./docs/2026-12-24-agh-model-access.md#配置账户)。它负责分析实验，与 GPU 服务器上被测的 SGLang 模型不同。在托管 SSH 工作区新建 L3 实验需要此账户，封存 S0 不需要。
3. **核对授权。** 打开 **深度优化 → 新建实验**，确认允许发送哪些材料、是否授权自动补采，以及每版补丁上卡前是否需要人工审批。
4. **查看结果。** 跟踪基线测量、性能分析、研究、验证和质量验收进度。到达 S7 后查看报告，若有匹配的补丁可下载。应用到其他环境前请先审查。

**建议使用隔离的非 root SSH 账户。** 实验会占用 GPU。经授权的源码片段和测量结果可能发送给所选模型服务商并产生费用。生成的代码以 SSH 用户的权限运行，静态检查不能替代沙箱。除非能接受该实验的执行风险，否则请保留人工审批。

## 从源码构建

仓库已包含 [PAA 引擎源码](./engine/)，基于上游版本 `e7f7504bc054f432584f0eb54d95e84194bc95f3`。不需要同级仓库、子模块、上游 Git 凭据或提交历史。

在 Apple 芯片的 macOS 或 Linux x64 上准备 Node.js ≥ 24.10、Git ≥ 2.29、Python ≥ 3.9（`python3`）、`tar`、npm 和 pnpm 10.34.5。在插件仓库根目录运行：

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm test
npm pack
```

`pnpm run build` 会下载缺失或与锁定摘要不符的平台包。`npm pack` 核对离线包内容是否完整后生成 `agh-paa-plugin-<version>.tgz`。

通过 Git 分发时，`pnpm run build:market` 只构建 `dist/index.js`、`client/index.js` 和 `dist/engine.tar.gz`。这三项产物随源码提交，三个平台的 Python 压缩包不提交到仓库。

### 发布新版本的主机运行时

仅在维护者变更 Python 或其依赖时需要 `uv`。审查 `scripts/requirements.lock` 中的依赖摘要后，用**新版本号**执行 `node scripts/images.mjs --release runtime-v2`。该命令会更新 `runtime-lock.json` 并在 `dist/` 下生成运行时。验证后先将三个平台的压缩包和 `dist/SHA256SUMS` 上传到同名 GitHub Release，再分发依赖新版运行时的插件。不要覆盖已发布的文件。只更新插件时沿用原运行时版本。

### 分项验证

只需 Node.js ≥ 24.10 就能运行以下测试，无需构建插件、安装 AGH、连接 GPU 或配置模型账户：

```sh
node --test test/agh-models.test.mjs test/agh-material.test.mjs
```

如需测试与底座的集成，请在 `../../agnes-harness` 准备好 AGH 工作区，打包后运行 `pnpm run check:activation`。如需测试浏览器界面，请安装浏览器依赖，再运行 `pnpm run test:e2e`。

### 更新内置引擎

驱动需要用 Git 版本标识记录测量环境。[打包脚本](./scripts/engine.py) 会生成不含历史的独立快照，并按 [src/release.py](./src/release.py) 的 `CHECKOUT` 核对版本和全部文件摘要。升级引擎时请先审查源码差异，再更新这两项校验值并检查旧实验的封存兼容性。不要将工作仓库的 `.git`、凭据或实验数据复制到 `engine/`。

## 参与贡献

反馈问题请附上插件版本、AGH Extension API 版本、主机系统、SGLang 版本、运行模式或阶段和最小复现步骤。请对主机名、内部路径、提示词和日志脱敏，不要上传密钥、令牌、模型权重或私有数据集。提交 PR 时请说明用户可见的变化及已运行的检查。

## 许可证

插件及内置 PAA 引擎使用 [Apache-2.0](./LICENSE)。内置的 [GSM8K](https://github.com/openai/grade-school-math) 测试数据遵循 [OpenAI 的 MIT 许可证](./assets/gsm8k/LICENSE)。公开经验目录快照标注为 CC0-1.0。模型权重和其他依赖各自适用其原有条款。
