import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import inferenceEnv from './inference_env.py'
import history from './capture_history.py'
import roundClock from './round_clock.py'
import graphCoverage from './graph_coverage.py'

// Only the private host copy assembles these commands. LAUNCH is shared by
// first launch and resume; leave worker code/digests and the GPU image intact.
const hooks = [
  ['run_control.py', 'cc70587b578eefe1165845bf2436028200b953ef0b6a6ddebe9d5e20e98c6ca2', [
    ['def owners(token):', `${roundClock}\n${graphCoverage}\ndef owners(token):`],
    ["            status = json.loads(marker.read_bytes())['status']", `            pause = json.loads(marker.read_bytes())
            status = pause['status']
            if status == 'paused' and 'at' in pause and job.is_file():
                display_round(run, item, json.loads(job.read_bytes()), pause['at'])`],
    ["        if any(owners(record['token'])):", `        if any(owners(record['token'])):
            if record.get('clock'):
                import time
                display_round(run, item, record, time.time())`],
    ["        elif job.exists() and item['status']!='failed' and record['stage']==item['next_stage']:", `        elif item.get('status') == 'failed' and item.get('next_stage') == 'S4':
            if graph_coverage(run, record):
                item.update(status='interrupted', required_action=None, control='resume')
        elif job.exists() and item['status']!='failed' and record['stage']==item['next_stage']:`],
    ["            item.update(status='interrupted',required_action=None,control='resume')", `            item.update(status='interrupted',required_action=None,control='resume')
            # The last worker status can still be running after a crash. Without
            # a confirmed stop timestamp, launch.json cannot give a duration.
            info = item.get(record['stage'].lower())
            if info:
                info.pop('round_elapsed_minutes', None)`],
    ['def launch_stage(stage_name, argv, **options):', 'def launch_stage(stage_name, argv, *, clock=None, **options):'],
    ['    temp.write_text(json.dumps(record))', `    if clock:
        record['clock'] = clock
    temp.write_text(json.dumps(record))`],
    // Accept exact predecessors with equivalent Git setup or comment-only changes.
    // Still run today's trusted worker, never code or a digest supplied by a client.
    ["    if (name!=stage or hashlib.sha256(worker.encode()).hexdigest()!=record['digest']", `    current = hashlib.sha256(worker.encode()).hexdigest()
    predecessors = {
        '5dd88a1695c1079f5b97392881087bde7fccaee2a00392acc24d9a1714720ada': ('1001b252cefdc568642b2f38b82a30f4b114dbaf28af59d97b9675a2b4313421',),
        'b3a29b29d60a5a8c859eed1d7b556371b293c90850cffe78c23d1fb62bb3ae7b': ('d0b639f91bd7166d7be0132517bfdb798ad2e5dcf2aa55b65d49f920b2abb646',
                                                                             'b7fd167c212b814ab7add79051eb086e6f1a6d63b8964e631646ce0f615f8e4f'),
        '1a2f34346d3b6cc574df5ed9bd524aa7b8958efbf902ff9ff61e883f95faac6c': ('f012486aca5e670835de323f9182160ae364c04c111f3cfc547e760b25c82f6b',
                                                                             'b977ae9e978da54c83ba7153a5fc01addb5cbc2ce8ad825d7012c8cbd6310ff2'),
        'a8f10f3f19f868fbfc22e65a26e886b6d9dc9af06c3532dde8279eff3a3c8855': ('3c737e696e14ab9dec418014b2092c689a50ca5ea803685b01c8f8443dccf840',
                                                                             '13946076cf32d9959ba29f801b3116d2e4d2d0a3e009ddcf69caf5710bb14d8c'),
    }
    if (name!=stage or record['digest'] not in (current, *predecessors.get(current, ()))`],
    ['    for path in partial:', `    if name == 'S4' and (work/'status.json').is_file() and not marker.exists():
        if json.loads(checked(work/'status.json').read_bytes()).get('status') == 'failed':
            if partial:
                raise ValueError('S4 存在未完成测量，不能转录图覆盖。')
            restore_graph_coverage(run, record, archive)
    clock = record.get('clock')
    if marker.exists():
        pause = json.loads(marker.read_bytes())
        if pause.get('status') == 'paused' and 'at' in pause:
            clock = round_clock(run, name, cid, clock, pause['at'])
    for path in partial:`],
    ['                     cwd=binary.parent.parent,', '                     clock=clock, cwd=binary.parent.parent,'],
    ['def launch_stage(', `${inferenceEnv}\ndef launch_stage(`],
    ['    directory = Path(argv[4])', `    directory = Path(argv[4])
    raw = (directory/'site.json').read_bytes()
    if hashlib.sha256(raw).hexdigest() != json.loads((directory/'state.json').read_bytes())['site_sha256']:
        raise ValueError('任务配置已变化，停止启动')
    path = _inference_path(json.loads(raw)['python'], os.environ.get('PATH', ''))
    env = dict(os.environ, PATH=path)`],
    ['subprocess.Popen(argv, **options)', 'subprocess.Popen(argv, env=env, **options)'],
    ['env=dict(os.environ,PAA_JOB_TOKEN=token)', 'env=dict(env,PAA_JOB_TOKEN=token)'],
  ]],
  ['research_capture.py', '0624bbc177cbbe777809b13092367fe3858cac57adbb92c9f820e2513b93f6c3', [
    ['def capture(', `${inferenceEnv}\ndef capture(`],
    ["    env['PYTHONDONTWRITEBYTECODE']", `    env['PATH'] = _inference_path(site['python'], env.get('PATH', ''))
    env['PYTHONDONTWRITEBYTECODE']`],
  ]],
  ['dev_probe.py', '1dec7388516f77645d36475ed353e304f98215b3647e0d26be78471e7c9f10a5', [
    ['def measure(', `${inferenceEnv}\ndef measure(`],
    ['    env.update(PAA_DEV_MODEL_DIR=', `    env['PATH'] = _inference_path(site['python'], env.get('PATH', ''))
    env.update(PAA_DEV_MODEL_DIR=`],
  ]],
]

export const remoteInterpreter = ['shlex.join(["python3", "-", *args])',
  'os.getenv("PAA_REMOTE_COMMAND", "python3 -I -S -B") + " " + shlex.join(["-", *args])']
const localSnapshot = ['paa.py', '7761a219d6c4fb577870e07a11ee270afb24379d0796922c6fb8ad3e25f21b61', [
  remoteInterpreter,
  ['    return rows[0]', `    from .capture_history import local_history
    row = rows[0]
    if row.get('capture_policy') == 'on_demand' and row.get('s3'):
        row['s3']['capture_history'] = local_history(row['run_id'])
    return row`],
]]
export const inferenceRevision = createHash('sha256').update(JSON.stringify([hooks, localSnapshot])).update(history).digest('hex')

export async function installInference(dir, managed = false) {
  await writeFile(join(dir, 'api/capture_history.py'), history, { mode: 0o600, flag: 'wx' })
  for (const [name, hash, replacements] of managed ? hooks : [...hooks, localSnapshot]) {
    const path = join(dir, 'api', name)
    let body = await readFile(path, 'utf8')
    if (createHash('sha256').update(body).digest('hex') !== hash) throw Error(`PAA_INFERENCE_VERSION: ${name}`)
    for (const [before, after] of replacements) {
      if (!body.includes(before)) throw Error(`PAA_INFERENCE_HOOK: ${name}`)
      body = body.replace(before, () => after)
    }
    await writeFile(path, body)
  }
}
