"""测量独立源码中的统一小矩阵分派，两个权重族分别保存正式结果。"""
import ast
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import textwrap
import torch
from safetensors import safe_open
from sglang.srt.layers.quantization import unquant

C=Path(__file__).resolve().parent
R=C.parents[1]
# 修改：使用 S4 传入的扫描器定位驱动目录，避免绑定个人工作区。
ROOT=Path(sys.argv[sys.argv.index('--scanner')+1]).resolve().parents[1]
site=json.loads((R/'site.json').read_text())
MODEL=Path(site['stack']['model']['path'])
record=json.loads((C/'sglang-source.json').read_text())
sys.path.insert(0,str(ROOT/'bin'))
from common import sglang_source_state
assert sglang_source_state(record)==record['state']
assert Path(unquant.__file__).resolve()==Path(record['sglang']['pythonpath'])/'sglang/srt/layers/quantization/unquant.py'
stock=Path(site['sglang']['pythonpath'])/'sglang/srt/layers/quantization/unquant.py'
assert stock.read_bytes()==(C/'original-unquant.py').read_bytes()
source=stock.read_text()
cls=next(n for n in ast.parse(source).body if isinstance(n,ast.ClassDef) and n.name=='UnquantizedLinearMethod')
fn=next(n for n in cls.body if isinstance(n,ast.FunctionDef) and n.name=='apply')
namespace=dict(vars(unquant));exec(textwrap.dedent(ast.get_source_segment(source,fn)),namespace)
stock_apply=namespace['apply'];method=unquant.UnquantizedLinearMethod()
wm=json.loads((MODEL/'model.safetensors.index.json').read_text())['weight_map']
FAMILY=os.environ.get('LT_FAMILY','square')
assert FAMILY in ('square','down')
LAYER=None


def load_layer(number,family=None):
    family=family or FAMILY
    prefix=f'model.language_model.layers.{number}.'
    if family=='down':target='mlp.down_proj'
    elif prefix+'self_attn.o_proj.weight' in wm:target='self_attn.o_proj'
    else:target='linear_attn.out_proj'
    key=prefix+target+'.weight'
    with safe_open(str(MODEL/wm[key]),framework='pt',device='cpu') as f:weight=f.get_tensor(key)
    assert weight.shape==(4096,12288 if family=='down' else 4096) and weight.dtype==torch.bfloat16
    layer=type('Layer',(),{})();layer.weight=weight.cuda();layer.use_intel_amx_backend=False
    layer.test_target=target
    return layer


def make_inputs(m):
    global LAYER
    if LAYER is None:LAYER=load_layer(0)
    return (torch.randn(m,LAYER.weight.shape[1],device='cuda',dtype=torch.bfloat16,
        generator=torch.Generator(device='cuda').manual_seed(20261210+m)),)


def original(x):return stock_apply(method,LAYER,x,None)


def candidate(x):
    unquant._lt_small_dense_enabled=True
    return method.apply(LAYER,x,None)


def candidate_off(x):
    previous=unquant._lt_small_dense_enabled
    try:
        unquant._lt_small_dense_enabled=False
        return method.apply(LAYER,x,None)
    finally:unquant._lt_small_dense_enabled=previous


def reference(x):return x.double()@LAYER.weight.double().T


if __name__=='__main__':
    spec=importlib.util.spec_from_file_location('formal_template',ROOT/'templates/candidate/micro.py')
    harness=importlib.util.module_from_spec(spec);spec.loader.exec_module(harness);harness.__file__=__file__
    target='mlp.down_proj' if FAMILY=='down' else 'linear_attn.out_proj'
    harness.CASE_METADATA=dict(id='layer0.'+target,dtype='bfloat16',weight_dtype='bfloat16',
        N=4096,K=12288 if FAMILY=='down' else 4096,quant_method='UnquantizedLinearMethod.apply',reference_kind='fp64',
        source=dict(kind='real_model',weights='checkpoint',checkpoint=str(MODEL),layer='layer0.'+target,
            revision_or_sha256=hashlib.sha256((MODEL/'model.safetensors.index.json').read_bytes()).hexdigest(),
            candidate_source_sha256=hashlib.sha256((C/'sglang-source.json').read_bytes()).hexdigest()))
    harness.make_inputs=make_inputs;harness.original=original;harness.candidate=candidate
    harness.candidate_off=candidate_off;harness.reference=reference
    sys.exit(harness.main())
