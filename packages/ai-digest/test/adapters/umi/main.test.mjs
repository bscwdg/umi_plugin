// packages/ai-digest/test/adapters/umi/main.test.mjs —— Umi 适配壳 fake ctx 契约测试
//
// 对应任务书 §10 与 AGENTS §7.1：fake ctx 记录 registerIpc/jobs/services/onDispose
// 的真实调用，断言调度重算、run/latest IPC、db->kv->内存降级与缺能力矩阵。
// 适配壳的 require('./core/*') 按 dist 布局书写，所以本文件先跑生成器再 require dist 实物，
// 不为主仓库源码单开一套 require 路径，避免测试与打包布局漂移。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureGenerated, fakeClock, fakeLogger, loadFixture, FIXTURE_NOW } from '../../../../../test/_lib.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const pkgRoot = join(here, '..', '..', '..')
const require = createRequire(import.meta.url)

// dist 由 npm test 预构建；单文件直跑且 marker 缺失时才触发生成（生成器自带跨进程锁）
ensureGenerated()
const umi = require(join(pkgRoot, 'dist', 'umi', 'main.js'))
const { createCompositeStorage } = require(join(pkgRoot, 'dist', 'umi', 'core', 'storage.js'))
const { todayKey } = require(join(pkgRoot, 'dist', 'umi', 'core', 'time.js'))
const { ERROR_CODES, HTTP_TIMEOUT_MS } = require(join(pkgRoot, 'dist', 'umi', 'core', 'types.js'))

const flush = () => new Promise((resolve) => setImmediate(resolve))
const TABLE = 'ai_digest'

function fixtureRoutes() {
  return [
    { match: /hn\.algolia\.com.*query=AI/, body: loadFixture('hn-ai.json') },
    { match: /hn\.algolia\.com.*query=LLM/, body: loadFixture('hn-llm.json') },
    { match: /export\.arxiv\.org/, body: loadFixture('arxiv.xml') }
  ]
}

/** 宿主 http 服务：形状对齐 pluginHttpService（fetch 入参对象，返回 status/headers/body） */
function fakeHttpService(routes = fixtureRoutes()) {
  const calls = []
  return {
    calls,
    fetch(input) {
      calls.push(input)
      const route = routes.find((item) => item.match.test(input.url))
      if (!route) {
        return Promise.reject(
          Object.assign(new Error(`fake http 未配置路由：${input.url}`), { code: ERROR_CODES.OPERATION_FAILED })
        )
      }
      if (route.reject) return Promise.reject(route.reject)
      return Promise.resolve(route.reply ?? { status: 200, headers: {}, body: route.body ?? '' })
    }
  }
}

/** 宿主 db 服务：对齐 pluginDb 第三方面（migrate/get/create/update/list，单主键内部包 pk） */
function fakeDbService(options = {}) {
  const rows = new Map()
  const calls = []
  const failOn = options.failOn ?? new Set()
  const maybeFail = (method) => {
    if (failOn.has(method)) {
      throw Object.assign(new Error(`db.${method} 注入故障`), { code: ERROR_CODES.OPERATION_FAILED })
    }
  }
  return {
    calls,
    async migrate() {
      calls.push({ method: 'migrate' })
      maybeFail('migrate')
    },
    async get(table, id) {
      calls.push({ method: 'get', table, id })
      maybeFail('get')
      return rows.get(`${table}:${id}`) ?? null
    },
    async create(table, values) {
      calls.push({ method: 'create', table, values })
      maybeFail('create')
      rows.set(`${table}:${values.id}`, values)
      return values
    },
    async update(table, id, patch) {
      calls.push({ method: 'update', table, id, patch })
      maybeFail('update')
      rows.set(`${table}:${id}`, { ...(rows.get(`${table}:${id}`) ?? {}), ...patch })
      return { changes: 1 }
    },
    async list(table, query) {
      calls.push({ method: 'list', table, query })
      maybeFail('list')
      return [...rows.values()].sort((a, b) => b.id.localeCompare(a.id)).slice(0, query?.limit ?? 50)
    }
  }
}

/** 宿主 kv 服务：keys() 已剥插件命名空间（pluginKv 实测行为），set(null) 即删除 */
function fakeKvService(options = {}) {
  const data = new Map()
  const calls = []
  return {
    data,
    calls,
    async get(key) {
      calls.push({ method: 'get', key })
      if (options.failGet) throw Object.assign(new Error('kv.get 注入故障'), { code: ERROR_CODES.OPERATION_FAILED })
      return data.has(key) ? data.get(key) : null
    },
    async set(key, value) {
      calls.push({ method: 'set', key })
      if (options.failSet) throw Object.assign(new Error('kv.set 注入故障'), { code: ERROR_CODES.OPERATION_FAILED })
      if (value === null) data.delete(key)
      else data.set(key, value)
    },
    async keys() {
      calls.push({ method: 'keys' })
      return [...data.keys()]
    }
  }
}

/** 宿主 openclaw 服务：isolated chat 只回 {text,model}，status 回公开摘要 */
function fakeOpenclaw(options = {}) {
  const calls = []
  return {
    calls,
    async status() {
      calls.push({ method: 'status' })
      if (options.statusFail) throw new Error('网关未就绪')
      return { ready: options.ready !== false }
    },
    async chat(input) {
      calls.push({ method: 'chat', input })
      if (options.failChat) {
        throw Object.assign(new Error('chat 注入故障'), { code: ERROR_CODES.TIMEOUT })
      }
      return { text: options.text ?? loadFixture('model.md'), model: 'fake-model' }
    }
  }
}

function fakeNotifications(options = {}) {
  const shown = []
  return {
    shown,
    async show(notification) {
      if (options.fail) throw new Error('通知通道不可用')
      shown.push(notification)
    }
  }
}

/** 记录型 fake ctx：形状对齐 pluginProcessChild 的 ctx（jobs.timeout 返回取消函数） */
function fakeCtx(overrides = {}) {
  const handlers = new Map()
  const jobs = []
  const disposers = []
  const ctx = {
    config: overrides.config,
    logger: fakeLogger(),
    services: overrides.services ?? {},
    registerIpc(method, handler) {
      if (!/^[A-Za-z][\w.-]*$/.test(method)) throw new Error(`非法 IPC 方法名：${method}`)
      handlers.set(method, handler)
    },
    onDispose(fn) {
      disposers.push(fn)
    },
    jobs: {
      timeout(ms, fn, opts) {
        const entry = { ms, fn, opts, cancelled: false }
        jobs.push(entry)
        return () => {
          entry.cancelled = true
        }
      },
      every() {
        throw new Error('ai-digest 调度必须用 timeout 重算，不应注册 every')
      },
      count() {
        return jobs.length
      }
    }
  }
  return {
    ctx,
    handlers,
    jobs,
    disposers,
    invoke: (method, payload) => handlers.get(method)(payload),
    fireJob: (index) => jobs[index].fn()
  }
}

function fixtureServices(overrides = {}) {
  const services = {
    db: overrides.db === undefined ? fakeDbService() : overrides.db,
    kv: overrides.kv === undefined ? fakeKvService() : overrides.kv,
    http: overrides.http === undefined ? fakeHttpService() : overrides.http,
    openclaw: overrides.openclaw === undefined ? fakeOpenclaw() : overrides.openclaw,
    notifications: overrides.notifications === undefined ? fakeNotifications() : overrides.notifications
  }
  // null 表示宿主根本没下发该服务（services 映射里缺键）
  for (const [key, value] of Object.entries(services)) {
    if (value === null) delete services[key]
  }
  return services
}

function activateHarness(overrides = {}) {
  const harness = fakeCtx(overrides)
  umi.activate(harness.ctx)
  return harness
}

test('activate：注册 run/latest/history IPC、一个 timeout 调度与 onDispose，方法名合宿主正则', async () => {
  const harness = activateHarness({ services: fixtureServices() })
  await flush()
  assert.deepEqual([...harness.handlers.keys()].sort(), ['history', 'latest', 'run'])
  for (const method of harness.handlers.keys()) {
    assert.match(method, /^[A-Za-z][\w.-]*$/)
  }
  assert.equal(harness.jobs.length, 1)
  assert.equal(harness.jobs[0].opts.name, 'ai-digest-cron')
  assert.equal(harness.disposers.length, 1)
  assert.ok(harness.ctx.logger.records.some((r) => r.message.includes('ai-digest 已激活')))
})

test('run：完整链路落 db（migrate+create）、调模型、发通知，记录字段对齐迁移表', async () => {
  const db = fakeDbService()
  const kv = fakeKvService()
  const http = fakeHttpService()
  const openclaw = fakeOpenclaw()
  const notifications = fakeNotifications()
  const harness = activateHarness({ services: fixtureServices({ db, kv, http, openclaw, notifications }) })
  await flush()

  const result = await harness.invoke('run')
  const today = todayKey(Date.now())

  assert.equal(result.ok, true)
  assert.equal(result.status, 'ok')
  assert.equal(result.source, 'model')
  assert.equal(result.date, today)
  assert.ok(result.itemCount >= 3 && result.itemCount <= 8)
  assert.ok(result.markdown.startsWith('## 今日要点'))

  assert.ok(db.calls.some((c) => c.method === 'migrate'))
  const createCall = db.calls.find((c) => c.method === 'create')
  assert.equal(createCall.table, TABLE)
  assert.deepEqual(Object.keys(createCall.values).sort(), [
    'created_at',
    'id',
    'item_count',
    'markdown',
    'payload_json',
    'status',
    'trigger'
  ])
  assert.equal(createCall.values.id, today)
  assert.equal(createCall.values.trigger, 'manual')
  assert.equal(kv.data.size, 0, 'db 可用时不应写 kv（读路径会做故障恢复检查）')

  const chatCall = openclaw.calls.find((c) => c.method === 'chat')
  assert.ok(chatCall)
  assert.equal(chatCall.input.conversationKey, undefined, '不传会话键，由宿主强制隔离')
  assert.ok(Array.isArray(chatCall.input.messages))

  assert.equal(notifications.shown.length, 1)
  const note = notifications.shown[0]
  assert.ok(note.title.length <= 40)
  assert.ok(note.body.length <= 500)
  assert.ok(note.title.includes(today.slice(5).replace('-', '/')))

  assert.ok(http.calls.every((call) => call.method === 'GET'))
  assert.ok(http.calls.length >= 3, 'HN 两条查询 + arXiv 一条')
})

test('run 幂等：当天第二次直接回缓存，不再抓取/调模型/通知；force 才重跑', async () => {
  const http = fakeHttpService()
  const openclaw = fakeOpenclaw()
  const notifications = fakeNotifications()
  const harness = activateHarness({ services: fixtureServices({ http, openclaw, notifications }) })
  await flush()

  const first = await harness.invoke('run')
  const callsAfterFirst = http.calls.length
  const second = await harness.invoke('run')
  assert.equal(second.cached, true)
  assert.equal(second.markdown, first.markdown)
  assert.equal(http.calls.length, callsAfterFirst)
  assert.equal(openclaw.calls.filter((c) => c.method === 'chat').length, 1)
  assert.equal(notifications.shown.length, 1)

  const forced = await harness.invoke('run', { force: true, junk: 1 })
  assert.equal(forced.ok, true)
  assert.equal(forced.cached, undefined)
  assert.ok(http.calls.length > callsAfterFirst)
  assert.equal(notifications.shown.length, 2)
})

test('latest：无历史回 PLUGIN_NOT_FOUND 信封；run 之后可读回同一份简报', async () => {
  const harness = activateHarness({ services: fixtureServices() })
  await flush()
  const empty = await harness.invoke('latest')
  assert.equal(empty.ok, false)
  assert.equal(empty.error.code, ERROR_CODES.NOT_FOUND)

  const run = await harness.invoke('run')
  const latest = await harness.invoke('latest')
  assert.equal(latest.ok, true)
  assert.equal(latest.markdown, run.markdown)
  assert.equal(latest.date, run.date)
})

test('history：无数据返回空数组；run 后返回归一化列表并夹紧 limit', async () => {
  const harness = activateHarness({ services: fixtureServices() })
  await flush()
  const empty = await harness.invoke('history')
  assert.equal(empty.ok, true)
  assert.deepEqual(empty.items, [])

  const run = await harness.invoke('run')
  const history = await harness.invoke('history', { limit: 1 })
  assert.equal(history.ok, true)
  assert.equal(history.items.length, 1)
  assert.equal(history.items[0].date, run.date)
  assert.equal(history.items[0].markdown, run.markdown)
  assert.ok(Array.isArray(history.items[0].items))
  // 运行历史优先于“每天一行”的主表
  assert.equal(history.mode, 'db-runs')
})

test('db 写入故障：自动降级 kv（日期键+latest 指针），结果照发且 warning 留痕', async () => {
  const db = fakeDbService({ failOn: new Set(['create', 'update']) })
  const kv = fakeKvService()
  const notifications = fakeNotifications()
  const harness = activateHarness({ services: fixtureServices({ db, kv, notifications }) })
  await flush()

  const result = await harness.invoke('run')
  assert.equal(result.ok, true)
  // 组合存储内部吞掉单级故障并降级：warning 走宿主日志，不进结果信封
  assert.ok(harness.ctx.logger.records.some((r) => r.level === 'warn' && r.message.includes('降级')))
  const dateKey = [...kv.data.keys()].find((key) => key.startsWith('digest:'))
  assert.ok(dateKey)
  assert.ok(kv.data.has('latest'))
  const saved = JSON.parse(kv.data.get(dateKey))
  assert.equal(saved.id, result.date)
  assert.equal(notifications.shown.length, 1)

  // 降级后仍要重试高优先级后端：db 的 create 一直失败，但 latest 不能只依赖 kv，
  // 否则 db 恢复后 kv 故障期记录会消失。这里断言 latest 仍可读，且确实重新问过 db。
  const latest = await harness.invoke('latest')
  assert.equal(latest.ok, true)
  assert.equal(latest.markdown, result.markdown)
  assert.ok(db.calls.some((c) => c.method === 'list' || c.method === 'get'), '应重试 db 读路径')
})

test('缺 db 服务：kv 直接接管，run/latest 闭环', async () => {
  const kv = fakeKvService()
  const harness = activateHarness({ services: fixtureServices({ db: null, kv }) })
  await flush()
  const result = await harness.invoke('run')
  assert.equal(result.ok, true)
  assert.ok(kv.data.has('latest'))
  const latest = await harness.invoke('latest')
  assert.equal(latest.ok, true)
  assert.equal(latest.date, result.date)
})

test('db 与 kv 都不可写：内存兜底，通知照发，同进程 latest 仍可读', async () => {
  const kv = fakeKvService({ failSet: true })
  const notifications = fakeNotifications()
  const harness = activateHarness({ services: fixtureServices({ db: null, kv, notifications }) })
  await flush()
  const result = await harness.invoke('run')
  assert.equal(result.ok, true)
  assert.ok(harness.ctx.logger.records.some((r) => r.level === 'warn' && r.message.includes('降级')))
  assert.equal(notifications.shown.length, 1)
  const latest = await harness.invoke('latest')
  assert.equal(latest.ok, true)
  assert.equal(latest.markdown, result.markdown)
})

test('缺 http 服务：返回 PERMISSION_DENIED，不抓取、不调模型、不发通知', async () => {
  const openclaw = fakeOpenclaw()
  const notifications = fakeNotifications()
  const harness = activateHarness({ services: fixtureServices({ http: null, openclaw, notifications }) })
  await flush()
  const result = await harness.invoke('run')
  assert.equal(result.ok, false)
  assert.equal(result.error.code, ERROR_CODES.PERMISSION_DENIED)
  assert.equal(openclaw.calls.filter((c) => c.method === 'chat').length, 0)
  assert.equal(notifications.shown.length, 0)
})

test('http 权限代理拒绝：错误码透传成 PERMISSION_DENIED，不伪装成普通源故障', async () => {
  const denied = Object.assign(new Error('域名未授权'), { code: ERROR_CODES.PERMISSION_DENIED })
  const http = fakeHttpService([{ match: /.*/, reject: denied }])
  const notifications = fakeNotifications()
  const harness = activateHarness({ services: fixtureServices({ http, notifications }) })
  await flush()
  const result = await harness.invoke('run')
  assert.equal(result.ok, false)
  assert.equal(result.error.code, ERROR_CODES.PERMISSION_DENIED)
  assert.equal(notifications.shown.length, 0)
})

test('缺 openclaw：回落规则版清单并标 degraded，链接全部保留', async () => {
  const harness = activateHarness({ services: fixtureServices({ openclaw: null }) })
  await flush()
  const result = await harness.invoke('run')
  assert.equal(result.ok, true)
  assert.equal(result.source, 'rule')
  assert.equal(result.status, 'degraded')
  assert.ok(result.warnings.some((w) => w.includes('规则版')))
  assert.ok(result.markdown.includes('https://'))
  assert.ok(result.markdown.includes('## 值得一读'))
})

test('模型 chat 失败：保留链接回落规则版，warning 带 PLUGIN_TIMEOUT 且不抛错', async () => {
  const openclaw = fakeOpenclaw({ failChat: true })
  const harness = activateHarness({ services: fixtureServices({ openclaw }) })
  await flush()
  const result = await harness.invoke('run')
  assert.equal(result.ok, true)
  assert.equal(result.source, 'rule')
  assert.ok(result.warnings.some((w) => w.includes(ERROR_CODES.TIMEOUT)))
  assert.ok(result.markdown.includes('https://'))
})

test('通知失败：落库与返回不受影响，warning 可查', async () => {
  const db = fakeDbService()
  const notifications = fakeNotifications({ fail: true })
  const harness = activateHarness({ services: fixtureServices({ db, notifications }) })
  await flush()
  const result = await harness.invoke('run')
  assert.equal(result.ok, true)
  assert.ok(result.warnings.some((w) => w.includes('通知发送失败')))
  assert.ok(db.calls.some((c) => c.method === 'create'))
})

test('createHttpPort：宿主 fetch 入参/响应透传，8s 超时给 PLUGIN_TIMEOUT', async (t) => {
  const logger = fakeLogger()
  const okService = {
    calls: [],
    async fetch(input) {
      this.calls.push(input)
      return { status: 200, headers: {}, body: 'ok' }
    }
  }
  const okPort = umi.createHttpPort(okService, logger)
  const response = await okPort.fetchText('https://hn.algolia.com/api/v1/search')
  assert.equal(response.body, 'ok')
  assert.deepEqual(okService.calls[0], { url: 'https://hn.algolia.com/api/v1/search', method: 'GET' })

  // 永不 resolve 的宿主请求：用 mock 定时器推进到 8s，测试不真等
  // Node 24 的 mock.timers 不支持 clearTimeout；本用例请求永不 resolve，不会触发清理
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const hangingPort = umi.createHttpPort({ fetch: () => new Promise(() => {}) }, logger)
    const promise = hangingPort.fetchText('https://export.arxiv.org/api/query')
    t.mock.timers.tick(HTTP_TIMEOUT_MS + 1)
    await assert.rejects(promise, (error) => error.code === ERROR_CODES.TIMEOUT)
  } finally {
    t.mock.timers.reset()
  }
})

test('createDbBackend：get 判存在后走 create/update，list 带 id 倒序与 limit', async () => {
  const db = fakeDbService()
  const backend = umi.createDbBackend(db, fakeLogger())
  const record = {
    id: '2026-12-04',
    created_at: 1,
    trigger: 'cron',
    markdown: 'm',
    payload_json: '{}',
    item_count: 1,
    status: 'ok'
  }
  await backend.save(record)
  assert.ok(db.calls.some((c) => c.method === 'get'))
  assert.ok(db.calls.some((c) => c.method === 'create'))
  await backend.save({ ...record, markdown: 'm2' })
  assert.ok(db.calls.some((c) => c.method === 'update'))

  await backend.latest()
  const listCall = db.calls.find((c) => c.method === 'list')
  assert.deepEqual(listCall.query, { order: { column: 'id', direction: 'desc' }, limit: 1 })
  const fetched = await backend.getByDate('2026-12-04')
  assert.equal(fetched.markdown, 'm2')
})

test('createKvBackend：日期键 JSON + latest 指针，list 按日期倒序截断', async () => {
  const kv = fakeKvService()
  const backend = umi.createKvBackend(kv)
  await backend.save({ id: '2026-12-03', markdown: 'a', payload_json: '{}', item_count: 1, status: 'ok' })
  await backend.save({ id: '2026-12-04', markdown: 'b', payload_json: '{}', item_count: 1, status: 'ok' })
  assert.ok(kv.data.has('digest:2026-12-04'))
  const latest = await backend.latest()
  assert.equal(latest.markdown, 'b')
  const rows = await backend.list(1)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, '2026-12-04')
})

test('startScheduler：按上海时区重算 timeout，触发后重调度并取消旧定时器，dispose 清理', async () => {
  const logger = fakeLogger()
  const storage = createCompositeStorage(
    [umi.createDbBackend(fakeDbService(), logger), umi.createKvBackend(fakeKvService())],
    logger
  )
  await storage.init()
  const ports = {
    clock: fakeClock(FIXTURE_NOW),
    logger,
    config: undefined,
    http: umi.createHttpPort(fakeHttpService(), logger),
    model: umi.createModelPort(fakeOpenclaw()),
    storage,
    notify: umi.createNotifyPort(fakeNotifications())
  }
  const harness = fakeCtx()
  const stop = umi.startScheduler(harness.ctx, ports, logger)

  // 固定时钟上海 09:00：当天 08:30 已过，首次触发是次日 08:30（23.5 小时）
  assert.equal(harness.jobs[0].ms, 23.5 * 3600 * 1000)
  ports.clock.advance(harness.jobs[0].ms + 1000)
  await harness.fireJob(0)
  assert.equal(harness.jobs.length, 2)
  assert.equal(harness.jobs[0].cancelled, true, '重调度必须取消上一个 timeout')
  // 推进到次日 08:30:01 后，下一个时刻是再下一天 08:30，差 24h-1s
  assert.equal(harness.jobs[1].ms, 24 * 3600 * 1000 - 1000)

  stop()
  assert.equal(harness.jobs[1].cancelled, true)
})

test('startScheduler：多时刻取最近一个；非法 time 回落默认并告警，仍保证有调度', async () => {
  const logger = fakeLogger()
  const storage = createCompositeStorage([], logger)
  const basePorts = {
    clock: fakeClock(FIXTURE_NOW),
    logger,
    http: umi.createHttpPort(fakeHttpService(), logger),
    model: umi.createModelPort(fakeOpenclaw()),
    storage,
    notify: umi.createNotifyPort(fakeNotifications())
  }

  const multi = fakeCtx({ config: { time: '08:30,12:30' } })
  umi.startScheduler(multi.ctx, { ...basePorts, config: multi.ctx.config }, logger)
  // 09:00 的下一个时刻是当天 12:30（3.5 小时）
  assert.equal(multi.jobs[0].ms, 3.5 * 3600 * 1000)

  const invalid = fakeCtx({ config: { time: '99:99' } })
  umi.startScheduler(invalid.ctx, { ...basePorts, config: invalid.ctx.config, clock: fakeClock(FIXTURE_NOW) }, logger)
  assert.ok(logger.records.some((r) => r.message.includes('time 非法')))
  assert.equal(invalid.jobs[0].ms, 23.5 * 3600 * 1000)
})

test('onDispose 回调执行后调度被取消，宿主 LIFO 清理路径可跑通', async () => {
  const harness = activateHarness({ services: fixtureServices() })
  await flush()
  assert.equal(harness.jobs[0].cancelled, false)
  for (const dispose of harness.disposers) await dispose()
  assert.equal(harness.jobs[0].cancelled, true)
})
