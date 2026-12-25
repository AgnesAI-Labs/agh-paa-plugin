# AGH PAA · SGLang inference optimization

English | [简体中文](./README.zh-CN.md)

AGH PAA is a plugin for [Agnes Harness (AGH)](https://github.com/AgnesAI-Labs/agnes-harness) that benchmarks **SGLang on your own NVIDIA GPU server**. Compare launch settings, or profile a workload and test a code change against the original engine. It does not train model weights or deploy changes to a live service.

**Start with L1.** You need an idle GPU and a local model on the server, but no AI account, custom dataset, or separate PAA service.

| Mode | What it tests | What you get |
| --- | --- | --- |
| L1 · Auto tuning | Static memory allocation and request concurrency | Throughput for the default and three alternatives, with a recommendation |
| L2 · Auto tuning | CUDA Graph and attention backends | The same comparison for a different set of launch flags |
| L3 · Deep optimization | A code change against a fixed baseline, with profiling, GPU measurements and quality checks | An experiment report and, when available, a validated patch for the matching version |

## Install

Use a **built plugin `.tgz`** from a trusted maintainer or [build it yourself](#build-from-source). The GitHub source archive contains the engine, but neither the archive nor the Git URL is an installable plugin.

| Machine | Requirements for SSH mode |
| --- | --- |
| AGH host | AGH Extension API `^5.33.0` (5.33.0 or later in 5.x), Node.js ≥ 24.10 and OpenSSH client. Packaged runtimes: macOS on Apple silicon, Linux x64 with glibc, Windows x64. |
| GPU server | Linux, Git, `python3` **3.12** on the non-interactive SSH path, `nvidia-smi`, an idle NVIDIA GPU, CUDA-enabled PyTorch, compatible SGLang and local `safetensors` weights with `config.json`. |

In **Plugins → Add plugin → Local path**, select the `.tgz` on the AGH host. Review the package and requested permissions before trusting and enabling it. Alternatively, run the following on the host, replacing the example filename:

```sh
agh plugins add ./agh-paa-plugin-0.21.2.tgz
```

## Run your first benchmark

The workbench labels below match the Chinese UI. The **AGH host** is the machine running the daemon, not necessarily the one running your browser.

1. **Check SSH from the AGH host.** Verify the server fingerprint with its administrator and record it in the AGH service user's `known_hosts`. As that user, test `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes gpu-lab true`, replacing `gpu-lab` with your SSH target. The plugin cannot answer password or host-key prompts.
2. **Connect** in **服务器环境 → SSH 连接**. Enter the host, port and user. The optional private key **path** is on the AGH host. Never paste a private key. The SGLang Python executable, model directory and optional SGLang source directory are paths on the **GPU server**.
3. **Select 检测环境**, check the detected interpreter, model and GPU, then choose **初始化并使用**. This creates an isolated runner under `~/.agh/paa/` on the server. It does not install GPU drivers, CUDA or SGLang. Skip the optional L3 wizard.
4. **Open 自动调优**, select the model, one idle GPU, **L1** and **模拟请求** (synthetic requests). Start the run. Compare median total throughput across three measurements per configuration. If no candidate beats the default, keep the default.

L1 and L2 measure throughput, **not answer quality**. Validate the recommended flags on your own workload before deployment. If detection fails for a source install, point the plugin at the inference environment's `bin/python` and the SGLang checkout or its `python/` directory, then run detection again.

## Use your own prompts

Under **评测数据**, choose the bundled GSM8K-1319 test set or import UTF-8 JSON (an array) or JSONL (one object per line) for L1/L2. Example JSONL:

```jsonl
{"prompt":"Explain why the sky looks blue in one sentence."}
{"messages":[{"role":"user","content":"What is 17 times 23?"}]}
```

- Use exactly one of `prompt`, `question` or `messages` per record. Conversations must end with `user`. Tuning ignores `answer`.
- Limits: 10,000 records, 4 MiB uncompressed and 512 KiB gzipped.
- Import stores the dataset on the AGH host. After approval, deployment or a tuning run copies **the entire dataset** to the SSH workspace, even if you benchmark only a sample. Removing the local copy does not remove the remote copy. Strip sensitive data before import.

## Run an L3 experiment

L3 is optional. It uses **GSM8K-1319 only**. The offline public catalog provides references for research, not patches to apply automatically.

1. Prepare a clean, separate Git checkout of official SGLang `v0.5.22` (`baa9befa3815`), not a wheel or a modified tree. Select the inference virtual environment with CUDA PyTorch, NumPy, Transformers and executable `ninja`. Install NVIDIA Nsight Systems (`nsys`). The local model also needs a tokenizer and `chat_template.jinja`.
2. In **服务器环境 → L3 环境初始化向导**, select the model and GPU resources, sync GSM8K and check dependencies and launch settings. Run the 41-request smoke test. **Passing the test is not enough:** review the result and confirm **封存 S0** to fix the reference configuration.
3. New managed SSH experiments require an [AGH model](./docs/2026-12-24-agh-model-access.md). Select and test it, then open **深度优化 → 新建实验**. Review the data, profiling and patch approval permissions for this experiment.
4. Follow the baseline, profiling, research, validation and quality stages. At S7, inspect the report and download any matching patch. Review it before applying it elsewhere.

**Use an isolated, non-root account.** Experiments consume GPU resources. Authorized source excerpts and measurements can go to the selected model provider and incur charges. Generated code runs with the SSH user's permissions during validation. Keep manual review enabled unless you accept that risk for the experiment.

## Build from source

With Node.js ≥ 24.10, you can run these tests without building the plugin, installing AGH or connecting a GPU or model account:

```sh
node --test test/agh-models.test.mjs test/agh-material.test.mjs
```

The [PAA engine](./engine/) is included as ordinary source files, based on upstream `e7f7504bc054f432584f0eb54d95e84194bc95f3`. No sibling checkout, submodule, upstream Git credentials or commit history is required. The engine's own README describes standalone use; AGH starts it for you.

Use macOS on Apple silicon or Linux x64 with Git ≥ 2.29, Python ≥ 3.9 (`python3`), `tar`, `uv`, npm and pnpm 10.34.5. Run from the plugin root:

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm test
npm pack
```

The first build downloads Python runtimes and locked dependencies for all three host platforms. `npm pack` produces `agh-paa-plugin-<version>.tgz`. For host integration checks, also prepare the AGH workspace at `../../agnes-harness`. Run `pnpm run check:activation` after packing, or `pnpm run test:e2e` with the browser dependencies installed.

The drivers need a Git identity for measurement records. [The packager](./scripts/engine.py) creates a new, history-free checkout and verifies its revision and file digest against `CHECKOUT` in [src/release.py](./src/release.py). For engine updates, review the source changes, then update both pins and check compatibility with sealed experiments. Do not copy a working `.git` directory, credentials or run data into `engine/`.

## Contributing

For bug reports, include the plugin version, AGH Extension API version, host OS, SGLang version, mode or stage, and a minimal reproduction. Redact hostnames, private paths, prompts and logs. Never post keys, tokens, model weights or private datasets. For pull requests, describe the observable change and the checks you ran.

## License

The plugin and included PAA engine are licensed under [Apache-2.0](./LICENSE). The bundled [GSM8K](https://github.com/openai/grade-school-math) test data is covered by [OpenAI's MIT license](./assets/gsm8k/LICENSE). The public catalog snapshot is marked CC0-1.0. Model weights and other dependencies retain their own terms.
