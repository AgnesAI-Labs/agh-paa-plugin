#!/usr/bin/env bash
# 新增：只启动本机 API，沿用调用方提供的环境，不安装依赖或提交实验。
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

# 新增：配置了站点且调用方未设置驱动时，使用本仓库的正式入口。
if [[ -n "${PAA_SITE_CONFIG:-}" && -z "${PAA_DRIVER+x}" ]]; then
    export PAA_DRIVER="$PWD/drivers/source-override-code/bin/run.py"
fi

exec python3 -m uvicorn api.main:app --host "${PAA_HOST:-127.0.0.1}" --port "${PAA_PORT:-8000}"
