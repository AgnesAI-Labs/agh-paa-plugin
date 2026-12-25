"""新增：临时知识包和模型环境。所有测试均不运行模型或知识包里的代码。"""
import ast
import json
import os
import sys
import types

import pytest

from api import development as dev, dev_candidate as dc, kb_priority as kb
from api.dev_s4 import DEV_CHECKS
from api.s3_auto import S3_AUTO
from test_development import job, generate


@pytest.fixture
def library(job, tmp_path, monkeypatch):
    root = tmp_path/'kb'
    # 修改：只为旧版知识包算法的单元测试注入虚构材料，正式程序不能用环境变量切换。
    monkeypatch.setattr(kb,'kb_root',lambda driver,run:root)
    package = root/'entries/linear'
    (package/'code').mkdir(parents=True)
    source = tmp_path/'sglang'
    target = 'python/sglang/srt/layers/test.py'
    patch = 'code/linear.patch'
    (package/patch).write_text('--- a/'+target+'\n+++ b/'+target+'\n@@ -1,2 +1,2 @@\n def forward(x):\n-    return x\n+    return x + 0\n',newline='\n')
    entry = dict(id='linear',category='dispatch',status='experimental',hardware=dict(arch='sm120'),
                 target=dict(op='unit',kernels=['unit'],phase=['decode'],m_ranges=[[1,2]],shapes=dict(N=4,K=8)),
                 code=[dict(kind='patch',path=patch,applies_to=target,base_sha256=dc.sha(source/target))])
    dc.dump(package/'entry.json',entry)
    digest = kb.package_hash(package)
    (root/'index.jsonl').write_text(json.dumps(dict(id='linear',package_sha256=digest))+'\n')
    hit = dict(id='linear',match='exact',where='entries',category='dispatch',arch_matches=True,
               applicability=dict(verdict='same_env'),package_sha256=digest)
    lookup = dict(kind='kb_lookup',rows=[dict(kernel='unit',hits=[hit])],memory_entries=[],
                  kb_index_sha256=dc.sha(root/'index.jsonl'),site_sha256=dc.sha(job/'site.json'),
                  kernels_csv_sha256=dc.sha(job/'S2/kernels.csv'))
    bundle=job/'S3/api-screening'
    dc.dump(bundle/'kb-lookup.json',lookup)
    return job,root,source,bundle


def pick(library):
    run,root,source,_ = library
    return kb.choose(run,root/'bin/run.py',dc.read(run/'site.json'),source)


def test_verified_port_and_changed_package(library,monkeypatch):
    run,root,source,bundle=library
    old=dc.git(source,'status','--porcelain')
    def port(workspace,cli):
        item=dc.read(workspace/'context/priority.json')
        assert item['mode']=='port' and item['id']=='linear'
        assert 'x + 0' in item['files'][0]['text']
        assert item['files'][0]['base_matches']
        usage=generate(workspace,cli)
        p=workspace/'draft/plan.json'
        plan=dc.read(p)
        plan.update(knowledge=dict(id='linear',reason='测试使用真实分发入口',
                                   adaptations={'code/linear.patch':'运行时安装，保留回退路径'}))
        dc.dump(p,plan)
        return usage
    monkeypatch.setattr(dev,'run_agent',port)
    cid=dev.develop(run.name)
    assert dc.git(source,'status','--porcelain')==old
    spec=dc.read(run/'S3/candidates'/cid/'manifest.json')
    assert spec['port_of']=='linear' and spec['kb_refs']==[dict(id='linear',use='移植代码')]
    assert spec['port']['sglang_commit']==spec['base_commit']
    assert spec['port']['patches'][0]['applied']=='manual'
    ns={}
    exec(DEV_CHECKS,ns)
    ns['kb_root'] = kb.kb_root  # 修改：使用同一测试目录中的虚构条目。
    ns['verify_kb_source'](run,root/'bin/run.py',spec)
    (root/'entries/linear/code/linear.patch').write_text('changed')
    with pytest.raises(ValueError,match='知识包'):
        ns['verify_kb_source'](run,root/'bin/run.py',spec)
    with pytest.raises(ValueError,match='知识包'):
        pick(library)


@pytest.mark.parametrize('change,mode',[
    ('family','idea'),('unknown','idea'),('generic','explore'),('pending','explore'),
    ('hard','explore'),('arch','explore'),('closed','explore'),('verify','port'),('memory','explore'),
])
def test_route_and_closed_phase(library,change,mode):
    run,root,source,bundle=library
    lookup=dc.read(bundle/'kb-lookup.json')
    hit=lookup['rows'][0]['hits'][0]
    if change in ('family','generic'):
        hit['match']=change
    elif change=='unknown':
        hit['applicability']['verdict']='constraints_unknown'
    elif change=='pending':
        hit['where']='pending'
    elif change=='hard':
        hit['applicability']['verdict']='not_applicable'
    elif change=='arch':
        hit['arch_matches']=False
    elif change in ('closed','verify'):
        direction=dict(op='unit',kernels=['unit'],phase=['decode' if change=='closed' else 'verify'])
        dc.dump(bundle/'closed.json',dict(rows=[dict(id='avoid',direction=direction)]))
    elif change=='memory':
        lookup.update(rows=[],memory_entries=[hit])
    dc.dump(bundle/'kb-lookup.json',lookup)
    assert pick(library)['mode']==mode


@pytest.mark.parametrize('change',['digest','index','id','oldsite','hotspots'])
def test_reject_changed_or_redirected_inputs(library,change):
    run,root,_,bundle=library
    lookup=dc.read(bundle/'kb-lookup.json')
    hit=lookup['rows'][0]['hits'][0]
    if change=='digest':
        hit['package_sha256']='0'*64
    if change=='index':
        (root/'index.jsonl').write_text('')
    if change=='id':
        hit['id']='../../elsewhere'
    if change=='oldsite':
        lookup['site_sha256']='0'*64
    if change=='hotspots':
        lookup['kernels_csv_sha256']='0'*64
    dc.dump(bundle/'kb-lookup.json',lookup)
    with pytest.raises(ValueError):
        pick(library)


def test_requires_real_port_details(library):
    job,_,source,_=library
    priority=pick(library)
    plan=dict(knowledge=dict(id='linear',reason='用于测试'),development_type='dispatch',
              kernel_lines=[2],m_values=[1,2],n=4,k=8)
    with pytest.raises(ValueError,match='逐个'):
        kb.bind_knowledge(priority,plan,source,{})
    for override in (dict(n=16),dict(k=16),dict(kernel_lines=[3]),dict(m_values=[8]),
                     dict(development_type='new_kernel'),dict(knowledge=dict(id='elsewhere'))):
        with pytest.raises(ValueError):
            kb.bind_knowledge(priority,{**plan,**override},source,{})


def test_methods_are_ideas_only_and_need_review(library):
    run,root,source,bundle=library
    card=root/'pending/guide'
    card.mkdir(parents=True)
    dc.dump(card/'method.json',dict(id='guide',status='proposed',stages=['S3']))
    (card/'METHOD.md').write_text('check dispatch')
    method=dict(id='guide',status='proposed',where='pending',applicability=dict(verdict='applies'))
    dc.dump(bundle/'methods.json',dict(rows=[method]))
    assert pick(library)['mode']=='port'
    dc.dump(bundle/'kb-lookup.json',dict(rows=[],memory_entries=[]))
    choice=pick(library)
    assert choice['mode']=='idea' and choice['guidance']=='check dispatch'
    spec={}
    kb.bind_knowledge(choice,dict(knowledge=dict(id='guide',reason='已对照原调用点'),kernel_lines=[2]),source,spec)
    assert 'port' not in spec
    ns={}
    exec(S3_AUTO,ns)
    data=dict(candidates=[dict(id='example',**spec)],documents={
        'kb-lookup.json':dict(rows=[],memory_entries=[]),'methods.json':dict(rows=[method]),'closed.json':dict(rows=[])})
    answer=dict(decision='PASS',candidate='example',digest='fixture',kernels=[],memory=[],closed=[],
                methods=[dict(index=0,action='skipped',reason='未使用')])
    with pytest.raises(ValueError,match='分析结果'):
        ns['apply_review'](data,'fixture',answer,True)
    answer['methods'][0].update(action='executed',result='对照了调用路径')
    ns['apply_review'](data,'fixture',answer,True)
    assert method['response']['candidates']==['example']
    # 新增：方法被替换时不能沿用旧筛选结果。
    summary=dc.read(bundle/'summary.json')
    summary['method_sha256']={'guide':{n:dc.sha(card/n) for n in ('METHOD.md','method.json')}}
    dc.dump(bundle/'summary.json',summary)
    assert pick(library)['id']=='guide'
    (card/'METHOD.md').write_text('unexpected')
    with pytest.raises(ValueError,match='初筛后发生变化'):
        pick(library)


@pytest.mark.parametrize('field',['path','filePath'])
def test_knowledge_must_be_read_before_writing(tmp_path,monkeypatch,field):
    def event(name,path):
        return dict(type='tool_use',part=dict(tool=name,state=dict(status='completed',input={field:path})))
    calls=[event('read','context/knowledge.json'),event('write','draft/plan.json'),dict(type='step_finish')]
    monkeypatch.setattr(dev,'run_child',lambda *a,**k:dev.subprocess.CompletedProcess([],0,'\n'.join(map(json.dumps,calls))))
    with pytest.raises(ValueError,match='写入前'):
        dev.run_agent(tmp_path,sys.executable)
    calls.insert(1,event('read',str(tmp_path/'context/priority.json')))
    assert dev.run_agent(tmp_path,sys.executable)['knowledge_read']


def test_port_callback_must_bind_real_logger_and_all_fields():
    patch='def apply(log):\n    global _LOG\n    _LOG=log\ndef dispatch():\n    _LOG(hit=True,M=2,N=3,K=4)\n'
    assert dc.records_dispatch(ast.parse(patch))
    for invalid in (patch.replace('_LOG=log','_LOG=other'),patch.replace(',M=2',''),patch.replace('global _LOG','pass')):
        assert not dc.records_dispatch(ast.parse(invalid))


def test_generated_micro_sets_real_switch_and_restores_state(job,monkeypatch):
    # 新增：只执行本测试的仿真代码，覆盖开关读取和异常后的还原。
    cid=dev.develop(job.name)
    flag='CAND_'+cid
    ns={}
    exec((job/'S3/candidates'/cid/'micro.py').read_text(encoding='utf8'),ns)
    def apply(x):
        if x=='fail':
            raise RuntimeError('test')
        return os.getenv(flag)
    monkeypatch.setitem(sys.modules,'patch',types.SimpleNamespace(apply=apply))
    assert ns['candidate'](1)=='1' and flag not in os.environ
    monkeypatch.setenv(flag,'prior')
    assert ns['candidate_off'](1) is None and os.getenv(flag)=='prior'
    with pytest.raises(RuntimeError):
        ns['candidate']('fail')
    assert os.getenv(flag)=='prior'
