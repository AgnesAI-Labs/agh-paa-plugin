// Mirror api/model_check.py MODEL_REFERENCE. Only the experiment host can
// decide whether a real directory, weights and GPU allocation are usable.
export function validModel(value) {
  if (typeof value !== 'string' || value.length > 8190 ||
      (value.length > 4095 && [...value].length > 4095)) return false
  if (!value.startsWith('/')) return /^(?:Qwen\/)?[A-Za-z0-9][A-Za-z0-9_.+-]{0,159}$/.test(value)
  const parts = value.slice(1).split('/')
  if (parts.at(-1) === '') parts.pop()
  return parts.length > 0 && /^[\p{L}\p{N}_][\p{L}\p{N}_ .@+-]*$/u.test(parts.pop()) &&
    parts.every(part => /^\.*[\p{L}\p{N}_@+-][\p{L}\p{N}_ .@+-]*$/u.test(part))
}

export function preflightPath(model, count) {
  const path = `/v1/paa/runs/preflight?model=${encodeURIComponent(model)}`
  return count == null ? path : `${path}&gpu_num=${count}`
}
