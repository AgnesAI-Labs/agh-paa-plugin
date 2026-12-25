"""新增：先核对本轮 S3 命中的知识包，再给开发角色提供原补丁、方法或自主研究任务。"""
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory

from .dev_candidate import git, kernel_rows, read, require, sha
from .kb_source import kb_root  # 修改：与实验主机共用按任务选择知识库的规则。


def package_hash(folder):
    """与驱动 kb_validate.package_sha256 使用相同的顺序和路径格式。"""
    require(folder.is_dir() and folder.resolve()==folder, '知识包目录不存在或被重定向')
    h = hashlib.sha256()
    for f in sorted(folder.rglob('*'),key=lambda p:p.parts):
        require(not f.is_symlink() and f.resolve()==f, '知识包内禁止重定向')
        if f.is_file():
            h.update(f'{f.relative_to(folder).as_posix()}\0{sha(f)}\n'.encode())
    return h.hexdigest()


def checked_id(value):
    require(isinstance(value,str) and re.fullmatch(r'[A-Za-z0-9][\w.-]{0,159}',value), '知识条目编号无效')
    return value


def checked_file(folder, name):
    require(isinstance(name,str) and re.fullmatch(r'(?:[\w-]+/)*[\w.-]+',name), '知识文件路径无效')
    path = folder/name
    require(path.resolve()==path and path.is_file(), '知识文件缺失或被重定向')
    return path


def clean_text(text):
    # 只允许参考代码和方法正文进入开发会话，凭据和环境路径不能随包发送。
    require(not re.search(r'(?i)-----BEGIN .*PRIVATE KEY|(?:sk-|ghp_|github_pat_)[\w-]{12,}|'
                          r'(?:api[_-]?key|password|access_token|secret)\s*[:=]\s*["\x27]|Bearer\s+\S{10,}',text),
            '知识材料可能含有凭据，停止发送')
    return re.sub(r'(?i)/(?:mnt\d*|root|home|opt|tmp|srv)/[^\s"\x27]+|[a-z]:[\\/]users[\\/]\S+',
                  '[本地路径]',text)


def patch_sources(folder, entry, source):
    """只在临时副本检查原始 diff，永远不向基线应用补丁或运行包内脚本。"""
    patches = [f for f in entry.get('code',[]) if f['kind']=='patch']
    selected = patches or [f for f in entry.get('code',[]) if f['kind']=='source' and f['path'].endswith('.py')]
    files = []
    for item in selected:
        rel = item['path']
        require(rel.startswith('code/') and rel.endswith(('.patch','.diff','.py')), '知识包代码文件类型不受支持')
        path = checked_file(folder,rel)
        if path.stat().st_size > 65536:
            return []
        text = clean_text(path.read_text(encoding='utf8'))
        rec = dict(path=rel, sha256=sha(path), text=text, kind=item['kind'])
        if patches:
            target = item.get('applies_to') or ''
            if not re.fullmatch(r'python/sglang/(?:[\w-]+/)*[\w.-]+\.py',target):
                return []
            base = source/target
            same = base.resolve()==base and base.is_file() and sha(base)==item.get('base_sha256')
            rec.update(target=target, base_matches=same, apply_check=False)
            if same and shutil.which('git'):
                with TemporaryDirectory(prefix='paa-kb-') as tmp:
                    copy = Path(tmp)/target
                    copy.parent.mkdir(parents=True)
                    shutil.copyfile(base,copy)
                    check = subprocess.run(['git','apply','--check','-'],cwd=tmp,input=path.read_bytes(),
                                           capture_output=True,timeout=15)
                    rec['apply_check'] = check.returncode==0
        files.append(rec)
    require(len(files)==len({f['path'] for f in files}), '知识文件重复')
    return files if sum(len(f['text']) for f in files)<=96000 else []


def blocked(entry, closed):
    # 同一算子的 verify 关闭记录不等于 decode 被关闭。
    target = entry['target']
    for row in closed:
        direction = row.get('direction') or {}
        if not isinstance(direction,dict) or 'decode' not in (direction.get('phase') or ['decode']):
            continue
        if row['id']==entry['id'] or (target.get('op') and direction.get('op')==target['op']
                and set(direction.get('kernels') or []) & set(target.get('kernels') or [])):
            return True
    return False


def activation_hint(site):
    args = site.get('server',{}).get('args',[])
    flags = [a.split('=',1)[1] for a in args if a.startswith('--dtype=')]
    if '--dtype' in args:
        flags.append(args[args.index('--dtype')+1])
    cfg = read(Path(site['stack']['model']['path'])/'config.json')
    text = cfg.get('text_config') or cfg
    dtype = flags[-1] if flags and flags[-1]!='auto' else text.get('dtype') or text.get('torch_dtype')
    return {'bfloat16':'bf16','float16':'fp16','float32':'fp32'}.get(dtype,dtype)


def choose(run, driver, site, source):
    bundle = run/'S3/api-screening'
    lookup = read(bundle/'kb-lookup.json')
    methods = read(bundle/'methods.json')
    closed = read(bundle/'closed.json')['rows']
    kb = kb_root(driver, run)  # 修改：使用初筛时的同一份知识库。
    if 'kernels_csv_sha256' in lookup or 'site_sha256' in lookup:
        require(lookup.get('kernels_csv_sha256')==sha(run/'S2/kernels.csv')
                and lookup.get('site_sha256')==sha(run/'site.json'), '知识库初筛与本轮热点或配置不符')
    rows = kernel_rows(run/'S2/kernels.csv')
    arch = str(site['stack']['gpu'].get('sm','')).lower()
    choices = []
    index = None
    for kernel in lookup['rows']:
        for hit in kernel.get('hits',[]):
            if hit.get('where')!='entries' or not hit.get('match'):
                continue
            app = hit.get('applicability',{})
            if (hit['match']=='generic' or app.get('verdict')=='not_applicable' or app.get('violations')
                    or hit.get('arch_matches') is False):
                continue
            lines = [n for n,v in rows.items() if v['name']==kernel['kernel']]
            share = sum(float(rows[i]['pct_all_gpu']) for i in lines)/100
            if not lines or share < site['gates']['hit_gain_bound_min']:
                continue
            key = checked_id(hit['id'])
            folder = kb/'entries'/key
            if index is None:
                catalog = checked_file(kb,'index.jsonl')
                require(sha(catalog)==lookup.get('kb_index_sha256'), '知识库索引在初筛后发生变化')
                index = {r['id']:r.get('package_sha256') for r in
                         (json.loads(line) for line in catalog.read_text(encoding='utf8').splitlines() if line.strip())}
            digest = package_hash(folder)
            require(digest==index.get(key)==hit.get('package_sha256'), '知识包与初筛或正式索引不一致')
            entry = read(checked_file(folder,'entry.json'))
            require(entry['id']==key and entry['category']==hit['category'], '知识包编号或类型不符')
            target = entry['target']
            if (entry.get('status') not in ('production','experimental','validated')
                    or 'decode' not in (target.get('phase') or ['decode']) or blocked(entry,closed)
                    or entry.get('hardware',{}).get('arch') not in (None,arch)):
                continue
            exact = hit['match']=='exact' and kernel['kernel'] in target.get('kernels',[])
            verdict = app.get('verdict')
            # 配置中的精度只作为有条件移植线索，运行时仍需检查真实输入、权重和回退。
            required = (entry.get('constraints') or {}).get('requires',{})
            dtype = activation_hint(site)
            if required.get('arch') and arch not in required['arch']:
                continue
            if required.get('input_dtype') and dtype and dtype not in required['input_dtype']:
                continue
            conditional = (verdict=='constraints_unknown' and app.get('unverifiable')==['requires.input_dtype']
                           and dtype in required.get('input_dtype',[]))
            eligible = (exact and hit.get('arch_matches') is True and entry['category'] in
                        ('dispatch','modify_kernel','new_kernel') and
                        (verdict in ('same_env','untested_env') or conditional))
            mode = 'port' if eligible and entry.get('code') else 'idea'
            priority = (mode!='port',not exact,hit['match']!='prefix',-share,key)
            choice = dict(mode=mode,id=key,where='entries',package_sha256=digest,category=entry['category'],
                          target=target, lines=lines, match=hit['match'], status=entry['status'],
                          applicability=verdict,conditional=conditional,configured_dtype=dtype)
            choices.append((priority,choice,entry,folder))
    ideas = []
    for _,choice,entry,folder in sorted(choices,key=lambda c:c[0]):
        if choice['mode']=='port':
            files = patch_sources(folder,entry,source)
            if files:
                choice['files']=files
                return choice
        choice['mode']='idea'
        choice['guidance']=clean_text(json.dumps({k:entry.get(k) for k in ('title','constraints','limits','abandoned')},
                                                ensure_ascii=False))[:4000]
        ideas.append(choice)
    if ideas:
        return ideas[0]
    # 方法没有正式案例的地位，待评审方法只能作为研究思路。
    pinned_methods = read(bundle/'summary.json').get('method_sha256')
    for method in sorted(methods['rows'],key=lambda m:m.get('where')!='methods'):
        where = method.get('where')
        if (where not in ('methods','pending') or method.get('status')=='retired'
                or method.get('applicability',{}).get('verdict')!='applies'
                or 'decode' not in (method.get('phase') or ['decode'])):
            continue
        key = checked_id(method['id'])
        folder = kb/where/key
        digest = package_hash(folder)
        meta = read(checked_file(folder,'method.json'))
        require(meta['id']==key and meta['status']==method['status'] and 'S3' in meta['stages'], '方法已变化')
        guide = checked_file(folder,'METHOD.md')
        if pinned_methods is not None:
            require(pinned_methods.get(key)=={'METHOD.md':sha(guide),'method.json':sha(folder/'method.json')},
                    '方法说明或适用条件在初筛后发生变化')
        return dict(mode='idea', id=key, where=where, package_sha256=digest, status=method['status'],
                    guidance=clean_text(guide.read_text(encoding='utf8'))[:12000])
    return dict(mode='explore')


def bind_knowledge(priority, plan, source, spec):
    """新增：绑定所选条目、形状和移植说明。候选不能自己改选知识条目或自报直接应用。"""
    if priority['mode']=='explore':
        require(not plan.get('knowledge'), '没有选中可引用的知识条目')
        return
    key = priority['id']
    use = plan.get('knowledge') or {}
    require(use.get('id')==key and isinstance(use.get('reason'),str) and use['reason'].strip(),
            '必须说明实际采用的知识条目及依据 '+key)
    picked = set(plan['kernel_lines'])
    if priority.get('lines'):
        require(picked<=set(priority['lines']), '引用的热点行不属于优先知识条目')
    record = {k:v for k,v in priority.items() if k!='files'}
    record['reason'] = clean_text(use['reason'])[:1600]
    spec['knowledge']=record
    if priority['where']!='entries':
        return
    if priority['mode']=='idea':
        return
    require(plan['development_type']==priority['category'], '移植不得改变知识包的开发类型')
    target = priority['target']
    sizes = target.get('shapes',{})
    require(all(not isinstance(sizes.get(k),int) or sizes[k]==plan[k.lower()] for k in ('N','K')),
            '候选矩阵形状与知识条目不符')
    ranges = target.get('m_ranges',[])
    require(not ranges or all(any(lo<=m<=hi for lo,hi in ranges) for m in plan['m_values']),
            '候选 M 超出知识包适用范围')
    changes = use.get('adaptations',{})
    patches = [f for f in priority['files'] if f['kind']=='patch']
    require(isinstance(changes,dict) and set(changes)=={f['path'] for f in patches}
            and all(isinstance(v,str) and v.strip() for v in changes.values()),'须逐个说明所有原补丁如何转换到运行时实现')
    # 新增：复核角色需要原始实现与适配后代码逐项对照。资料不进入交付 ZIP。
    record['files']=priority['files']
    spec['port_of']=key
    spec['port']=dict(sglang_branch=git(source,'branch','--show-current') or 'detached-HEAD',
                      sglang_commit=spec['base_commit'],
                      patches=[dict(path=f['path'],applied='manual',conflict_files=[f['target']],
                                    note=clean_text(changes[f['path']])[:1200]) for f in patches])
    require(any(ref['id']==key for ref in spec['kb_refs']), '移植条目未登记初筛来源')
    for ref in spec['kb_refs']:
        if ref['id']==key:
            ref['use']='移植代码'


def verify_choice(priority, driver, run=None):
    # 修改：发布草稿前继续核对本轮原包。
    if priority['mode']!='explore':
        folder=kb_root(driver, run)/priority['where']/checked_id(priority['id'])
        require(package_hash(folder)==priority['package_sha256'],'开发期间知识包发生变化，保留现场')
