# Candidate patch skeleton. bin/server.py imports this file and calls apply(log) once per process.
# Rules: do nothing unless the env flag is set; check the trigger condition on every call and fall back to the
# original path otherwise.
# log(hit=..., **shape) must be called on EVERY call of the target op, hit or miss (TODO L2):
#   - hits prove coverage (rank x eager/Graph) for the shapes S3 declared;
#   - misses let hit_share.py report how much real traffic the candidate actually covers.
# Use the same shape keys for hits and misses (e.g. M, N, K). Do not log calls of unrelated ops.
import os

FLAG = 'CAND_EXAMPLE'  # rename to CAND_<ID>


def apply(log):
    if os.environ.get(FLAG) != '1':
        return
    # Example: wrap one method. Replace module, class and condition with the real target.
    from sglang.srt.layers.quantization import unquant
    original = unquant.UnquantizedLinearMethod.apply

    def patched(self, layer, x, bias=None):
        w = layer.weight
        if x.ndim == 2 and tuple(w.shape) == (48, 5120):  # the target op
            hit = 2 <= x.shape[0] <= 8                     # the candidate's trigger condition
            log(hit=hit, M=int(x.shape[0]), N=int(w.shape[0]), K=int(w.shape[1]))
            if hit:
                return original(self, layer, x, bias)  # replace with the candidate implementation
        return original(self, layer, x, bias)

    unquant.UnquantizedLinearMethod.apply = patched
