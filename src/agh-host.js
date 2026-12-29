import { remoteInterpreter } from './inference-host.js'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import flow from './agh_flow.py'
import runs from './agh_runs.py'
import remote from './agh_remote.py'
import demand from './agh_demand.py'

// Adapt only the extracted, per-user host engine. The archive and verified GPU
// installation stay byte-identical. Reject a new engine until the hooks are audited.
const sources = { 'api/agh_flow.py': flow, 'api/agh_runs.py': runs, 'api/agh_remote.py': remote, 'api/agh_demand.py': demand }
const sha = text => createHash('sha256').update(text).digest('hex')
const policies = `    optimization: Literal['autonomous']
    attempts: int = Field(default=3, ge=1, le=5, strict=True)
    hours: int = Field(default=6, ge=1, le=24, strict=True)
    sourceConsent: Literal['yes', 'no'] = 'no'
    approval: Literal['manual', 'auto'] = 'manual'
    executionConsent: Literal['yes'] | None = None
`
const edits = [
  ['api/paa_s3.py', '4b4dbcb771ee7780bc65a1575ccf5ecd1d5d9e16f1098df0cc668a803360db8e', [
    ['代理依据用户授权：DeepSeek 复核当前 S3 证据。', '代理依据用户授权：AGH 后台模型复核当前 S3 证据。'],
  ]],
  ['api/opencode_stage.py', '6d6f586f557bb28b5ab5ce9ddf53a765c9496c11944b203b17b1145888c1f72d', [
    ['def run_review_cli(command):', '', 'def ask_reviewer('],
    ['        with tempfile.TemporaryDirectory()', `        from .agh_flow import review
        answer = json.loads(review(prompt, agent))
`, '        reason = answer.get('],
  ]],
  ['api/auto_drive.py', 'b39ac48484d7558d4a4af6f6902a0e1142e50a22ad20ac908d690f2d4659c0e0', [
    ["print(json.dumps(dict(status='research')))", `print(json.dumps(dict(status='research', auto_capture=state.get('auto_capture'), capture_policy=state.get('capture_policy'), task_managed=bool(state.get('task_owner')))))`],
    ['    from .development import develop, enabled\n    from .opencode_stage', `    from .agh_flow import dispatch
    result = paa._run_paa(CANDIDATE_POLICY, [os.environ['PAA_RUNS_ROOT'], run_id], '核对候选来源失败')
    return dispatch(run_id, result, prepare_legacy_candidate)


`, 'def prepare_legacy_candidate('],
    ['        from .development import develop, enabled', `        from .agh_flow import develop
`, '        return develop(run_id)'],
    ['    cli = env.get("PAA_OPENCODE_BIN")', `    env.update(PYTHONIOENCODING='utf-8', PAA_MANAGED_DRIVE='1')
`, '    return env'],
  ]],
  ['api/s3_auto.py', '1e1836fcb73a2c56c6b5874dd5f9a28cf903b14cfa4c6400c615a2b59396970c', [
    ['from .dev_probe import check_or_repair', 'from .agh_remote import check_or_repair'],
  ]],
  ['api/paa_s67.py', 'efbce9c1eaa77aa203ce2909996a3d544328d54ad85226afbd1ce300ce3daca4', [
    // Keep these checks out of S67_COMMON: historical checkpoints pin S6_WORKER.
    ['S67_PROGRESS = S67_COMMON + DEV_DELIVERY + r"""', `_S6_START_CHECKS = r"""
def s6_job_exists(run):
    import os
    return any(os.path.lexists(run/name) for name in (
        '.api-job.json', '.api-job.tmp', '.api-pause.json', '.api-deleted'))


def s6_paths_safe(run, cid, work):
    dest = run/'cand'/cid/'S6'
    try:
        return (re.fullmatch('[A-Z][A-Z0-9_]{1,63}', cid)
                and work.resolve() == work and dest.resolve() == dest)
    except (OSError, RuntimeError):
        return False


def s6_empty_failure(run, cid):
    # Only the exact pre-launch failure marker and an empty log can be retired.
    import os
    work = s6_work(run, cid)
    try:
        if (s6_job_exists(run) or not s6_paths_safe(run, cid, work)
                or os.path.lexists(run/'cand'/cid/'S6')
                or {f.name for f in work.iterdir()} != {'status.json', 'worker.log'}):
            return False
        status, log = work/'status.json', work/'worker.log'
        if any(f.is_symlink() or not f.is_file() or f.stat().st_nlink != 1 for f in (status, log)):
            return False
        expected = b'{"status":"failed","step":"start_worker"}'
        return log.stat().st_size == 0 and status.stat().st_size == len(expected) and status.read_bytes() == expected
    except (OSError, RuntimeError):
        return False
"""


S67_PROGRESS = S67_COMMON + _S6_START_CHECKS + DEV_DELIVERY + r"""`],
    [`    step = worker['step']
    if current in ('queued', 'running'):`, `    step = worker['step']
    if (current == 'failed' and step == 'start_worker' and s6_empty_failure(run, cid)
            and flock_owner(run/'.api-s6.lock', write_lock_owners()) is None):
        current, step = 'pending', None
    if current in ('queued', 'running'):`],
    [`START_S6 = LAUNCH + S67_COMMON + r"""
import fcntl`, `START_S6 = LAUNCH + S67_COMMON + _S6_START_CHECKS + r"""
import os
import fcntl`],
    [`        elif work.exists() or dest.exists():
            emit('conflict',reason='existing_s6_evidence')
        else:
            driver=Path(driver_arg).resolve(strict=True)
            work.mkdir(parents=True)`, `        elif s6_job_exists(run):
            emit('conflict', reason='已有任务或暂停记录，保留现场。')
        elif (not s6_paths_safe(run, cid, work) or os.path.lexists(dest)
              or (os.path.lexists(work) and not s6_empty_failure(run, cid))):
            emit('conflict', reason='existing_s6_evidence')
        else:
            # Check under the stage lock before writing queued state. launch_stage checks again.
            try:
                driver = Path(driver_arg).resolve(strict=True)
                raw = (run/'site.json').read_bytes()
                if hashlib.sha256(raw).hexdigest() != state['site_sha256']:
                    raise ValueError()
                python = json.loads(raw)['python']
                _inference_path(python)
                if not driver.is_file() or not Path(python).is_file() or not os.access(python, os.X_OK):
                    raise ValueError()
            except (OSError, KeyError, TypeError, ValueError, RuntimeError):
                emit('conflict', reason='S6 启动前检查未通过，请核对原配置、驱动和推理 Python 路径。')
                sys.exit()
            if os.path.lexists(work):
                import uuid
                if not s6_empty_failure(run, cid):
                    emit('conflict', reason='existing_s6_evidence')
                    sys.exit()
                work.rename(run/('.s6-start-failed-' + uuid.uuid4().hex))
            work.mkdir(parents=True)`],
  ]],
  ['api/paa.py', '7761a219d6c4fb577870e07a11ee270afb24379d0796922c6fb8ad3e25f21b61', [
    remoteInterpreter,
    ['class PAARunCreate(CaptureRequest):', `from . import agh_runs

class PAARunCreate(CaptureRequest):
${policies}`],
    ['    selected = {**SUPPORTED_TASK_PROFILE, **request.model_dump()}  # 传递用户实际提交的卡数。', `    try:
        agh_runs.check_policy(request)
    except agh_runs.StageReviewError as exc:
        raise HTTPException(422, str(exc)) from exc
    selected = {**SUPPORTED_TASK_PROFILE, **request.model_dump(exclude_none=True, include={'model','objective','gpu_num','auto_capture','capture_policy'})}`],
    ['    from .development import enabled\n    result = await asyncio.to_thread(_run_paa, script', '    result = await asyncio.to_thread(_run_paa, script'],
    ['    return {**result, "development_enabled": enabled()}', `    return {**result, "development_enabled": agh_runs.available()}`],
    ['    retry = LOG_ROOT / result["run_id"] / "launch-failed"', `    if not result['created']:
        agh_runs.check_retry(result['run_id'], request)
    retry = LOG_ROOT / result["run_id"] / "launch-failed"`],
    ['    from .auto_drive import LOG_ROOT, driver_env, start_driver  # 提交前核对自动复核配置。', '    from .auto_drive import LOG_ROOT, driver_env'],
    ['            await asyncio.to_thread(start_driver, result["run_id"], env)', `            if result['created']:
                agh_runs.create(result['run_id'], request, result)
            await asyncio.to_thread(agh_runs.launch, result["run_id"], env)`],
    ['    return await asyncio.to_thread(_read_snapshot, run_id)\n', '    return agh_runs.describe(await asyncio.to_thread(_read_snapshot, run_id))\n'],
    ['    return await asyncio.to_thread(_read_snapshot, run_id, report=True)\n', '    return agh_runs.describe(await asyncio.to_thread(_read_snapshot, run_id, report=True))\n'],
    ['        row = _read_snapshot(run_id)\n        if row.get("task_managed"):', `        row = agh_runs.describe(_read_snapshot(run_id))
        if command == 'resume' and not row.get('task_managed'):
            agh_runs.resume(run_id, row)
        if row.get("task_managed"):`],
    ['        if waiting:  # 排队恢复不启动第二个推进器。', `        if waiting:
            if command == 'pause':
                agh_runs.pause(run_id)
            else:
                with agh_runs.restarting(run_id):
                    return dict(run_id=run_id, **result)`],
    ['        if command == "pause":\n            _stop_driver(run_id)', `        if command == "pause":
            _stop_driver(run_id)
            agh_runs.pause(run_id)`],
    ['    if managed and result["status"] == "queued":\n        start_driver(run_id, env, resume=True)', `    if managed and result["status"] == "queued":
        with agh_runs.restarting(run_id):
            start_driver(run_id, env, resume=True)`],
    ['                start_driver(run_id, env, resume=True)', `                with agh_runs.restarting(run_id):
                    start_driver(run_id, env, resume=True)`],
    ['    return {"run_id": run_id, "deleted": True}', `    agh_runs.forget(run_id)
    return {"run_id": run_id, "deleted": True}`],
    ['        if (row.get("s3") or {}).get("blocked") and row.get("status")=="needs_human":', `        if (row.get("s3") or {}).get("blocked") and row.get("status")=="needs_human":
            if API_CREATED_RUN_ID.fullmatch(rid) and row.get("managed") and row.get("next_stage") == "S3" and agh_runs.read(rid):
                row["control"] = "pause" if is_active("paa:" + rid) else "resume"`],
  ]],
  ['tools/drive_run.py', 'defe0def6cd086fab9492aa484999db960ca06767bc1fda5feb857f009b4e0c1', [
    ['review_stage, run_review_cli', 'review_stage'],
    ['from api.s3_auto import auto_review_s3', 'from api.s3_auto import auto_review_s3\nfrom api import agh_flow'],
    ['        result = run_review_cli([', `        if agh_flow.call('review', prompt) != 'PASS':
`, '            raise Refuse("DeepSeek 未明确'],
    ['    deadline = time.time() + args.max_hours * 3600', `    deadline = float(os.getenv('PAA_AGH_DEADLINE') or time.time() + args.max_hours * 3600)`],
    // Upstream code 3 also means a normal human gate, which still consumes time.
    ['        if status in ("paused", "pausing", "stopped", "interrupted") or action == "resume_s5":', `        if status in ("stopped", "interrupted") or action in ("resume_s5", "review_s5_interruption"):
            log("任务中断，停止自动推进并保留现场")
            return 6
        if status in ("paused", "pausing"):`],
    ['                    if os.getenv("PAA_MANAGED_DRIVE") == "1" or snapshot.get("candidate_policy") == "research_only":', `                    log(agh_flow.review_candidate(run_id, auto_review_s3, os.environ["PAA_AGH_PORT"]))
`, '                except StageReviewError as refusal:'],
    ['sys.exit(main() if acquired else 0)', 'sys.exit(agh_flow.drive(main) if acquired else 0)'],
    ['        if action:\n            # 复核并登记', `        if time.time() >= deadline:
            return 2
        if action:
            # 复核并登记`],
    ['        step = step_plan[0]', `        if time.time() >= deadline:
            return 2
        step = step_plan[0]`],
  ]],
]
export const agentRevision = sha(JSON.stringify([edits, sources, installAgent.toString()]))

export async function installAgent(dir) {
  for (const [name, content] of Object.entries(sources)) {
    await writeFile(join(dir, name), content, { mode: 0o600, flag: 'wx' })
  }
  for (const [name, hash, hooks] of edits) {
    const file = join(dir, name)
    let body = await readFile(file, 'utf8')
    if (sha(body) !== hash) throw Error(`PAA_AGENT_VERSION: ${name}`)
    body = body.replaceAll('\r\n', '\n')
    for (const [prefix, replacement, suffix] of hooks) {
      const start = body.indexOf(prefix)
      const end = suffix ? body.indexOf(suffix, start + prefix.length) : start + prefix.length
      if (start < 0 || end < 0 || start !== body.lastIndexOf(prefix)) throw Error(`PAA_AGENT_HOOK: ${name} ${prefix}`)
      body = body.slice(0, start) + replacement + body.slice(end)
    }
    if (name === 'tools/drive_run.py') body = body.replaceAll('PAA_OPENCODE_BIN', 'PAA_AGH_PORT')
    await writeFile(file, body.replaceAll('DeepSeek', 'AGH'))
  }
}
