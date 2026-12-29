# AGH PAA · SGLang inference optimization

English | [Simplified Chinese](./README.zh-CN.md)

AGH PAA is a plugin for [Agnes Harness (AGH)](https://github.com/AgnesAI-Labs/agnes-harness). It benchmarks SGLang on your own NVIDIA GPU server so you can compare launch settings or test a code change against a fixed baseline. It does not train model weights or deploy changes to a live service.

[Install](#install) · [First benchmark](#run-your-first-benchmark) · [Custom prompts](#use-your-own-prompts) · [L3 experiments](#run-an-l3-experiment) · [Build from source](#build-from-source)

## Choose a mode

**Start with L1** for a throughput comparison. Neither L1 nor L2 requires an AI account, a custom dataset or L3 setup. AGH starts the bundled PAA engine for you.

| Mode | What it tests | What you get |
| --- | --- | --- |
| L1 · Auto tuning | Static memory allocation and request concurrency | Throughput for the default and three alternatives, with a recommendation |
| L2 · Auto tuning | CUDA Graph and attention backends | Throughput for the default and three alternative launch configurations |
| L3 · Deep optimization | A candidate patch against a fixed baseline | A report covering performance and quality, plus a downloadable patch if it passes validation and matches your version |

## Install

Choose **Git** for a smaller installation or the **full `.tgz`** if the AGH host cannot reach GitHub Releases. Both include the PAA engine. Neither requires a separate PAA service or a system Python installation on the AGH host.

The **AGH host** runs the AGH daemon. It may be a different machine from the one running your browser. The **GPU server** runs SGLang and the benchmarks.

| Machine | Requirements for SSH mode |
| --- | --- |
| AGH host | AGH Extension API `^5.33.0` (5.33.0 or later in 5.x), Node.js ≥ 24.10, `tar` and an OpenSSH client. Supported hosts: Apple silicon Macs, Linux x64 with glibc and Windows x64. |
| GPU server | Linux, Git, `nvidia-smi`, an idle NVIDIA GPU, compatible drivers and local `safetensors` weights with `config.json`. Reuse an existing SGLang environment or prepare one below. The workspace uses Python 3.12. |

**Git installation** (requires Git). Run on the AGH host:

```sh
agh plugins add 'git:https://github.com/AgnesAI-Labs/agh-paa-plugin.git#v0.27.1'
```

The first request that needs the local engine downloads only the host's [Python 3.12 runtime](https://github.com/AgnesAI-Labs/agh-paa-plugin/releases/tag/runtime-v1). The workbench shows progress. The plugin checks the size and SHA-256 against [pinned values](./runtime-lock.json) before extraction and checks the interpreter before use. The cache under `AGH_HOME/data/paa/python/` (`py/` on Windows) survives plugin upgrades with the same runtime digest. This does not install Python on your GPU server.

To prepare Python before connecting to a GPU server, open **Server setup → Local Python**. Opening the page checks local files without downloading anything. Choose **Download and install** or **Install from bundle** and approve the operation in AGH. **Check again** verifies the cached interpreter. This is separate from the remote SGLang environment.

If the download fails, check HTTPS access to `github.com`, `release-assets.githubusercontent.com` and `objects.githubusercontent.com`, then refresh the affected view. Only reads resume automatically. If a submission was blocked during setup, submit it again after setup completes.

**Offline installation**. Download [the full plugin package](https://github.com/AgnesAI-Labs/agh-paa-plugin/releases/download/v0.27.1/agh-paa-plugin-0.27.1.tgz) and compare its SHA-256 with `SHA256SUMS` on the same release. Transfer it to the AGH host. In **Plugins**, choose **Local file** (not **Folder or archive path**) or run:

```sh
agh plugins add ./agh-paa-plugin-0.27.1.tgz
```

The full package includes all three host runtimes. GitHub's automatic source archives and the individual runtime archives are not offline plugin packages. SSH, model calls and optional OpenCode installation still require access to their respective endpoints.

Review the package source and requested permissions before trusting and enabling the plugin. To show the sidebar entry, approve the native UI for this version during installation or in the plugin details. It runs in the same document as the AGH workbench.

The workbench and approval cards follow the AGH language setting. Switching languages preserves drafts and running experiments. Logs, model names, paths and research artifacts stay in their original language.

## Run your first benchmark

### 1. Verify SSH access

Verify the server fingerprint with the administrator and add it to the AGH service user's `known_hosts`. On the AGH host, run the following as that user, replacing `gpu-lab` with your SSH target:

```sh
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes gpu-lab true
```

The command must succeed without a password or host-key prompt. The plugin cannot answer interactive prompts.

### 2. Initialize the workspace

In **Server setup → SSH connection**, enter the host, port and username. Select **Inference paths** to specify the remote environment. Use paths from the correct machine:

| Setting | Location |
| --- | --- |
| Private key path (optional) | AGH host. Enter a path, never the key itself. |
| SGLang Python path | GPU server. For a virtual environment, use its `bin/python`. |
| Model directory | GPU server. Select the model directory or its parent. |
| SGLang source directory (optional) | GPU server. For a source installation, use the checkout root or its `python/` directory. |

Select **Check environment**. The check reads package metadata and Git revisions without starting the inference interpreter. Review the recommended Python and checkout or enter your own paths. The Python running AGH, the remote workspace controller and the inference Python have different roles. Only the controller must be 3.12.

- **Missing controller:** On Linux x86_64 with a writable private home, `tar`, `flock` and `sha256sum`, approve a separate workspace Python under `~/.agh-paa-python-<digest>`. AGH transfers the verified Linux runtime. It does not change the system Python.
- **Keep the inference environment:** For a known build, prepare its exact commit in an independent checkout. PAA uses a matching local Git object store if available, otherwise the official SGLang repository. It will not switch branches in your repository or guess from an ambiguous short hash.
- **New isolated environment:** Requires Linux x86_64, glibc ≥ 2.34 and an NVIDIA driver supporting CUDA 13. Review the [version profiles](./src/environment-profiles.json) and [wheel lock](./src/environment-wheels.json). The plan includes SGLang 0.5.22, Python 3.12 with development headers, CUDA-enabled PyTorch, ninja and dependencies. The wheels alone are about 4.45 GB. Check space on the selected volume. This does not install drivers, the system CUDA Toolkit, Nsight Systems or models.

For a GPU server without outbound access, choose **Download on the AGH host** and transfer over SSH. The host needs Git for source downloads, HTTPS access to GitHub releases, PyPI or the Tsinghua mirror, and NVIDIA's package index. Neither mode accepts arbitrary URLs. Downloads are verified before installation. Review the target and sources in AGH. If interrupted, preview the same plan again to resume downloads. Matching completed environments are rechecked, not overwritten. Only unused, owner-verified installations in the chosen directory can be removed from the plan.

After preparation, verify the paths, model and GPU, then select **Initialize workspace → Initialize and use**. This separate approval deploys the runner under `~/.agh/paa/` and switches the configuration. Skip the L3 wizard for now.

### 3. Compare throughput

Open **Auto tuning**, select your model, one idle GPU, **L1** and **Synthetic requests (default)**, then start the run. The workbench compares the median total throughput of three measurements per configuration. Keep the default if none of the alternatives beats it.

L1 and L2 measure **throughput, not answer quality**. Validate the recommended flags on your own workload before deployment.

Dataset replay uses a private, short-lived directory under `/tmp` on the GPU server for SGLang communication. If a benchmark fails, open the failed configuration and select **View redacted diagnostics**. When available, the record contains the process exit code or signal, recognized error types and selected stack locations, not raw logs or prompts.

In **GPUs & models**, select a board to inspect the last reported memory use, utilization and allocation state. Refresh the inventory for new readings. Selecting a board only inspects it; it does not reserve hardware. Open a model’s details to start preflight for a supported preset.

## Use your own prompts

For L1 and L2, choose the bundled GSM8K-1319 test set or import your own requests under **Evaluation data**. Use UTF-8 JSON (an array) or JSONL (one object per line). For example:

```jsonl
{"prompt":"Explain why the sky looks blue in one sentence."}
{"messages":[{"role":"user","content":"What is 17 times 23?"}]}
```

- Use exactly one of `prompt`, `question` or `messages` per record. Conversations must end with `user`. Tuning ignores `answer`.
- Limits: 10,000 records, 4 MiB uncompressed and 512 KiB gzipped.

**Where the data goes:** Import saves a copy on the AGH host. Once you approve deployment or a tuning run, the plugin copies **the entire dataset** to the SSH workspace, even if you benchmark only a sample. Deleting the local copy does not delete the remote copy. Remove sensitive data before import.

## Run an L3 experiment

Use L3 to investigate a performance bottleneck and validate a patch. L3 uses **GSM8K-1319 only**. The assistant consults the offline public catalog for research, not to apply existing patches automatically.

In **Public knowledge**, each dot represents one entry. Select a cluster to filter by category, search by title, summary or ID, then open an entry to read its full summary.

**L3 requires a clean Git checkout**, not just a wheel. The reference is `v0.5.22` (`baa9befa3815`), but you can use a different trusted commit, including a nightly build's exact revision. The wizard checks key dependencies against `python/pyproject.toml`; it does not install packages. You also need CUDA-enabled PyTorch, `ninja`, [NVIDIA Nsight Systems](https://developer.nvidia.com/nsight-systems), a tokenizer and `chat_template.jinja`. If discovery misses `nsys`, enter its absolute path. A static match is not a GPU test: S0 verifies startup and requests, and only a completed experiment measures performance and quality.

**Changing commits** requires a new environment check, workspace initialization and S0. Preflight does not guarantee startup or profiling support. S1 and S2 use the source sealed at S0. Public knowledge remains available, but patches from a different commit are not reused. The assistant develops against the selected checkout.

1. **Set the reference.** In **Server setup → L3 setup wizard**, select the model and GPUs, sync GSM8K, check dependencies and launch settings, and run the 41-request smoke test. Once it passes, review the result and select **Seal S0 and enable L3**. The smoke test alone does not enable L3.
2. **Select the assistant.** Open **Server setup → L3 assistant** to [select and test an AGH model](./docs/2026-12-24-agh-model-access.md#connect-an-account). This model analyzes the experiment. It is separate from the SGLang model being benchmarked. A new managed SSH experiment requires this account; sealing S0 does not.
3. **Review permissions.** Open **Deep optimization → New experiment**. Decide what evidence the assistant may receive, whether it may collect additional measurements and whether each patch requires manual approval before GPU testing.
4. **Inspect the results.** Follow the baseline, profiling, research, validation and quality checks. At S7, inspect the report and download any matching patch. Review the patch before applying it elsewhere.

**Use an isolated, non-root SSH account.** Experiments occupy GPUs. Authorized source excerpts and measurements may be sent to the selected model provider and incur charges. Generated code runs with the SSH user's permissions. Static checks are not a sandbox. Keep manual approval enabled unless you accept that risk for this experiment.

## Build from source

The repository includes the PAA engine source in `engine/`, based on upstream `e7f7504bc054f432584f0eb54d95e84194bc95f3`. You do not need a separate checkout, submodule, upstream credentials or Git history.

Build on an Apple silicon Mac or Linux x64 with Node.js ≥ 24.10, Git ≥ 2.29, Python ≥ 3.9 (`python3`), `tar`, npm and pnpm 10.34.5. From the plugin root:

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm test
npm pack
```

`pnpm run build` fetches missing or mismatched platform archives for the pinned release. `npm pack` checks that the offline package is complete before producing `agh-paa-plugin-<version>.tgz`.

For Git distribution, `pnpm run build:market` builds only `dist/index.js`, `client/index.js` and `dist/engine.tar.gz`. Commit those outputs with the source. Do not commit the platform archives.

### Publish a new host runtime

Only maintainers changing Python or its dependencies need `uv`. Review the dependency hashes in `scripts/requirements.lock`, then run `node scripts/images.mjs --release runtime-v2` with a **new** runtime version. This updates `runtime-lock.json` and stages the archives in `dist/`. Verify the builds and publish the three platform archives and `dist/SHA256SUMS` on the matching GitHub release before distributing a plugin that uses those pins. Never replace a published archive. Plugin-only updates reuse the existing runtime release.

### Run focused checks

With Node.js ≥ 24.10, these tests run without a build, AGH, a GPU or a model account:

```sh
node --test test/agh-models.test.mjs test/agh-material.test.mjs
```

For host integration checks, prepare the AGH workspace at `../../agnes-harness`. Run `pnpm run check:activation` after packing. For browser tests, install the browser dependencies and run `pnpm run test:e2e`.

### Update the bundled engine

The drivers need a Git identity for measurement records. [The packager](./scripts/engine.py) creates a new, history-free checkout and verifies its revision and file digest against `CHECKOUT` in [src/release.py](./src/release.py). For engine updates, review the source changes, then update both pins and check compatibility with sealed experiments. Do not copy a working `.git` directory, credentials or run data into `engine/`.

## Contributing

For bug reports, include the plugin version, AGH Extension API version, host OS, SGLang version, mode or stage, and a minimal reproduction. Redact hostnames, private paths, prompts and logs. Never post keys, tokens, model weights or private datasets. For pull requests, describe the observable change and the checks you ran.

## License

The plugin and included PAA engine are licensed under [Apache-2.0](./LICENSE). The bundled [GSM8K](https://github.com/openai/grade-school-math) test data is covered by [OpenAI's MIT license](./assets/gsm8k/LICENSE). The public catalog snapshot is marked CC0-1.0. Model weights and other dependencies retain their own terms.
