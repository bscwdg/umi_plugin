// packages/ai-digest/ui/index.js —— Umi Claw 插件页面（全信任同页 UI）
//
// 宿主通过 `mount(container, ctx)` 挂载；页面在 Shadow DOM 内渲染，只依赖宿主
// 提供的 CSS 变量和 ctx.invoke，不 import 任何宿主模块。ctx.invoke 返回宿主
// `plugin:isolated:invoke` 的原始信封 `{ok,data}` / `{ok:false,error}`。

'use strict'

const state = {
  root: null,
  ctx: null,
  busy: false,
  items: [],
  error: '',
  notice: '',
  config: null,
  draftTimes: [],
  savingSchedule: false
}

function h(tag, props, children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props || {})) {
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (key === 'onClick') node.addEventListener('click', value)
    else if (key === 'onInput') node.addEventListener('input', value)
    else if (key === 'onChange') node.addEventListener('change', value)
    else if (value !== undefined && value !== null) node.setAttribute(key, String(value))
  }
  for (const child of children || []) {
    if (child) node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child)
  }
  return node
}

function formatDate(value) {
  return String(value || '').slice(5).replace('-', '/')
}

function formatRunLabel(item) {
  const date = formatDate(item.date)
  const createdAt = Number(item.createdAt)
  if (!Number.isFinite(createdAt)) return date
  try {
    const time = new Date(createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    return `${date} ${time}`
  } catch {
    return date
  }
}

function parseTimes(value) {
  const source = typeof value === 'string' ? value : ''
  const times = source
    .split(',')
    .map((part) => part.trim())
    .filter((part) => /^([01]\d|2[0-3]):[0-5]\d$/.test(part))
  return times.length ? [...new Set(times)].sort() : ['08:30']
}

function range(startHour, endHour, step) {
  const out = []
  for (let hour = startHour; hour <= endHour; hour += step) out.push(`${String(hour).padStart(2, '0')}:00`)
  return out
}

const SCHEDULE_PRESETS = [
  { label: '每天 08:30', times: ['08:30'] },
  { label: '08:30 / 12:30 / 14:30', times: ['08:30', '12:30', '14:30'] },
  { label: '08:00–20:00 每 2 小时', times: range(8, 20, 2) },
  { label: '08:00–20:00 每 1 小时', times: range(8, 20, 1) }
]

async function loadConfig() {
  if (!state.ctx || typeof state.ctx.getConfig !== 'function') return
  try {
    const config = await state.ctx.getConfig()
    state.config = config && typeof config === 'object' ? config : {}
    state.draftTimes = parseTimes(state.config.time)
  } catch {
    state.config = {}
    state.draftTimes = ['08:30']
  }
  render()
}

async function saveSchedule(times) {
  if (state.savingSchedule || !state.ctx || typeof state.ctx.saveConfig !== 'function') return
  state.savingSchedule = true
  state.error = ''
  state.notice = ''
  const normalized = [...new Set(times)].filter((value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value)).sort()
  try {
    await state.ctx.saveConfig({ ...(state.config || {}), time: (normalized.length ? normalized : ['08:30']).join(',') })
    state.draftTimes = normalized.length ? normalized : ['08:30']
    state.notice = `定时采集已保存：${state.draftTimes.join(' / ')}；插件会按新配置重启。`
  } catch (error) {
    state.error = error?.message || '保存定时设置失败'
  } finally {
    state.savingSchedule = false
    render()
  }
}

function renderSchedule() {
  const section = h('section', { class: 'ai-digest-schedule' }, [
    h('div', { class: 'schedule-head' }, [
      h('h3', { text: '定时采集' }),
      h('span', { class: 'muted', text: '时间由插件 configSchema 的 time 决定；可多选' })
    ]),
    h(
      'div',
      { class: 'schedule-presets' },
      SCHEDULE_PRESETS.map((preset) =>
        h('button', {
          class: 'btn',
          onClick: () => saveSchedule(preset.times),
          disabled: state.savingSchedule ? 'disabled' : null,
          text: preset.label
        })
      )
    )
  ])

  const rows = h('div', { class: 'schedule-times' }, [])
  state.draftTimes.forEach((time, index) => {
    rows.appendChild(
      h('div', { class: 'schedule-time-row' }, [
        h('input', {
          class: 'form-input schedule-time',
          type: 'time',
          value: time,
          disabled: state.savingSchedule ? 'disabled' : null,
          onInput: (event) => {
            state.draftTimes[index] = event.target.value
          }
        }),
        h('button', {
          class: 'btn',
          onClick: () => {
            state.draftTimes.splice(index, 1)
            if (!state.draftTimes.length) state.draftTimes = ['08:30']
            render()
          },
          disabled: state.savingSchedule ? 'disabled' : null,
          text: '删除'
        })
      ])
    )
  })
  section.appendChild(rows)
  section.appendChild(
    h('div', { class: 'schedule-actions' }, [
      h('button', {
        class: 'btn',
        onClick: () => {
          state.draftTimes.push('12:00')
          render()
        },
        disabled: state.savingSchedule ? 'disabled' : null,
        text: '添加时间'
      }),
      h('button', {
        class: 'btn primary',
        onClick: () => saveSchedule(state.draftTimes),
        disabled: state.savingSchedule ? 'disabled' : null,
        text: state.savingSchedule ? '保存中…' : '保存定时'
      })
    ])
  )
  return section
}

function render() {
  const root = state.root
  if (!root) return
  root.replaceChildren()

  const header = h('header', { class: 'ai-digest-head' }, [
    h('div', {}, [
      h('h2', { text: '每日 AI 简报' }),
      h('p', { class: 'muted', text: state.notice || '来自插件自己的页面；设置与权限仍由宿主管理。' })
    ]),
    h('div', { class: 'ai-digest-actions' }, [
      h('button', { class: 'btn', onClick: reload, disabled: state.busy ? 'disabled' : null, text: '刷新历史' }),
      h('button', { class: 'btn primary', onClick: runDigest, disabled: state.busy ? 'disabled' : null }, [
        state.busy ? '生成中…' : '立即生成'
      ])
    ])
  ])
  root.appendChild(header)
  root.appendChild(renderSchedule())

  if (state.error) {
    root.appendChild(h('p', { class: 'error', text: state.error }))
  }

  const list = h('section', { class: 'ai-digest-list' }, [])
  if (!state.items.length) {
    list.appendChild(h('p', { class: 'muted', text: '还没有简报。点「立即生成」试一次。' }))
  }
  for (const item of state.items) {
    const details = h('details', { class: 'ai-digest-item' }, [
      h('summary', {}, [
        h('strong', { text: formatRunLabel(item) }),
        h('span', { class: 'badge', text: item.status || 'ok' }),
        h('span', { class: 'muted', text: `${item.itemCount ?? 0} 条` })
      ])
    ])
    const body = h('div', { class: 'ai-digest-body' }, [])
    const pre = h('pre', { text: item.markdown || '（空）' })
    body.appendChild(pre)
    if (Array.isArray(item.warnings) && item.warnings.length) {
      body.appendChild(h('p', { class: 'muted', text: item.warnings.join('；') }))
    }
    details.appendChild(body)
    list.appendChild(details)
  }
  root.appendChild(list)
}

async function invoke(method, payload) {
  if (!state.ctx || typeof state.ctx.invoke !== 'function') {
    return { ok: false, error: { code: 'PLUGIN_NOT_READY', message: '宿主桥未就绪' } }
  }
  return state.ctx.invoke(method, payload)
}

async function reload() {
  state.error = ''
  try {
    // ctx.invoke 返回宿主外层 {ok,data:<插件返回>}；插件自己的 ok 在 data 里。
    const result = await invoke('history', { limit: 10 })
    const inner = result?.data
    if (!result || result.ok !== true || inner?.ok === false) {
      state.error = inner?.error?.message || result?.error?.message || '读取历史失败'
      state.items = []
    } else {
      state.items = Array.isArray(inner?.items) ? inner.items : []
      // db-runs 是正常模式；只有 memory/kv 等才是降级
      if (inner?.mode && inner.mode !== 'db' && inner.mode !== 'db-runs') {
        state.notice = `当前存储降级为 ${inner.mode}；重启插件后可能恢复。`
      }
    }
  } catch (error) {
    state.error = error?.message || '读取历史失败'
  } finally {
    render()
  }
}

async function runDigest() {
  if (state.busy) return
  state.busy = true
  state.error = ''
  render()
  let result
  try {
    result = await invoke('run', { force: true })
    const inner = result?.data
    if (!result || result.ok !== true || inner?.ok === false) {
      const code = result?.error?.code ?? inner?.error?.code
      state.error =
        code === 'PLUGIN_TIMEOUT'
          ? '调用超时：任务可能仍在后台完成，请稍后点“刷新历史”查看；不会重复生成。'
          : inner?.error?.message || result?.error?.message || '生成失败'
      return
    }
    state.notice = `已生成 ${formatDate(inner?.data?.date)} 的简报`
  } catch (error) {
    state.error = error?.message || '生成失败'
  } finally {
    state.busy = false
    render()
  }
  await reload()
}

export function mount(container, ctx) {
  state.root = container
  state.ctx = ctx
  state.items = []
  state.error = ''
  state.notice = ''
  state.config = null
  state.draftTimes = ['08:30']
  render()
  void loadConfig()
  void reload()
  return () => {
    state.root = null
    state.ctx = null
    state.items = []
    state.config = null
    state.draftTimes = []
    container.replaceChildren()
  }
}

export function unmount() {
  state.root?.replaceChildren()
  state.root = null
  state.ctx = null
  state.items = []
}
