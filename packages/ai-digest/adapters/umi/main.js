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
const RUN_TABLE = 'ai_digest_runs'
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

/**
 * 运行历史：主表 ai_digest 仍按日期幂等（每天一行），这里每次运行追加一行，
 * 让“查看页面”能显示时间线，而不是永远只有今天。
 */
function createRunStore(service, logger) {
  if (!service || typeof service.create !== 'function' || typeof service.list !== 'function') return null
  return {
    async save(record) {
      const runId = `${record.id}-${record.created_at}-${Math.random().toString(36).slice(2, 6)}`
      await service.create(RUN_TABLE, {
        id: runId,
        date: record.id,
        created_at: record.created_at,
        trigger: record.trigger,
        markdown: record.markdown,
        payload_json: record.payload_json,
        item_count: record.item_count,
        status: record.status
      })
      logger.info(`运行历史已写入：${runId}`)
    },
    async list(limit) {
      return service.list(RUN_TABLE, { order: { column: 'created_at', direction: 'desc' }, limit })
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

  const runStore = createRunStore(services.db, logger)
  const ports = {
    clock,
    logger,
    // 宿主该版本可能不下发 config，显式透传 undefined，交给 core 兜底
    config: ctx.config,
    http: createHttpPort(services.http, logger),
    model: createModelPort(services.openclaw),
    storage,
    notify: createNotifyPort(services.notifications),
    onDigest: async (record) => {
      if (runStore) await runStore.save(record)
    }
  }

  // 初始化失败不阻断插件：组合存储会逐级降级到内存，并在授权恢复后自愈。
  // 但仍要保留 promise：latest/history/run 都必须等这次初始化落定，否则刚重启就
  // 打开详情页会读到空的 DB（activate 不再 fire-and-forget）。
  const storageReady = Promise.resolve(storage.init()).catch((error) => {
    logger.warn(`存储初始化失败，依赖运行期降级：${error?.message ?? error}`)
  })

  // 管理页「运行一次」入口；force 由 payload 显式携带，忽略其它字段
  ctx.registerIpc('run', async (payload) => {
    await storageReady
    const force = Boolean(payload && payload.force === true)
    return runDigest(ports, { trigger: TRIGGER.MANUAL, force })
  })
  ctx.registerIpc('latest', async () => {
    await storageReady
    const record = await ports.storage.latest()
    if (!record) {
      return { ok: false, error: { code: ERROR_CODES.NOT_FOUND, message: '还没有生成过简报' } }
    }
    return recordToData(record)
  })
  // 历史列表：仅暴露只读归一化结果，不把 db 的原始行/内部字段交给宿主。
  // 宿主「查看」弹窗的“数据”页签据此展示；limit 由宿主传，夹在 1..30。
  ctx.registerIpc('history', async (payload) => {
    await storageReady
    const rawLimit = payload && typeof payload.limit === 'number' ? payload.limit : 10
    const limit = Math.max(1, Math.min(30, Math.floor(rawLimit) || 10))
    // 优先运行历史（每次一行，带时间）；表还没迁移/迁移失败时回退每日主表。
    if (runStore) {
      try {
        const runs = await runStore.list(limit)
        if (runs.length) {
          // 0.2.2 之前的记录只在每日主表；运行历史表上线后不能把旧日期“吃掉”。
          // 合并两边，按日期去重（同一天有 run 时以 run 为准），再按时间倒序。
          const runDates = new Set(runs.map((row) => String(row.date ?? row.id).slice(0, 10)))
          const daily = await ports.storage.list(limit)
          const legacy = daily
            .filter((row) => !runDates.has(String(row.id)))
            .map((row) => recordToData(row))
          const merged = [...runs.map((row) => recordToData(row)), ...legacy].sort(
            (a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0)
          )
          return { ok: true, items: merged.slice(0, limit), mode: 'db-runs' }
        }
      } catch (error) {
        logger.warn(`读取运行历史失败，回退每日主表：${error?.message ?? error}`)
      }
    }
    const rows = await ports.storage.list(limit)
    return { ok: true, items: rows.map((row) => recordToData(row)), mode: ports.storage.mode }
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
