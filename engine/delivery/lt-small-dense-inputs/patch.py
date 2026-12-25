"""只记录命中；数学实现在固定的独立官方源码中。"""
import os
FLAG='CAND_LT_SMALL_DENSE'


def apply(log):
    if os.environ.get(FLAG)!='1':return
    from sglang.srt.layers.quantization import unquant,lt_small_dense
    if not unquant._lt_small_dense_enabled:raise RuntimeError('Candidate source flag is not active')
    original=unquant.UnquantizedLinearMethod.apply
    def recorded(self,layer,x,bias=None):
        result=original(self,layer,x,bias)
        weight=layer.weight
        if x.ndim==2 and weight.ndim==2 and weight.shape[0]==4096 and weight.shape[1] in (4096,12288):
            log(hit=lt_small_dense.eligible(x,weight,bias),M=int(x.shape[0]),N=4096,K=int(weight.shape[1]),capture_mode=int(unquant.torch.cuda.is_current_stream_capturing()))
        return result
    unquant.UnquantizedLinearMethod.apply=recorded
