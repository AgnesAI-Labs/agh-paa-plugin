"""控制台任务复用独立推进器。每个实验的日志和进程相互隔离。"""
import os
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
LOG_ROOT = ROOT / "data" / "auto-drive"


# 新增：先在实验主机识别任务，再决定是否需要读取旧版安装材料。
CANDIDATE_POLICY = r"""
import json, re, sys
from pathlib import Path
root, rid = sys.argv[1:]
run = Path(root).resolve()/rid
if not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}', rid) or run.is_symlink():
    sys.exit(4)
state = json.loads((run/'state.json').read_bytes())
policy = state.get('candidate_policy')
if policy is None:
    print(json.dumps(dict(status='legacy')))
elif policy != 'research_only':
    print(json.dumps(dict(status='conflict', reason='无法识别任务的开发方式')))
else:
    print(json.dumps(dict(status='research')))
"""


def prepare_candidate(run_id):
    # 修改：新任务始终交给本轮开发流程。没有可用的 AI 时保留原版并暂停。
    from . import paa
    from .development import develop, enabled
    from .opencode_stage import StageReviewError
    result = paa._run_paa(CANDIDATE_POLICY, [os.environ['PAA_RUNS_ROOT'], run_id], '核对候选来源失败')
    if result['status'] == 'legacy':
        return prepare_legacy_candidate(run_id)
    if result['status'] != 'research':
        raise StageReviewError(result.get('reason') or '无法识别任务的开发方式')
    if not enabled():
        raise StageReviewError('AI 自主开发不可用，请在同机 Linux 环境启用开发并配置 OpenCode')
    return develop(run_id)


def prepare_legacy_candidate(run_id):
    # 修改：只装载登记过且通过指纹核验的包，实际适用性由实验主机核对。
    from . import paa
    from .opencode_stage import StageReviewError
    from .candidate_profiles import PROFILES
    packages = {}
    for cid, profile in PROFILES.items():
        if not re.fullmatch('[A-Z][A-Z0-9_]{1,63}',cid):
            raise StageReviewError("补丁编号不合法")
        folder = ROOT / 'delivery' / (cid.lower().replace('_','-') + '-inputs')
        files = {name: (folder / name).read_bytes() for name in (
            "manifest.json", "implementation-evidence.json", "micro.py", "patch.py", "signature-map.json")}
        manifest = json.loads(files['manifest.json'])
        expected = {Path(k).name:v for k,v in manifest['pins'].items()}
        expected['manifest.json'] = profile['manifest_sha256']
        expected['implementation-evidence.json'] = profile['implementation_sha256']
        if any(hashlib.sha256(data).hexdigest()!=expected.get(name) for name,data in files.items()):
            raise StageReviewError(f"{cid} 候选输入校验失败")
        if profile.get('candidate_source_sha256'):
            manifest['candidate_source_sha256'] = profile['candidate_source_sha256']
        files['manifest.json'] = json.dumps(manifest,indent=2).encode()
        packages[cid] = files
    result = paa._run_paa("packages = " + repr(packages) + "\n" + INSTALL_INPUTS,
                          [os.environ["PAA_RUNS_ROOT"],run_id],"准备候选输入失败")
    # 新增：仅在确实没有可复用的候选时交给开发 Agent。校验冲突不会触发开发。
    if result["status"] == "no_candidate":
        from .development import develop, enabled
        if not enabled():
            raise StageReviewError(result["reason"])
        return develop(run_id)
    if result["status"] == "conflict":
        raise StageReviewError(result["reason"])


from .candidate_profiles import COMPATIBILITY
from .paa_s4 import KERNEL_MATCH

# 修改：沿用同一条本机或 SSH 脚本，在实验主机核对本轮数据，安装前不写候选文件。
INSTALL_INPUTS = COMPATIBILITY + KERNEL_MATCH + r"""
import csv, fcntl, hashlib, json, re, sys, tempfile
from collections import defaultdict
from pathlib import Path


def filter_profiles(run, state, site, eligible):
    # 新增：旧任务未生成初筛目录时仍由原来的 S3 复核决定。
    bundle = run/'S3/api-screening'
    if not bundle.exists() and not bundle.is_symlink():
        return eligible
    summary = bundle/'summary.json'
    kernels, profile = run/'S2/kernels.csv', run/'S2/breakdown.json'
    if any(path.resolve()!=path for path in (summary, kernels, profile)):
        raise ValueError('筛选输入被重定向')
    evidence = state['stages']['S2']['evidence']
    hashes = {name:hashlib.sha256((run/name).read_bytes()).hexdigest()
              for name in ('S2/kernels.csv','S2/breakdown.json')}
    if any(evidence.get(name)!=digest for name,digest in hashes.items()):
        raise ValueError('S2 文件指纹变化')
    hashes['site.json'] = state['site_sha256']
    data = json.loads(profile.read_bytes())
    if (json.loads(summary.read_bytes())['source_sha256']!=hashes or data['coverage_pass'] is not True
            or not 95 <= data['coverage_pct'] <= 100):
        raise ValueError('初筛或覆盖率无效')
    minimum = site['gates']['hit_gain_bound_min']
    if type(minimum) not in (float, int) or not 0 <= minimum <= 1:
        raise ValueError('收益门槛无效')
    matched = []
    for cid in eligible:
        package = packages[cid]
        spec = json.loads(package['manifest.json'])
        rows = matched_kernel_rows(kernels, package['signature-map.json'], spec)
        share = sum(row['pct_gpu'] for row in rows)/100
        if not 0 <= share <= 1 or any(not 0 <= row['pct_gpu'] <= 100 for row in rows):
            raise ValueError('命中占比无效')
        if share > 0 and share >= minimum:
            matched.append(cid)
    return matched


root, rid = sys.argv[1:]
if not re.fullmatch(r'\d{8}-api-[0-9a-f]{24}', rid):
    sys.exit(4)
run = Path(root).resolve() / rid
if run.is_symlink() or not run.is_dir():
    sys.exit(4)
with (run/'.drive.lock').open('a') as guard:
    fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
    state = json.loads((run/'state.json').read_bytes())
    # 新增：即使从旧入口调用，新任务也不安装任何固定包。
    if state.get('candidate_policy') is not None:
        print(json.dumps(dict(status='conflict', reason='新任务只能使用本轮自主开发的补丁')))
        sys.exit()
    raw = (run/'site.json').read_bytes()
    site = json.loads(raw)
    base = json.loads((run/'sglang-source.json').read_bytes())['state']
    dest = run/'S3/candidates'
    if ((run/'.api-deleted').exists() or 'S2' not in state['stages'] or 'S3' in state['stages']
            or dest.is_symlink() or hashlib.sha256(raw).hexdigest()!=state['site_sha256']):
        print(json.dumps(dict(status='conflict', reason='S3 阶段或冻结配置已变化')))
    else:
        # 新增：保留手工准备的其他候选，已登记的包不能绕过适配校验。
        eligible = compatible_candidates(site,base)
        existing = {p.parent.name for p in dest.glob('*/manifest.json')}
        if any(cid in profiles and cid not in eligible for cid in existing):
            print(json.dumps(dict(status='conflict', reason='已有候选不符合本轮的模型、精度、卡数或源码版本')))
            sys.exit()
        # 新增：只筛选待安装的固定包，保留已有候选。证据异常不能当作零命中。
        pending = [cid for cid in eligible if cid not in existing]
        if any((dest/cid).exists() or (dest/cid).is_symlink() for cid in pending):
            print(json.dumps(dict(status='conflict', reason='固定候选目录不完整，已保留现场')))
            sys.exit()
        try:
            eligible = filter_profiles(run, state, site, pending) if pending else []
        except (OSError, ValueError, TypeError, KeyError, AttributeError, csv.Error):
            print(json.dumps(dict(status='conflict', reason='S2 证据或 S3 初筛校验失败，已保留现场')))
            sys.exit()
        if not eligible and not existing:
            print(json.dumps(dict(status='no_candidate', reason='暂无同时匹配当前配置和本轮热点的已验证补丁')))
            sys.exit()
        for cid in eligible:
            dest.mkdir(exist_ok=True)
            with tempfile.TemporaryDirectory(dir=run/'S3') as tmp:
                draft = Path(tmp)/cid
                draft.mkdir()
                for name,data in packages[cid].items():
                    (draft/name).write_bytes(data)
                draft.rename(dest/cid)
        print(json.dumps(dict(status='prepared')))
"""


def driver_env():
    # 新增：继承服务的参考实验和连接配置，禁止切换到脚本的旧默认主机。
    env = os.environ.copy()
    if not all(env.get(k) for k in ("PAA_RUN_DIR", "PAA_RUNS_ROOT", "PAA_DRIVER")):
        raise HTTPException(503, "自动推进缺少参考实验或驱动配置")
    cli = env.get("PAA_OPENCODE_BIN") or shutil.which("opencode")
    if not cli and env.get("LOCALAPPDATA"):
        cli = str(Path(env["LOCALAPPDATA"]) / "PAA/OpenCode/v2.5.1/opencode.exe")
    if not cli or not shutil.which(cli):
        raise HTTPException(503, "自动复核工具不可用，请配置 PAA_OPENCODE_BIN")
    env.update(PAA_OPENCODE_BIN=shutil.which(cli), PYTHONIOENCODING="utf-8", PAA_MANAGED_DRIVE="1")
    return env


def start_driver(run_id, env, *, resume=False):
    # 新增：只接受服务生成的实验号，用户主动续跑时才重启本任务的推进器。
    if not re.fullmatch(r"\d{8}-api-[0-9a-f]{24}", run_id):
        raise HTTPException(500, "自动推进收到无效实验号")
    folder = LOG_ROOT / run_id
    log = folder / "driver.log"
    try:
        folder.mkdir(parents=True, exist_ok=True)
        with log.open("ab" if resume else "xb") as output:
            subprocess.Popen(
                [sys.executable, "-u", "-m", "tools.drive_run", "--run", run_id, "--max-hours", "24"],
                cwd=ROOT, env={**env, "PAA_AUTO_RUN_ID": run_id}, stdin=subprocess.DEVNULL,
                stdout=output, stderr=subprocess.STDOUT,
                start_new_session=os.name != "nt",
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
    except FileExistsError:
        return
    except OSError as exc:
        if not resume and log.exists() and not log.stat().st_size:
            log.unlink()
            (folder / "launch-failed").touch()
        raise HTTPException(503, f"实验 {run_id} 已创建，自动推进启动失败") from exc
