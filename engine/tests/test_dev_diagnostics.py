"""新增：用上次 9B 的失败位置检查草稿反馈，不启动模型或显卡。"""
import pytest

from api import dev_candidate as code
from api import development as dev
from test_development import generate, job, record


def test_two_getattr_errors_reach_the_same_repair(job, monkeypatch):
    # 新增：复用真实校验、修复和发布循环，只模拟 AI 写两版文件。
    state = code.read(job/'state.json')
    code.dump(job/'state.json', dict(state, candidate_policy='research_only'))
    calls = []

    def write_draft(workspace, cli):
        patch = workspace/'draft/patch.py'
        calls.append((workspace/'context/task.md').read_text(encoding='utf-8'))
        if len(calls) == 1:
            usage = generate(workspace, cli)
            lines = patch.read_text(encoding='utf-8').splitlines()
            lines.extend([''] * (152 - len(lines)))
            lines.append('method = getattr(layer, "quant_method", None)')
            lines.extend([''] * 98)
            lines.append('weight = getattr(layer, "weight", None)')
            patch.write_text('\n'.join(lines), encoding='utf-8')
            return usage
        assert patch.read_text(encoding='utf-8').count('getattr') == 2
        assert 'patch.py:153' in calls[-1] and 'patch.py:252' in calls[-1]
        assert 'getattr' in calls[-1] and '存在不允许的动态调用' in calls[-1]
        assert not (job/'S3/candidates').exists()
        return generate(workspace, cli)

    monkeypatch.setattr(dev, 'run_agent', write_draft)
    cid = dev.develop(job.name)
    assert len(calls) == 2 and record(job)['attempt'] == 2
    reason = code.read(next((job/'S3/development').glob('*/1/knowledge-draft.json')))['reason']
    assert reason in calls[-1] and 'getattr' in reason and 'quant_method' not in reason
    assert 'getattr' not in (job/'S3/candidates'/cid/'patch.py').read_text(encoding='utf-8')


@pytest.mark.parametrize('statement,reason', [
    ('import private_value', '存在不允许的模块导入'),
    ('from . import private_value', '存在不允许的模块导入'),
    ('from torch import *', '存在不允许的模块导入'),
    ('import os as private_value', '只接受 import os'),
    ('eval(private_value)', 'eval'),
    ('__private_value()', '存在不允许的动态调用'),
    ('obj.__private_value()', '存在不允许的系统或文件操作'),
    ('obj.load(private_value)', 'load'),
    ('os.private_value()', '只能读取开关'),
    ('path = "/mnt/private_value"', '禁止硬编码'),
    ('def private_value(:', '语法'),
])
def test_diagnostics_locate_errors_without_echoing_code(statement, reason):
    # 新增：反馈只含位置和规则信息，不把草稿里的自定义名字、路径传给下轮。
    with pytest.raises(ValueError) as failure:
        code.check_module('\n' + statement, 'functions.py')
    message = str(failure.value)
    assert 'functions.py:2' in message and reason in message
    assert 'private_value' not in message
