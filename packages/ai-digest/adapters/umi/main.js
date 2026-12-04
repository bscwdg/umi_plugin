// packages/ai-digest/adapters/umi/main.js —— Umi Claw 适配壳：ctx 能力 -> HostPorts
//
// 运行期布局（dist/umi）：main.js 与 core/ 同级，所以这里 require('./core/*')；
// 宿主契约以 claw-desktop 583d91b4 源码为准，第三方只拿公开 ctx 面。
// 已知宿主差异：该版本第三方 ctx.config 被 services 门控可能为 undefined，
// core/config.js 会回落 manifest 默认值，本壳不假设快照一定存在。

'use strict'

const { runDigest, recordToData } = require('./core/digest')
const { normalizeConfig } = require('./core/config')
const { nextRunMs } = require('./core/time')
const { createCompositeStorage } = require('./core/storage')
const { ERROR_CODES, HTTP_TIMEOUT_MS, TRIGGER } = require('./core/types')

const TABLE = 'ai_digest'
const KV_DATE_PREFIX = 'digest:'
const KV_LATEST_KEY = 'latest'

function createClock() {
  return {
    now: () => Date.now(),
    // 定时器只允许出现在适配层（AGENTS §2.2）；core 的退避 sleep 由这里兑现
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  }
}

/**
 * http 端口：宿主代理自带 15s 超时与域名白名单，这里再压到任务要求的 8s，
 * 超时错误带 PLUGIN_TIMEOUT，交给 core 的一次重试逻辑。
 */
function createHttpPort(service, logger) {
  if (!service || typeof service.fetch !== 'function') return undefined
  return {
    fetchText(url) {
      return new Promise((resolve, reject) => {
        let settled = false
        const timer = setTimeout(() => {
          if (settled) return
          settled = true
          reject(Object.assign(new Error(`请求超时（${HTTP_TIMEOUT_MS}ms）`), { code: ERROR_CODES.TIMEOUT }))
        }, HTTP_TIMEOUT_MS)
        service
          .fetch({ url, method: 'GET' })
          .then((response) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolve(response)
          })
          .catch((error) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            logger.warn(`http.fetch 失败：${error?.code ?? ''} ${error?.message ?? error}`)
            reject(error)
          })
      })
    }
  }
}

/** 模型端口：openclaw 缺失或未就绪时 core 自动回落规则版，不抛错 */
function createModelPort(service) {
  if (!service || typeof service.chat !== 'function') return undefined
  return {
    async available() {
      try {
        const status = await service.status()
        return status?.ready === true
      } catch {
        return false
      }
    },
    async chat(messages) {
      // 不传 conversationKey：宿主强制合成 conv:plugin:<id>:default，避免越权会话键
      return service.chat({ messages })
    }
  }
}

function createNotifyPort(service) {
  if (!service || typeof service.show !== 'function') return undefined
  return {
    show: (notification) => service.show(notification)
  }
}

/** db 后端：迁移由宿主执行并校验白名单，写操作用 get 判存在后 create/update */
function createDbBackend(service, logger) {
  if (!service || typeof service.migrate !== 'function') return null
  return {
    mode: 'db',
    async init() {
      await service.migrate()
    },
    async save(record) {
      const existing = await service.get(TABLE, record.id)
      if (existing) await service.update(TABLE, record.id, record)
      else await service.create(TABLE, record)
      return { mode: 'db' }
    },
    async getByDate(date) {
      return service.get(TABLE, date)
    },
    async latest() {
      const rows = await service.list(TABLE, { order: { column: 'id', direction: 'desc' }, limit: 1 })
      return rows[0] ?? null
    },
    async list(limit) {
      return service.list(TABLE, { order: { column: 'id', direction: 'desc' }, limit })
    }
  }
}

/** kv 后端：记录 JSON 化存日期键，另存 latest 指针；宿主自动加插件命名空间 */
function createKvBackend(service) {
  if (!service || typeof service.set !== 'function') return null
  const dateKey = (date) => `${KV_DATE_PREFIX}${date}`
  return {
    mode: 'kv',
    async init() {},
    async save(record) {
      await service.set(dateKey(record.id), JSON.stringify(record))
      await service.set(KV_LATEST_KEY, record.id)
      return { mode: 'kv' }
    },
    async getByDate(date) {
      const raw = await service.get(dateKey(date))
      return raw ? JSON.parse(raw) : null
    },
    async latest() {
      const id = await service.get(KV_LATEST_KEY)
      if (!id) return null
      return this.getByDate(id)
    },
    async list(limit) {
      const keys = (await service.keys())
        .filter((key) => key.startsWith(KV_DATE_PREFIX))
        .sort()
        .reverse()
        .slice(0, limit)
      const rows = []
      for (const key of keys) {
        const raw = await service.get(key)
        if (raw) rows.push(JSON.parse(raw))
      }
      return rows
    }
  }
}

/** 调度器：每次触发后按「下一个时刻」重算 timeout，不用固定 86400000 轮询 */
function startScheduler(ctx, ports, logger) {
  let cancel = null
  const reschedule = () => {
    if (typeof cancel === 'function') {
      cancel()
      cancel = null
    }
    const { config, warnings } = normalizeConfig(ctx.config)
    // 配置问题在调度注册期就暴露，不能等到首次简报执行才让用户发现
    for (const warning of warnings) logger.warn(warning)
    const next = nextRunMs(ports.clock.now(), config.time)
    if (!next) {
      logger.warn('time 配置非法，本轮不调度（修复配置并重启插件后恢复）')
      return
    }
    cancel = ctx.jobs.timeout(
      next.delayMs,
      async () => {
        try {
          await runDigest(ports, { trigger: TRIGGER.CRON })
        } catch (error) {
          // runDigest 理论上已收口所有异常，这里再兜一层保证宿主进程不受影响
          logger.error(`定时简报未预期失败：${error?.message ?? error}`)
        } finally {
          reschedule()
        }
      },
      { name: 'ai-digest-cron' }
    )
  }
  reschedule()
  return () => {
    if (typeof cancel === 'function') cancel()
  }
}

function activate(ctx) {
  const logger = ctx.logger
  const services = ctx.services ?? {}
  const clock = createClock()

  const storage = createCompositeStorage(
    [createDbBackend(services.db, logger), createKvBackend(services.kv)].filter(Boolean),
    logger
  )

  const ports = {
    clock,
    logger,
    // 宿主该版本可能不下发 config，显式透传 undefined，交给 core 兜底
    config: ctx.config,
    http: createHttpPort(services.http, logger),
    model: createModelPort(services.openclaw),
    storage,
    notify: createNotifyPort(services.notifications)
  }

  // 存储初始化失败不阻断插件：组合存储会逐级降级到内存
  Promise.resolve(storage.init()).catch((error) => {
    logger.warn(`存储初始化失败，依赖运行期降级：${error?.message ?? error}`)
  })

  // 管理页「运行一次」入口；force 由 payload 显式携带，忽略其它字段
  ctx.registerIpc('run', async (payload) => {
    const force = Boolean(payload && payload.force === true)
    return runDigest(ports, { trigger: TRIGGER.MANUAL, force })
  })
  ctx.registerIpc('latest', async () => {
    const record = await ports.storage.latest()
    if (!record) {
      return { ok: false, error: { code: ERROR_CODES.NOT_FOUND, message: '还没有生成过简报' } }
    }
    return recordToData(record)
  })

  const stopScheduler = startScheduler(ctx, ports, logger)
  ctx.onDispose(() => {
    stopScheduler()
  })

  logger.info('ai-digest 已激活')
}

module.exports = {
  activate,
  createClock,
  createHttpPort,
  createModelPort,
  createNotifyPort,
  createDbBackend,
  createKvBackend,
  startScheduler
}
