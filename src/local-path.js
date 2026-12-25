// Shared by the AGH service and the browser. Remote paths always belong to Linux.
export function validPosixPath(value) {
  return typeof value === 'string' && value.startsWith('/') && value.length > 1 && value.length <= 512 &&
    !/[\\\p{Cc}]|\/\/|\/\.{1,2}(?:\/|$)/u.test(value)
}

// Windows also treats a device name followed by spaces and an extension as a device.
const device = /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i

export function validDrivePath(value, directory = false) {
  if (typeof value !== 'string' || !/^[a-zA-Z]:[\\/]/.test(value) || /[\p{Cc}\p{Cs}\p{Bidi_Control}\p{Zl}\p{Zp}<>"|?*]/u.test(value)) return false
  if (directory && value.length === 3) return true
  const tail = directory ? value.slice(3).replace(/[\\/]$/, '') : value.slice(3)
  return tail.split(/[\\/]/).every(part => part && part.length <= 255 && !/[:]|[. ]$/.test(part) && !device.test(part))
}

export function validKeyPath(value, hostPlatform) {
  return typeof value === 'string' && !value.includes('PRIVATE KEY-----') &&
    (hostPlatform === 'win32' ? value.length <= 512 && validDrivePath(value) : validPosixPath(value))
}

export function keyHint(hostPlatform) {
  return hostPlatform === 'win32' ? {
    placeholder: 'C:\\Users\\user\\.ssh\\id_ed25519',
    title: '请输入 Windows 主机上的完整盘符路径，不支持相对路径、网络共享或设备名。',
    help: '请在 Windows 主机安装 OpenSSH 客户端。用运行 AGH 的账户核对 Linux 服务器指纹，写入 %USERPROFILE%\\.ssh\\known_hosts，确保可免交互登录。',
  } : {
    placeholder: '/home/user/.ssh/id_ed25519',
    title: '请输入 AGH 主机上以 / 开头的绝对路径，不含反斜线、重复分隔符或相对路径段。',
    help: '请在 AGH 主机上用运行 AGH 的账户核对 Linux 服务器指纹，写入 ~/.ssh/known_hosts，确保可免交互登录。',
  }
}

export function keyError(value, hostPlatform) {
  if (!value || validKeyPath(value, hostPlatform)) return ''
  if (value.includes('PRIVATE KEY-----')) return '请只填写私钥文件路径，不要粘贴私钥。'
  if (value.length > 512) return '私钥路径不能超过 512 个字符。'
  return keyHint(hostPlatform).title
}
