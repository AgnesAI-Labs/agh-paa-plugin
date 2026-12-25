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
  ['run_control.py', '09ef1c58a3aea257635c17f5006ea369f83ff144cf4acb01e57024901d7ae01d', [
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
    // Only the audited 04f05ee3 -> e7f7504 Git environment change is compatible.
    // Still run today's trusted worker, never code or a digest supplied by a client.
    ["    if (name!=stage or hashlib.sha256(worker.encode()).hexdigest()!=record['digest']", `    current = hashlib.sha256(worker.encode()).hexdigest()
    predecessor = {
        'd0b639f91bd7166d7be0132517bfdb798ad2e5dcf2aa55b65d49f920b2abb646': 'b7fd167c212b814ab7add79051eb086e6f1a6d63b8964e631646ce0f615f8e4f',
        'f012486aca5e670835de323f9182160ae364c04c111f3cfc547e760b25c82f6b': 'b977ae9e978da54c83ba7153a5fc01addb5cbc2ce8ad825d7012c8cbd6310ff2',
        '3c737e696e14ab9dec418014b2092c689a50ca5ea803685b01c8f8443dccf840': '13946076cf32d9959ba29f801b3116d2e4d2d0a3e009ddcf69caf5710bb14d8c',
    }
    if (name!=stage or record['digest'] not in (current, predecessor.get(current, current))`],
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
  ['research_capture.py', '0a95d2c039827008c15a5cf32279729736e82a3f8b1abcc530771cb61cccdcbc', [
    ['def capture(', `${inferenceEnv}\ndef capture(`],
    ["    env['PYTHONDONTWRITEBYTECODE']", `    env['PATH'] = _inference_path(site['python'], env.get('PATH', ''))
    env['PYTHONDONTWRITEBYTECODE']`],
  ]],
  ['dev_probe.py', 'f9c7c51f41a2fa60593c4b6bea31971efbbb6619937c6adc0a73a794829b68d6', [
    ['def measure(', `${inferenceEnv}\ndef measure(`],
    ['    env.update(PAA_DEV_MODEL_DIR=', `    env['PATH'] = _inference_path(site['python'], env.get('PATH', ''))
    env.update(PAA_DEV_MODEL_DIR=`],
  ]],
]

const localSnapshot = ['paa.py', 'dc0977b33cbeb86de2c37db04fddf2e4793cb270027a755e03e6ea4afd7fa46e', [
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
