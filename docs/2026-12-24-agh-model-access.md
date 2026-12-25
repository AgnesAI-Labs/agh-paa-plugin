# Using an AGH model for L3 experiments

[README](../README.md) · English | [简体中文](#简体中文)

Since PAA 0.21.0, the plugin can call a model configured in AGH without an open chat or a local AI workspace. AGH handles authentication and usage accounting. The plugin selects an account and model without reading the provider key or endpoint.

**When is a model required?** L1/L2 tuning and sealing the S0 reference do not require a model account. Starting a new L3 experiment in a managed SSH workspace requires an AGH model. This is the model that analyzes the experiment, not the SGLang model being benchmarked.

## Connect an account

1. Use AGH Extension API `^5.33.0` and configure a model account in AGH. After upgrading, review and grant the plugin's model permission if prompted.
2. In **Server setup**, open the L3 assistant and choose the recommended AGH model option. Select a specific account and model. The list marks the AGH default and accounts with missing credentials. After editing an account in AGH, refresh the list; no restart is needed.
3. Test and save the selection, or test the model without saving. Each action sends a random challenge to the selected model and may incur a charge. Neither starts an experiment. The assistant and SSH settings are saved separately.

The test checks that the model echoes a short random string. Quotes and common Markdown formatting are accepted. A different code, a refusal or an incomplete reply leaves the saved selection unchanged. This is independent of the SSH connection.

OpenCode compatibility mode uses a separate DeepSeek key and `deepseek-flash`. Its first managed setup downloads OpenCode from npm to the AGH host. Over SSH it supports review only, not autonomous patch development. Switching modes does not migrate credentials.

## What you authorize

| Decision | Effect |
| --- | --- |
| Review or development | Review sends experiment summaries and candidate information. Development requires separate consent and can also send source excerpts, hotspot data and validation feedback to the model provider. |
| S3 additional profiling | If authorized for this experiment, the assistant can request more measurements when evidence is missing, then resume analysis. This can use the GPU more than once. |
| Patch execution | By default, review each revision before GPU testing. Automatic approval applies only to the current experiment. After static checks, generated code can run, be revised and run again within the budget. |

The model response is not a shell command. The plugin checks the submitted material, site and authorization before validation. **These checks are not a sandbox.** Validated code runs as the SSH user and may access files and the network. Use an isolated account without production credentials. Only authorize material you are allowed to share.

## Usage limits and resuming

| Scope | Maximum calls | Estimated token ceiling |
| --- | ---: | ---: |
| One review or development job | 64 | 2,000,000 |
| Entire experiment | 512 | 16,000,000 |

The estimate includes input bytes, message overhead and reserved output. It is not a price cap or a bill. See the plugin details in AGH for recorded usage. Pausing, failing or retrying does not reset the experiment budget. Waiting for approval counts towards the time limit; a confirmed pause or an error that stops automatic progression stops the timer. Expiry prevents further steps but does not kill a GPU measurement already in progress.

- **The default changed:** saved selections stay bound to the original account route and model. If that account is removed or lacks credentials, the plugin does not silently switch providers. Restore the account in AGH and refresh the list.
- **An older run saved only “default”:** verify and save the current default before continuing on the original site. A run with an explicit model keeps its original binding and permissions.
- **A response is incomplete, exceeds the material limit or has an uncertain delivery status:** the plugin stops rather than applying an unverified result. Check the experiment status and AGH usage before retrying.

## 简体中文

[返回中文 README](../README.zh-CN.md) · [English](#using-an-agh-model-for-l3-experiments)

从 PAA 0.21.0 起，插件可以直接调用 AGH 中配置的模型，无需打开聊天或创建本地 AI 工作区。AGH 负责认证和用量记录，插件选择账户和模型，不读取服务商密钥或服务地址。

**什么时候需要模型账户？** L1/L2 调优和封存 S0 均不需要。在托管 SSH 工作区新建 L3 实验需要 AGH 模型。它负责分析实验，与 GPU 服务器上被测的 SGLang 模型是两个不同的角色。

### 配置账户

1. 确认 AGH Extension API 满足 `^5.33.0`，并在 AGH 中配置模型账户。升级后若收到提示，请核对并重新授予插件模型调用权限。
2. 在 **服务器环境 → L3 智能助手** 选择 **AGH 模型（推荐）**，指定账户和模型。列表会标出底座默认模型及缺少凭据的账户。在 AGH 修改账户后点击 **刷新列表** 即可，无需重启。
3. 点击 **测试并保存** 验证并保存选择。**测试模型** 只验证、不保存。两种操作都会向所选模型发送随机校验码，可能产生费用，但不会启动实验。助手配置与 SSH 连接分开保存。

测试要求模型原样返回一段短随机文本，允许引号、代码块等常见格式。错码、拒答或回复不完整时，原有配置保持不变。此测试不依赖 SSH 连接。

OpenCode 兼容模式单独配置 DeepSeek 密钥，使用 `deepseek-flash`。首次托管配置时会从 npm 下载 OpenCode 到 AGH 主机。SSH 模式下仅支持复核，不支持自主开发补丁。切换模式不会迁移凭据。

### 实验授权范围

| 授权项 | 实际影响 |
| --- | --- |
| 复核与自主开发 | 复核会向模型服务商发送实验摘要和候选信息。自主开发需额外授权，还可能发送源码片段、热点数据和验证反馈。 |
| S3 自动补采 | 仅在本次实验授权后，助手才可在证据不足时申请补充测量，完成后继续分析。可能多次占用 GPU。 |
| 补丁执行 | 默认每版补丁上卡前都需人工审批。自动审批仅适用于本次实验，静态检查通过后可在预算内执行、修复和重试。 |

插件不会直接把模型回复当成命令执行。验证前会检查提交的材料、实验站点和授权。**这些检查不是系统级沙箱。** 代码以 SSH 用户的权限运行，可能读写文件或访问网络。请使用不含生产凭据的隔离账户，只授权发送允许对外共享的材料。

### 用量限制与续跑

| 范围 | 调用次数上限 | 预估 token 上限 |
| --- | ---: | ---: |
| 单次复核或开发任务 | 64 | 2,000,000 |
| 整个实验 | 512 | 16,000,000 |

预估值包含输入字节、消息开销和预留输出，不是费用上限或账单。用量记录见 AGH 插件详情。暂停、失败和重试不会重置实验预算。等待审批仍计时；确认暂停或因报错停止自动推进后停止计时。到期不再推进新步骤，不强行终止已开始的 GPU 测量。

- **底座默认模型变了：** 已保存的选择仍绑定原账户路由和模型。账户被删除或缺少凭据时，插件不会自动改用其他服务商。请在 AGH 恢复账户并刷新列表。
- **旧实验只记录了「默认模型」：** 先核对并保存当前默认模型，再回到原站点继续。已经指定具体模型的实验仍沿用原来的绑定和授权。
- **输出不完整、材料超限或发送结果不明：** 插件会停止，不采用未核实的结果。请先查看实验状态和 AGH 用量，再决定是否重试。
