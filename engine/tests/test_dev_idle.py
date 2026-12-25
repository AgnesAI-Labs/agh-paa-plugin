"""新增：只测试开发进度和中断，用模拟时钟及短命 Linux 进程代替真实 AI。"""
import json
import signal
import subprocess
import sys
from types import SimpleNamespace

import pytest

from api import development as dev
from api.opencode_stage import StageReviewError


def event(path, status='completed', offset=1):
    args = dict(filePath=path, offset=offset)
    part = dict(tool='read', state=dict(status=status, input=args))
    return (json.dumps(dict(type='tool_use', part=part))+'\n').encode()


def test_agent_uses_idle_timer_only(tmp_path, monkeypatch):
    def stall(command, *, timeout, idle_timeout, **kwargs):
        assert timeout is None and idle_timeout == 600
        raise subprocess.TimeoutExpired(command, idle_timeout)
    monkeypatch.setattr(dev, 'run_child', stall)
    with pytest.raises(StageReviewError, match='10 分钟.*进展.*草稿'):
        dev.run_agent(tmp_path, 'test')


@pytest.fixture
def clock(tmp_path, monkeypatch):
    (tmp_path/'context').mkdir()
    (tmp_path/'draft').mkdir()
    (tmp_path/'context/source.py').write_text('a\nb\n')
    timer = SimpleNamespace(now=0)
    timer.monotonic = lambda:timer.now
    monkeypatch.setattr(dev, 'time', timer)
    return timer


class Agent:
    # 新增：模拟 communicate 超时异常携带累计输出，包括被截断的 JSON 行。
    def __init__(self, clock, tick, total):
        self.clock, self.tick, self.total = clock, tick, total
        self.data = b''

    def communicate(self, timeout):
        self.clock.now += timeout
        if self.clock.now >= self.total:
            return self.data.decode(), ''
        self.data += self.tick(self.clock.now)
        raise subprocess.TimeoutExpired(['simulated'], timeout, output=self.data)


def test_more_than_ten_minutes_with_progress(tmp_path, clock):
    def tick(now):
        if now == 450:
            return event('context/source.py')[:10]
        if now == 455:
            return event('context/source.py')[10:]
        if now == 900:
            return event('context/source.py', offset=2)
        if now == 1350:
            (tmp_path/'draft/patch.py').write_text('v1')
        if now == 1800:
            (tmp_path/'draft/patch.py').write_text('v2')
        return b''
    dev.wait_for_agent(Agent(clock,tick,2250), tmp_path, 600)
    assert clock.now == 2250


def test_repeated_work_and_noise_cannot_extend_forever(tmp_path, clock):
    patch = tmp_path/'draft/patch.py'
    patch.write_text('unchanged')
    def tick(now):
        patch.write_text('unchanged')
        return (event('context/source.py') + event('context/source.py', 'error', now)
                + b'{"type":"step_start"}\n')
    with pytest.raises(subprocess.TimeoutExpired):
        dev.wait_for_agent(Agent(clock,tick,1800), tmp_path, 600)
    assert 600 <= clock.now <= 610


@pytest.mark.skipif(not sys.platform.startswith('linux'), reason='仅同机 Linux 使用管道')
def test_actual_read_keeps_agent_alive(tmp_path):
    # 新增：真实管道超过一次空闲窗口，确保读取事件能续时，且不丢失完整输出。
    (tmp_path/'context').mkdir()
    (tmp_path/'context/source.py').write_text('x')
    line = event('context/source.py').decode()
    code = f'import time;time.sleep(.4);print({line!r},end="",flush=True);time.sleep(1.1)'
    child = dev.run_child([sys.executable,'-c',code],cwd=tmp_path,timeout=None,idle_timeout=1.2,
                          stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    assert child.returncode == 0 and child.stdout == line


@pytest.mark.skipif(not sys.platform.startswith('linux'), reason='仅同机 Linux 使用进程组')
def test_stalled_process_and_its_child_stop(tmp_path,monkeypatch):
    monkeypatch.setenv('PAA_AUTO_RUN_ID','test')
    original = signal.getsignal(signal.SIGTERM)
    flag = tmp_path/'orphan'
    child = 'import time,pathlib;time.sleep(1.4);pathlib.Path("orphan").touch()'
    parent = ('import sys,subprocess,time;'
              f'subprocess.Popen([sys.executable,"-c",{child!r}]);'
              'print("{}",flush=True);time.sleep(5)')
    with pytest.raises(subprocess.TimeoutExpired):
        dev.run_child([sys.executable,'-c',parent],cwd=tmp_path,timeout=None,idle_timeout=0.7,
                      stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    assert signal.getsignal(signal.SIGTERM) == original
    dev.time.sleep(1.1)
    assert not flag.exists()
