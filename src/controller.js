import { execFile, spawn } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import lock from '../runtime-lock.json' with { type: 'json' }
import { downloadRuntime, verifyArchive } from './runtime-download.js'
import { systemTool } from './host.js'

const image = { ...lock.images['linux-x64'], version: lock.version }
const directory = `.agh-paa-python-${image.sha256}`
const root = `"$HOME/${directory}"`
const run = promisify(execFile)
const ssh = () => systemTool('OpenSSH/ssh.exe', 'ssh')

// The login shell sees only constants from the signed plugin, never a draft path.
export const pythonCommand = `if [ -x ${root}/bin/python3.12 ]; then
  test ! -L ${root} && test "$(stat -c %u:%a ${root})" = "$(id -u):700" || exit 126
  py=${root}/bin/python3.12
  printf '%s  %s\\n' ${image.executableSha256} "$py" | sha256sum -c - >/dev/null || exit 126
elif command -v python3.12 >/dev/null; then py=python3.12; else py=python3; fi; exec "$py" -I -S -B`
const systemCheck = `set -eu; test "$(uname -sm)" = 'Linux x86_64'; command -v tar >/dev/null; command -v sha256sum >/dev/null; command -v flock >/dev/null; test -w "$HOME"; test -n "$HOME"; test "$(cd "$HOME" && pwd -P)" = "$HOME"; test "$(stat -c %u "$HOME")" = "$(id -u)"; test -z "$(find "$HOME" -maxdepth 0 -perm /022 -print)"`

export async function controllerPlan(args, signal) {
  const script = `${systemCheck}; printf '%s\\n' "$HOME"; df -Pk "$HOME" | awk 'END {print $4}'`
  const { stdout } = await run(ssh(), args(script), { signal, timeout: 15000, maxBuffer: 4096, windowsHide: true })
  const [home, free, extra] = stdout.trimEnd().split('\n')
  if (!/^\/[^\p{Cc}\p{Cf}]+$/u.test(home) || !/^\d+$/.test(free) || extra !== undefined) throw Error('PAA_CONTROLLER_PROBE')
  const freeBytes = Number(free) * 1024
  const requiredBytes = 384 * 1024 ** 2
  const target = `${home}/${directory}`
  return { mode: 'controller', base: home, target, python: '', sourcePath: '', commit: '', requiredBytes, freeBytes,
    packages: [`CPython ${lock.python} · Linux x86_64`, image.sha256], origins: ['AGH / github.com/AgnesAI-Labs/agh-paa-plugin'],
    issues: freeBytes >= requiredBytes ? [] : ['磁盘可用空间不足。'], managed: [] }
}

async function linuxArchive(cache, signal) {
  const bundled = fileURLToPath(new URL(image.file, import.meta.url))
  const cached = join(cache, image.file)
  for (const path of [bundled, cached]) {
    if (await lstat(path).catch(e => { if (e.code !== 'ENOENT') throw e })) {
      await verifyArchive(path, image, signal)
      return path
    }
  }
  await mkdir(cache, { mode: 0o700, recursive: true })
  const staging = `${cached}.part`
  await rm(staging, { force: true })
  try {
    await downloadRuntime(image, staging, signal)
    await rename(staging, cached)
    return cached
  } finally {
    await rm(staging, { force: true })
  }
}

export async function bootstrapController(args, cache, signal) {
  const path = await linuxArchive(cache, signal)
  const script = `${systemCheck}
umask 077
cd "$HOME"
exec 9<.
flock -n 9
out=${root}
tmp=$(mktemp -d "$HOME/.paa-python.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
cat > "$tmp/archive"
printf '%s  %s\\n' ${image.sha256} "$tmp/archive" | sha256sum -c - >/dev/null
if [ ! -e "$out" ] && [ ! -L "$out" ]; then
  mkdir "$tmp/root"
  tar -xzf "$tmp/archive" --no-same-owner -C "$tmp/root"
  "$tmp/root/bin/python3.12" -I -S -B -c 'import sys,ssl,venv,tomllib; assert sys.version.split()[0]=="${lock.python}"'
  mv -Tn "$tmp/root" "$out"
fi
test ! -L "$out"; test "$(stat -c %a "$out")" = 700
printf '%s  %s\\n' ${image.executableSha256} "$out/bin/python3.12" | sha256sum -c - >/dev/null
"$out/bin/python3.12" -I -S -B -c 'import sys,ssl,venv,tomllib; assert sys.version.split()[0]=="${lock.python}"'`
  const child = spawn(ssh(), args(script), { signal, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
  const done = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', code => code === 0 ? resolve() : reject(Error('PAA_CONTROLLER_INSTALL')))
  })
  await Promise.all([pipeline(createReadStream(path), child.stdin, { signal }), done])
}
