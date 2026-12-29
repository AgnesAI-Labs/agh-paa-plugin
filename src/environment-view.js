import template from './environment-view.html'
import { raw, validity } from './i18n.js'
import { validPosixPath } from './local-path.js'

const modes = { source: '匹配源码', fresh: '隔离推理环境', controller: '远端工作区 Python' }

function list(container, items) {
  container.replaceChildren(...items.map(text => {
    const item = document.createElement('li')
    item.textContent = text
    return item
  }))
}

function size(bytes) {
  const gib = bytes >= 2 ** 30
  return `${(bytes / (gib ? 2 ** 30 : 2 ** 20)).toFixed(1)} ${gib ? 'GiB' : 'MiB'}`
}

function server({ host, port, user }) {
  return `${user ? user + '@' : ''}${host}:${port}`
}

export function frameworkVersion(inventory) {
  const version = inventory.version || inventory.source?.version
  if (version) return raw(version)
  if (inventory.source?.commit) return raw(`Git ${inventory.source.commit.slice(0, 12)}`)
  const current = inventory.environments?.find(env => env.python === inventory.python)
  if (current?.version) return raw(current.version)
  const commit = current?.sourceCommit || current?.commit
  return commit ? raw(`Git ${commit.slice(0, 12)}`) : '未识别版本'
}

export function mountEnvironment(panel, ctx, hooks) {
  panel.innerHTML = template
  const find = name => panel.querySelector(`[data-env-${name}]`)
  const options = find('options'), select = find('select'), prepare = find('prepare'), mode = find('mode')
  const base = find('base'), delivery = find('delivery'), mirror = find('mirror')
  const preview = find('preview'), review = find('review'), status = find('status'), progress = find('progress')
  const resume = find('resume'), retry = find('retry'), dismiss = find('dismiss'), current = find('current')
  let inventory, plan, job, timer, epoch = 0
  const candidate = () => inventory.environments[select.selectedIndex]
  const draft = () => {
    const { host, user, port, key } = hooks.fields
    return { host: host.value, user: user.value, port: port.valueAsNumber, key: key.value }
  }
  const stop = () => clearTimeout(timer)
  const valid = ticket => ticket === epoch && !ctx.signal.aborted
  const visible = () => ctx.isVisible() && hooks.open() && !document.hidden
  const post = (action, body) => ctx.request(`/environment/${action}`, { method: 'POST', body })

  function clear() {
    ++epoch
    stop()
    plan = job = null
    preview.hidden = status.hidden = true
    review.disabled = options.disabled = resume.disabled = false
    current.hidden = false
    hooks.activity('')
  }

  function message(title, detail = '', error = false) {
    const reveal = status.hidden || error
    find('state').textContent = title
    find('detail').textContent = detail
    find('result').textContent = ''
    status.dataset.error = String(error)
    status.hidden = false
    progress.hidden = resume.hidden = retry.hidden = dismiss.hidden = true
    dismiss.textContent = '关闭任务状态'
    current.hidden = true
    if (reveal && visible() && (error || options.disabled)) status.scrollIntoView({ block: 'nearest' })
  }

  function showMode() {
    const controller = mode.value === 'controller'
    find('method').hidden = controller || !candidate()
    find('storage').hidden = controller
    find('index').hidden = mode.value !== 'fresh'
    find('explain').textContent = controller
      ? '先准备远端工作区 Python 3.12。由 AGH 主机下载并传到远端用户目录，不修改系统 Python。完成后重新检测推理环境。'
      : mode.value === 'source' ? '按安装版本查找准确提交，独立检出源码。不切换现有仓库，不更新推理依赖。'
        : '为 Linux x86_64（glibc）新建 Python 3.12、固定版本的 SGLang 和依赖。不会安装系统驱动、CUDA Toolkit 或模型权重。'
  }

  function choose() {
    const env = candidate()
    find('candidate').hidden = !env
    find('empty').hidden = Boolean(env)
    if (env) {
      const { compatible, exact, recommended, version, python, sourcePath, sourceCommit, commit, issues } = env
      const match = find('match')
      match.dataset.state = compatible ? 'ready' : 'pending'
      match.textContent = compatible ? 'L3 依赖静态匹配' : exact ? 'L3 依赖待核对' : 'L3 源码待匹配'
      find('rank').hidden = !recommended
      find('recommended').hidden = recommended || !inventory.environments.some(item => item.recommended)
      find('comparing').hidden = python === inventory.python
      find('python').textContent = python
      find('source').replaceChildren('源码：', sourcePath ? raw(sourcePath) : '未检测到',
        ...(sourceCommit ? [' · ', raw(`Git ${sourceCommit.slice(0, 12)}`)] : []))
      find('commit').replaceChildren(...(commit ? ['目标提交：', raw(commit)] : ['未确定准确提交，不会按相近版本猜测。']))
      const packages = Object.entries(env.versions || {}).map(([name, value]) => `${name} ${value}`)
      find('packages').replaceChildren(raw(packages.join(' · ')))
      const diff = find('diff')
      diff.hidden = !issues.length && !packages.length
      diff.open = false
      diff.querySelector('summary').textContent = issues.length ? `版本与依赖 · ${issues.length} 项需核对` : '查看依赖版本'
      list(find('issues'), issues)
      const use = find('use')
      use.textContent = !exact && !compatible ? '仅使用此推理 Python 并检测' : recommended ? '使用推荐环境并检测' : '使用此环境并检测'
      use.hidden = !python || (!exact && !compatible && !version) ||
        (hooks.fields.python.value === python && hooks.fields.sourcePath.value === (exact || compatible ? sourcePath : '') && !inventory.sourceIssue)
    }
    mode.querySelector('[value=source]').disabled = !env || env.exact
    mode.value = env && !env.exact && (env.commit || env.version) ? 'source' : 'fresh'
    prepare.open = !inventory.sourceIssue && !env?.compatible
    prepare.querySelector('summary').textContent = env ? '准备环境与管理目录' : '准备隔离推理环境'
    showMode()
  }

  function show(result) {
    clear()
    inventory = result
    const enabled = Boolean(result?.controller && Array.isArray(result.environments))
    panel.hidden = Boolean(result && !enabled)
    options.hidden = !enabled
    if (!enabled) return
    const { controller, environments, toolkit } = result
    find('host').textContent = server(draft())
    find('controller').replaceChildren(controller.version ? raw(controller.version) : '未检测到', ' · ',
      controller.ready ? controller.managed ? '插件托管' : '已就绪' : '需要 3.12',
      ...(controller.platform ? [' · ', raw(controller.platform)] : []))
    find('controller').dataset.state = controller.ready ? 'ready' : 'pending'
    find('inference').hidden = find('guide').hidden = !controller.ready
    find('tuning').parentElement.hidden = !controller.ready
    find('tuning').textContent = result.tunable ? 'L1 / L2 · 可调优' : 'L1 / L2 · 暂不可调优'
    find('tuning').dataset.state = result.tunable ? 'ready' : 'pending'
    find('deep').textContent = result.deepReady ? 'L3 · 参考实验检查通过' : 'L3 · 另需 S0 验证'
    find('toolkit').replaceChildren('CUDA Toolkit · ', toolkit ? raw(toolkit) : '未检测到')
    find('storage').open = find('guide').open = false
    base.value = ''
    mirror.value = 'pypi'
    delivery.value = 'remote'
    if (!controller.ready) {
      mode.value = 'controller'
      prepare.open = true
      prepare.querySelector('summary').textContent = '准备远端工作区 Python 3.12'
      showMode()
      return
    }
    mode.querySelector('[value=controller]').hidden = true
    find('count').textContent = `选择已发现的环境（${environments.length}）`
    select.replaceChildren(...environments.map((env, index) => {
      const version = env.version || (env.commit && `Git ${env.commit.slice(0, 12)}`)
      const label = [version && `SGLang ${version}`, `Python ${env.pythonVersion}`, env.python].filter(Boolean).join(' · ')
      const option = new Option(label, String(index))
      option.translate = false
      return option
    }))
    if (environments.length) {
      const pinned = hooks.fields.python.value ? environments.findIndex(env => env.python === result.python) : -1
      select.selectedIndex = pinned >= 0 ? pinned : Math.max(0, environments.findIndex(env => env.recommended))
    }
    choose()
  }

  function renderManaged(items) {
    const managed = find('managed')
    managed.hidden = !items.length
    managed.open = false
    find('list').replaceChildren(...items.map(item => {
      const entry = document.createElement('div')
      entry.className = 'setup-item'
      entry.append(modes[item.mode], ' · ', raw(item.path))
      if (item.active) entry.append(' · ', '正在使用，不能删除')
      else {
        const confirm = document.createElement('details')
        const label = document.createElement('summary')
        label.textContent = '删除此目录'
        const remove = document.createElement('button')
        remove.type = 'button'
        remove.className = 'text-button'
        remove.textContent = '确认永久删除'
        remove.onclick = () => apply(item.id)
        confirm.append(label, '删除后无法恢复：', raw(item.path), remove)
        entry.append(confirm)
      }
      return entry
    }))
  }

  function renderPlan(data, body) {
    plan = data
    const facts = find('facts')
    facts.replaceChildren()
    function fact(label, ...values) {
      const title = document.createElement('dt'), value = document.createElement('dd')
      title.textContent = label
      value.append(...values)
      facts.append(title, value)
    }
    fact(modes[data.mode], raw(server(body)))
    fact('目标目录', raw(data.target || data.base))
    fact('所需 / 可用', raw(`${size(data.requiredBytes)} / ${size(data.freeBytes)}`))
    if (data.python) fact('Python', raw(data.python))
    if (data.sourcePath) fact('源码', raw(data.sourcePath))
    if (data.commit) fact('Git', raw(data.commit))
    fact('下载方式', data.reuse ? '复用已准备的环境' : data.mode === 'source' && data.repo
      ? '使用服务器已有 Git 对象' : body.delivery === 'host' ? 'AGH 主机下载后通过 SSH 上传' : 'GPU 服务器直接下载')
    if (data.origins.length) fact('来源', raw(data.origins.join('\n')))
    const versions = find('versions')
    versions.hidden = !data.packages.length
    versions.open = data.packages.length <= 8
    versions.querySelector('summary').textContent = `组件与版本（${data.packages.length}）`
    list(versions.querySelector('ol'), data.packages)
    list(find('blockers'), data.issues)
    find('approval').hidden = !data.ready
    renderManaged(data.managed)
    preview.hidden = false
    status.hidden = true
    current.hidden = false
    preview.querySelector('h3').focus({ preventScroll: true })
    preview.scrollIntoView({ block: 'nearest' })
  }

  async function inspectPlan() {
    const controller = mode.value === 'controller'
    const source = mode.value === 'source' && candidate()
    const path = controller ? '' : base.value
    validity(base, path && !validPosixPath(path) ? '请填写规范的 Linux 绝对路径，不含反斜线、重复分隔符或相对路径段。' : '')
    if (!controller && !base.checkValidity()) {
      find('storage').open = true
      base.reportValidity()
      return
    }
    clear()
    const ticket = epoch
    review.disabled = true
    const body = { ...draft(), mode: mode.value, base: path, delivery: controller ? 'host' : delivery.value,
      mirror: mode.value === 'fresh' ? mirror.value : 'pypi', python: source ? source.python : '',
      sourcePath: source ? source.repo || source.sourcePath || (source.python === inventory.python ? hooks.fields.sourcePath.value : '') : '' }
    message('正在核对目标目录、空间与来源…')
    try {
      const data = await post('plan', body)
      if (valid(ticket)) renderPlan(data, body)
    } catch (error) {
      if (valid(ticket)) {
        message('无法生成计划', error.message, true)
        retry.hidden = dismiss.hidden = false
      }
    } finally {
      if (valid(ticket)) review.disabled = false
    }
  }

  function renderJob(data) {
    const { status: state, detail, id } = data
    const linked = job?.id === id ? job.mode : ''
    job = { id, mode: linked, running: state === 'running' }
    const running = state === 'running'
    options.disabled = running
    hooks.activity(running ? '正在准备环境' : '')
    if (state === 'ready' && linked && visible()) {
      hooks.use(data, linked)
      return
    }
    message(running ? '正在准备环境' : state === 'ready' ? '准备完成，请核对目标服务器后重新检测。' : '环境准备失败', detail, state === 'failed')
    find('result').textContent = [data.host && server(data), running && data.name, data.python, data.sourcePath].filter(Boolean).join('\n')
    dismiss.hidden = false
    dismiss.textContent = running ? '停止跟踪（任务继续）' : '关闭任务状态'
    resume.hidden = state !== 'ready' || !linked
    retry.hidden = state !== 'failed' || !linked
    if (running) {
      progress.hidden = false
      progress.value = data.progress
      find('state').append(` · ${data.progress}%`)
      if (visible()) timer = setTimeout(poll, 1800)
    }
  }

  async function poll() {
    stop()
    const ticket = ++epoch
    resume.disabled = true
    try {
      const data = await ctx.request(job ? `/environment/status/${encodeURIComponent(job.id)}` : '/environment/current')
      if (!valid(ticket)) return
      if (data.status === 'idle') {
        message('当前没有准备任务。')
        dismiss.hidden = false
        options.disabled = false
      } else renderJob(data)
    } catch (error) {
      if (!valid(ticket)) return
      message('未能读取进度，请刷新状态后再操作。', error.message, true)
      resume.hidden = dismiss.hidden = false
      dismiss.textContent = '停止跟踪（任务继续）'
    } finally {
      if (valid(ticket)) resume.disabled = false
    }
  }

  async function apply(id) {
    if (!plan || (!id && !plan.ready)) return
    const { planHash, mode } = plan
    clear()
    const ticket = epoch
    options.disabled = true
    hooks.activity(id ? '删除托管目录' : '正在准备环境')
    message('请在 AGH 中核对并批准操作。')
    try {
      const data = await post(id ? 'remove' : 'start', id ? { planHash, id } : { planHash })
      if (!valid(ticket)) return
      if (id) {
        if (!data.removed) throw Error('无法读取 PAA 服务回执。')
        hooks.removed()
      } else {
        job = { id: data.id, mode }
        renderJob(data)
      }
    } catch (error) {
      if (!valid(ticket)) return
      hooks.activity('')
      options.disabled = false
      message('未确认操作结果，请重新核对后再试。', error.message, true)
      retry.hidden = current.hidden = dismiss.hidden = false
    }
  }

  function watch() {
    stop()
    if (job?.running && !progress.hidden && visible()) void poll()
  }
  ctx.signal.addEventListener('abort', stop, { once: true })
  document.addEventListener('visibilitychange', watch, { signal: ctx.signal })
  options.oninput = event => {
    clear()
    if (event.target === select) choose()
    if (event.target === mode) showMode()
  }
  find('manual').onclick = hooks.manual
  find('recommended').onclick = () => {
    clear()
    select.selectedIndex = inventory.environments.findIndex(env => env.recommended)
    choose()
    select.focus()
  }
  find('use').onclick = () => {
    const env = candidate()
    hooks.use({ python: env.python, sourcePath: env.compatible || env.exact ? env.sourcePath : '' })
  }
  find('start').onclick = () => apply()
  review.onclick = retry.onclick = inspectPlan
  dismiss.onclick = clear
  resume.onclick = poll
  current.onclick = () => {
    clear()
    message('正在读取准备任务…')
    void poll()
  }
  return { show, watch, clear }
}
