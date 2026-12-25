"""新增：没有实际命中、没有替换或合并成本抵消收益都不能放行。"""
import pytest

from api.lt_mechanism import LT_CHECK
from api import runner, paa


@pytest.fixture
def check():
    ctx = {}
    exec(LT_CHECK, ctx)
    return ctx


def test_graph_replay(check):
    row = dict(shape=dict(M=2,N=4096,K=4096), hit=True, calls=32)
    graph = dict(calls_per_replay=[row],replays=3)
    data = dict(candidate='LT_SMALL_DENSE',graphs={'g':graph})
    assert check['lt_hits'](data) == (96,96)
    graph['replays'] = 0
    assert check['lt_hits'](data) == (0,0)
    graph['replays'] = 3
    row['shape'].update(M=1,K=12288)
    with pytest.raises(ValueError):
        check['lt_hits'](data)


@pytest.fixture
def arms():
    return dict(TRACE_O=dict(original=[10,100000],replacement=[0,0],reduction=[2,2000]),
                TRACE_Q=dict(original=[0,0],replacement=[12,108000],reduction=[12,1200]))


def test_more_calls_can_be_faster(check,arms):
    result = check['lt_compare'](arms)
    assert result['original_us'] == pytest.approx(10.2)
    assert result['patched_us'] == pytest.approx(9.1)


@pytest.mark.parametrize('field,value',[
    ('reduction',[12,30000]),('reduction',[11,1200]),('replacement',[0,0]),('original',[1,1])
])
def test_no_mechanism_no_pass(check,arms,field,value):
    arms['TRACE_Q'][field] = value
    with pytest.raises(ValueError):
        check['lt_compare'](arms)


def test_inspection_and_commit_are_distinct(monkeypatch):
    monkeypatch.setattr(runner,'_stage_settings',lambda:('/runs','/ref','/driver'))
    monkeypatch.setattr(paa,'_run_paa',lambda script,args,*a,**kw:args)
    assert runner.dispatch('s5_inspect_lt','test')[0] == 'inspect_lt'
    assert runner.dispatch('s5_register_lt','test','proof')[0] == 'register_lt'
    assert runner.dispatch('s5_review','test','manual')[0] == 'review'
