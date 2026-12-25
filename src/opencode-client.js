// Profile effects are journaled before admission. Only send a single-use envelope.
export async function aiAction(request, action, value = '') {
  const path = `/ai/${action}`
  const body = {}
  if (action !== 'remove' && (value || action === 'save')) {
    const input = value.trim()
    if (!/^sk-[A-Za-z0-9_-]{12,256}$/.test(input)) throw Error('请填写有效的 DeepSeek API Key（以 sk- 开头）。')
    if (!globalThis.crypto?.subtle) throw Error('请通过 HTTPS 或 localhost 访问 AGH 后再提交密钥。')
    const { token, key } = await request('/ai/key')
    const cipher = await crypto.subtle.importKey('raw', Uint8Array.from(atob(key), c => c.charCodeAt(0)), 'AES-GCM', false, ['encrypt'])
    const encoder = new TextEncoder()
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const bytes = encoder.encode(input)
    try {
      const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(`paa:${path}:${token}`) }, cipher, bytes)
      body.token = token
      body.payload = btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)))
    } finally {
      bytes.fill(0)
    }
  }
  return request(path, { method: 'POST', body })
}
