import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Only adapt the privately extracted AGH host copy. The original snapshot,
// GPU installation, phase checks, prompts and SSH/local restrictions are unchanged.
const calls = [
  ['api/opencode_stage.py', 'afd3623540dd4ba83e84bd45f09d2fe7b4bd20ba1f0baca95619d34d626b8c60',
    'command, cwd=Path(__file__)', '_review_command(command), cwd=Path(__file__)'],
  ['api/development.py', '8041be76b4a052c4f125735df3c0298c7d2ff624f9df97b0a584bbbb8bec55db',
    'run_child(command, cwd=workspace', 'run_child(_review_command(command), cwd=workspace'],
  ['tools/drive_run.py', 'dccce1eb884c39244ddf02f61059997534e0131d56b372ac6b1040afedb83504',
    '    deadline = time.time() + args.max_hours * 3600',
    `    deadline = time.time() + args.max_hours * 3600
    os.environ['PAA_DRIVE_DEADLINE'] = str(deadline)`],
]
const prelude = `import os as _review_os

def _review_command(argv):
    env = _review_os.environ
    return [env['PAA_REVIEW_NODE'], env['PAA_REVIEW_WORKER'], env['PAA_REVIEW_STATE'], env['PAA_REVIEW_ID'],
            env.get('PAA_DRIVE_DEADLINE', ''), *argv[1:]]

`
const worker = PAA_REVIEW_BRIDGE
export const hostRevision = createHash('sha256').update(worker).update(prelude).update(JSON.stringify(calls)).digest('hex')
export const workerName = 'agh-review.mjs'

export async function installReviewBridge(dir) {
  await writeFile(join(dir, workerName), worker, { mode: 0o600, flag: 'wx' })
  for (const [file, expected, source, target] of calls) {
    const path = join(dir, file)
    const body = await readFile(path, 'utf8')
    if (createHash('sha256').update(body).digest('hex') !== expected || !body.includes(source)) {
      throw Error('PAA_REVIEW_ENGINE_INCOMPATIBLE')
    }
    await writeFile(path, (file.startsWith('api/') ? prelude : '') + body.replace(source, target))
  }
}
