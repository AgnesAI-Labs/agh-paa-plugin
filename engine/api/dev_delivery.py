"""新开发候选的运行时补丁和知识草稿。以下代码在实验主机执行。"""

from .dev_s4 import DEV_CHECKS

# 新增：打包、列表和下载共用相同的验收和内容检查，绝不执行候选代码。
DEV_DELIVERY = DEV_CHECKS + r"""
def runtime_zip(meta, patch):
    from io import BytesIO
    from zipfile import ZipFile, ZipInfo
    guide = f'''# {meta["candidate_id"]} 运行时补丁

本包只在登记过的模型配置和 SGLang 提交 {meta["base_commit"]} 上完成实验验收。
尚未并入独立源码进行交付复测。请先核对 manifest.json 中的提交及 SHA-256。

在隔离环境中将 patch.py 放入 PAA 候选目录，由 PAA 在各服务进程加载。
单独集成时，在每个工作进程创建模型和捕获计算图之前，设置环境变量
{meta["flag"]}=1，再通过 runpy.run_path("patch.py")["apply"](log) 加载。
log 接收 hit 和各形状关键字参数。请记录实际命中情况并复测性能和质量。
回退时移除开关并重启所有工作进程。
'''
    data = BytesIO()
    # 固定 ZIP 元数据，下载时可以逐字节核对，不信任额外附加的文件。
    with ZipFile(data, 'w') as archive:
        for name, content in [('patch.py', patch), ('README.md', guide.encode()),
                              ('manifest.json', json.dumps(meta, sort_keys=True, indent=2).encode())]:
            info = ZipInfo(name)
            info.create_system = 3
            archive.writestr(info, content)
    return data.getvalue()


def dev_delivery(run, state, cid, *, publish=False):
    from tempfile import TemporaryDirectory

    def require(ok):
        if not ok:
            raise ValueError('开发候选与本轮封存记录不符')

    def checked(name, expected):
        path = run / name
        require(path.is_relative_to(run) and path.resolve(strict=True) == path and path.is_file())
        data = path.read_bytes()
        require(hashlib.sha256(data).hexdigest() == expected)
        return data

    require(re.fullmatch(r'DEV_[0-9A-F]{16}', cid))
    candidate = state['cands'][cid]
    stages = candidate['stages']
    verdict = s7_verdict(stages)
    require(verdict and verdict == candidate['result'] and not state.get('current_cand'))
    folder = f'cand/{cid}'
    bundle = f'S3/candidates/{cid}'
    evidence = {key: record['evidence'] for key, record in stages.items() if key in ('S4','S5','S6','S7')}
    proof = {}

    def sealed(stage, name):
        proof[name] = evidence[stage][name]
        return checked(name, proof[name])

    sealed('S7', folder+'/report.md')
    perf = json.loads(sealed('S5', folder+'/S5/analysis.json'))
    require(perf['overall'] == {'pass':'性能通过','fail':'性能未通过'}[stages['S5']['verdict']])
    quality = None
    if 'S6' in stages:
        quality = json.loads(sealed('S6', folder+'/S6/analysis.json'))
        require(quality['verdict'] == {'pass':'质量统计非劣通过','fail':'质量非劣未通过'}[stages['S6']['verdict']])
    manifest = bundle+'/manifest.json'
    spec = json.loads(sealed('S4', manifest))
    spec['manifest_sha256'] = proof[manifest]
    verify_dev_review(run, state, cid, spec)
    record = json.loads(sealed('S4', folder+'/S4.json'))
    require(record['development_type'] == spec['development_type'] and not record.get('waivers'))
    # 草稿只保存在本轮产物中，不直接写入正式知识库，也不将其放进下载包。
    draft = dict(status='draft', candidate_id=cid, verdict=verdict, development_type=spec['development_type'],
                 op_signature=spec['op_signature'], source_commit=spec['base_commit'],
                 model_config_sha256=spec['model_config_sha256'], evidence=proof,
                 performance=perf['overall'], quality=quality['verdict'] if quality else None,
                 changes={key:row.get('change_pct') for key,row in perf['results'].items()
                          if row.get('role') in ('primary','ni')},
                 accuracy_diff_pp=quality['accuracy']['diff_pp'] if quality else None)
    if spec.get('knowledge'):
        # 新增：知识草稿保留来源编号与指纹，不把原知识包和实验资料打进 ZIP。
        origin = spec['knowledge']
        require(all(record.get(k)==spec.get(k) for k in ('port_of','port','kb_refs')))
        draft['source_knowledge']={k:origin[k] for k in ('mode','where','id','package_sha256')}
    info = dict(kind='runtime_patch', status='not_eligible', knowledge_draft=True)
    files = {}
    archive = None
    if verdict == 'pass':
        verify_dev_pool(run, cid, spec)
        require(re.fullmatch('[a-f0-9]{40}', spec['base_commit'])
                and all(evidence['S4'].get(k) == v for k,v in spec['pins'].items()))
        sealed('S4', folder+'/patch.py')
        # 逐项核对登记记录指向的核心证据，不把状态标签当成实测结果。
        micro = json.loads(sealed('S4', record['micro_file']))
        hits = json.loads(sealed('S4', record['hit_share_file']))
        mechanism = json.loads(sealed('S5', perf['mechanism_file']))
        require(not micro.get('fixture_identity_smoke') and micro['reference']['passed'] is True
                and micro['switch_off']['passed'] is True and hits['passed'] is True
                and mechanism['verified'] is True and mechanism['sources']
                and sealed('S6', quality['long_context_probe_file']))
        # S4 的包装器含实验机路径。只交付复核清单固定的独立实现。
        patch_sha = spec['pins'][spec['reference_patch']]
        patch = checked(spec['reference_patch'], patch_sha)
        require(patch and not re.search(
            rb'(?i)(?:/mnt/|/home/|/root/|/tmp/|[a-z]:[\\/]users[\\/]|-----BEGIN [A-Z ]*PRIVATE KEY|'
            rb'(?:sk-|ghp_|github_pat_)[\w-]{12,}|(?:api[_-]?key|password|secret|access_token)\s*=\s*["\x27])',
            patch))
        meta = dict(kind='runtime_patch', candidate_id=cid, flag=spec['flag'], base_commit=spec['base_commit'],
                    model_config_sha256=spec['model_config_sha256'], development_type=spec['development_type'],
                    patch_sha256=patch_sha, manifest_sha256=proof[manifest], report_sha256=proof[folder+'/report.md'],
                    independent_engine_verified=False)
        archive = runtime_zip(meta, patch)
        files['runtime.zip'] = archive
        info.update(status='patch_ready', base_commit=spec['base_commit'], independent_engine_verified=False,
                    archive_sha256=hashlib.sha256(archive).hexdigest())
    files['knowledge-draft.json'] = json.dumps(draft, ensure_ascii=False, allow_nan=False, sort_keys=True, indent=2).encode()
    target = run / folder / 'S7-delivery'
    require(target.resolve() == target)
    if publish and not target.exists():
        # 在持有任务锁的 S7 登记流程中一次发布，中途退出可重试，拒绝覆盖旧结果。
        with TemporaryDirectory(dir=target.parent) as tmp:
            staged = Path(tmp)/'delivery'
            staged.mkdir()
            for name, data in files.items():
                (staged/name).write_bytes(data)
            staged.rename(target)
    for name, data in files.items():
        checked(folder+'/S7-delivery/'+name, hashlib.sha256(data).hexdigest())
    return info, archive
"""
