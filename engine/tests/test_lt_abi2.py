"""ABI2 Python 适配器验证；不导入真实 torch、不调用 GPU。"""
import ctypes as ct
import gc
from pathlib import Path
import types
import sys
import pytest


@pytest.fixture
def adapter(monkeypatch):
    monkeypatch.setitem(sys.modules, 'torch', types.ModuleType('torch'))
    path = Path(__file__).resolve().parents[1]/'delivery/sglang-ffn-down-lt-abi2/down_proj.py'
    ns = {'__file__': str(path)}
    exec(compile(path.read_text(encoding='utf-8'), str(path), 'exec'), ns)
    return ns


@pytest.mark.parametrize('version', [None, 1, 2])
def test_library_protocol(adapter, monkeypatch, version):
    library = types.SimpleNamespace()
    for name in ('cublasLtGetVersion', 'lt_create', 'lt_count', 'lt_describe', 'lt_run', 'lt_destroy'):
        setattr(library, name, lambda *a: 0)
    if version is not None:
        library.lt_abi_version = lambda: version
    monkeypatch.setattr(ct, 'CDLL', lambda _: library)
    if version != 2:
        with pytest.raises(RuntimeError, match='ABI 2'):
            adapter['load_library']()
    else:
        assert adapter['load_library']().lt_describe.restype is ct.c_int


@pytest.mark.parametrize('mode', ['create_failure', 'describe_failure', 'no_match', 'success', 'interrupted'])
def test_plan_error_cleanup(adapter, mode):
    destroyed = []
    def create(*args):
        ct.cast(args[-1], ct.POINTER(ct.c_void_p))[0] = None if mode == 'create_failure' else 123
        return 3 if mode == 'create_failure' else 0
    def describe(handle, index, fields, workspace):
        if mode == 'interrupted':
            raise KeyboardInterrupt()
        if mode == 'describe_failure':
            return 7
        fields[:] = adapter['ALGORITHM'] if mode == 'success' else [0]*7
        return 0
    lib = types.SimpleNamespace(lt_create=create, lt_count=lambda _: 1, lt_describe=describe,
                                lt_destroy=lambda handle: destroyed.append(handle.value))
    if mode == 'success':
        plan = adapter['Plan'](lib, 4)
        assert plan.index == 0 and destroyed == []
        del plan
    else:
        expected = KeyboardInterrupt if mode == 'interrupted' else RuntimeError
        with pytest.raises(expected):
            adapter['Plan'](lib, 4)
    gc.collect()
    assert destroyed == ([] if mode == 'create_failure' else [123])
