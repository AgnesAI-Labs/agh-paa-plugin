"""新增：用两组样例报告验证开发、复核、登记和 S4，不启动 AI 或 GPU。"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

from api import development
from api.dev_candidate import dump, read, sha
from api.paa_s3 import S3_HOST
from api.paa_s4 import S4_COMMON
from test_development import job


def capture_key(mode):
    return hashlib.sha256(json.dumps([mode,[2]],separators=(',',':')).encode()).hexdigest()[:32]


@pytest.fixture
def evidence(job):
    state = read(job/'state.json')
    state.update(candidate_policy='research_only', auto_capture=True, capture_policy='on_demand')
    dump(job/'state.json', state)
    cid = development.develop(job.name)
    inputs = {p:sha(job/p) for p in ('site.json','S2/kernels.csv','S2/breakdown.json',
                                     'sglang-source.json','S3/api-screening/summary.json')}
    summary = job/'S3/development/captures.json'
    captures = []
    for mode in ('latency','replay'):
        key = capture_key(mode)
        folder = job/'S3/demand'/key
        folder.mkdir(parents=True)
        trace = (job/'S2/DIAG_NSYS' if mode == 'latency' else folder/'DEMAND_NSYS')/'trace.sqlite'
        trace.parent.mkdir()
        trace.write_bytes(b'fixture')
        data = dict(mode=mode, lines=[2], rows=[dict(line=2,count=3,p50_us=1.2)])
        artifacts = {trace.relative_to(job).as_posix():sha(trace)}
        if mode == 'replay':
            (job/'S0').mkdir(exist_ok=True)
            for name in ('S0/freeze.json','S0/workload.json','S2/diagnose-frozen.json'):
                dump(job/name,{})
                inputs[name] = sha(job/name)
            for path in ('demand-frozen.json','launch-confirmation-0.json',
                         'DEMAND_NSYS/P1.json','DEMAND_NSYS/launch.json','DEMAND_NSYS/done.json'):
                auth = dict(choice='custom',user_response='auto_capture=true on_demand')
                dump(folder/path,auth if path == 'launch-confirmation-0.json' else {})
                artifacts[(folder/path).relative_to(job).as_posix()] = sha(folder/path)
        dump(folder/'report.json',dict(run=job.name, inputs=inputs, **data, artifacts=artifacts))
        digest = sha(folder/'report.json')
        dump(folder/'complete.json',{'report_sha256':digest})
        captures.append(dict(key=key,report_sha256=digest,**data))
    dump(summary,dict(captures=captures))
    manifest = job/'S3/candidates'/cid/'manifest.json'
    spec = dict(read(manifest),demand_sha256=sha(summary))
    dump(manifest,spec)
    dump(next((summary.parent).glob('*/1/package/manifest.json')),spec)
    ns = {}
    exec(S4_COMMON, ns)
    return job, cid, ns['s4_spec']


@pytest.mark.parametrize('change', ['summary','report','complete','input','workload','marker','policy','authorization','missing','redirect'])
def test_demand_evidence_is_frozen(evidence, change):
    run, cid, spec = evidence
    assert spec(run,cid)['demand_sha256'] == sha(run/'S3/development/captures.json')
    folder = run/'S3/demand'/capture_key('replay')
    if change in ('policy','authorization'):
        state = read(run/'state.json')
        state['capture_policy' if change=='policy' else 'auto_capture'] = None
        dump(run/'state.json',state)
    elif change == 'missing':
        (folder/'complete.json').unlink()
    elif change == 'redirect':
        trace = folder/'DEMAND_NSYS/trace.sqlite'
        trace.unlink()
        try:
            trace.symlink_to(run/'S2/DIAG_NSYS/trace.sqlite')
        except OSError:
            pytest.skip('本机无法创建符号链接')
    else:
        paths = dict(summary=run/'S3/development/captures.json', report=folder/'report.json',
                     complete=folder/'complete.json', input=run/'S2/breakdown.json',
                     workload=run/'S0/workload.json', marker=folder/'DEMAND_NSYS/done.json')
        dump(paths[change],{'changed':True})
    with pytest.raises(ValueError, match='按需补采'):
        spec(run,cid)


@pytest.mark.skipif(sys.platform != 'linux',reason='使用实际 Linux 文件锁')
def test_review_and_register_multiple_captures(evidence):
    run, cid, spec = evidence
    # 只替代驱动的 done 命令，验证主机交给驱动的登记清单。
    driver = Path(os.environ['PAA_DRIVER'])
    driver.write_text('import sys,json,pathlib\npathlib.Path(sys.argv[3],"files.json").write_text(json.dumps(sys.argv))')
    def call(mode, answer=None):
        cmd = [sys.executable,'-',mode,str(run.parent),run.name,str(driver),json.dumps(answer)]
        return json.loads(subprocess.run(cmd,input=S3_HOST,capture_output=True,text=True,check=True).stdout)
    bundle = call('auto-inputs')
    assert bundle['status'] == 'ready'
    captures = read(run/'S3/development/captures.json')
    assert bundle['data']['candidates'][0]['demand_capture'] == captures
    answer = dict(decision='PASS',candidate=cid,digest=bundle['digest'],kernels=[],memory=[],methods=[],closed=[])
    assert call('auto-apply',answer)['status'] == 'registered'
    names = ['S3/development/captures.json'] + [
        'S3/demand/'+item['key']+'/'+name for item in captures['captures'] for name in ('report.json','complete.json')]
    assert set(names) <= set(read(run/'files.json'))
    state = read(run/'state.json')
    state['stages']['S3'] = dict(evidence={p:sha(run/p) for p in names})
    dump(run/'state.json',state)
    assert spec(run,cid)['demand_sha256'] == sha(run/names[0])
    state['stages']['S3']['evidence'].pop(names[-1])
    dump(run/'state.json',state)
    with pytest.raises(ValueError,match='按需补采'):
        spec(run,cid)
