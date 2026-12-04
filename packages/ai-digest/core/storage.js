// packages/ai-digest/core/storage.js —— 存储端口组合（db → kv → 内存，可恢复降级）
//
// 后端由适配层按宿主能力注入，core 不 import 任何宿主 API。
// 关键语义（2026-12-04 修复）：降级不能是单向的。
// - 未授权时 db/kv 会失败，插件先落内存；
// - 授权后（同一进程内）下一次调用要重新尝试初始化后端，成功后把故障期写进低优先级
//   后端的记录合并/回填到高优先级后端，避免 db 恢复后 kv 里的记录“消失”；
// - 读路径合并所有可用后端，写路径按优先级写一个成功后端，再由 reconcile 补齐。
// 内存后端永远可用，保证「写库失败仍然推送」的降级矩阵。
//
// 已知边界：reconcile 只处理最近 500 条（简报场景足够）；这是合并语义，不是事务。

'use strict'

const LATEST_KEY = 'latest'
const KEY_PREFIX = 'digest:'
const RECONCILE_LIMIT = 500
const INIT_RETRY_COOLDOWN_MS = 1000

/** 进程内内存后端：DSH v0.1 与所有宿主的最终兜底 */
function createMemoryStorage(logger) {
  const rows = new Map()
  return {
    mode: 'memory',
    async init() {},
    async save(record) {
      rows.set(record.id, record)
      return { mode: 'memory' }
    },
    async getByDate(date) {
      return rows.get(date) ?? null
    },
    async latest() {
      if (!rows.size) return null
      const dates = [...rows.keys()].sort()
      return rows.get(dates[dates.length - 1]) ?? null
    },
    async list(limit) {
      return [...rows.values()].sort((a, b) => b.id.localeCompare(a.id)).slice(0, limit)
    }
  }
}

/**
 * @param {Array<object>} backends 适配层注入的 db/kv 候选（按优先级）
 * @param {{ warn:(msg:string)=>void }} logger
 */
function createCompositeStorage(backends, logger) {
  const memory = createMemoryStorage(logger)
  const chain = [...backends.filter(Boolean), memory]
  /** 后端当前是否可用；内存恒可用 */
  const ready = chain.map((backend) => backend.mode === 'memory')
  /** 后端下次允许重试 init 的时间（避免权限一直缺失时刷屏） */
  const retryAfter = chain.map(() => 0)
  /** 该后端是否曾经失败过；只有“失败后恢复”才需要回填，首次 init 不触发多余读写 */
  const failedOnce = chain.map(() => false)
  let activeIndex = chain.length - 1
  let needsReconcile = false

  const warn = (message, error) => {
    logger.warn(`${message}：${error?.message ?? error}`)
  }

  /**
   * 每次调用前重新尝试不可用后端：ai-digest 的真实路径就是「先安装启动、用户后授权」，
   * 只在 activate 初始化一次会让授权后的进程永远停在内存档。
   */
  async function ensureBackends() {
    for (let index = 0; index < chain.length; index += 1) {
      if (ready[index]) continue
      const now = Date.now()
      if (now < retryAfter[index]) continue
      try {
        await chain[index].init?.()
        ready[index] = true
        if (failedOnce[index]) {
          needsReconcile = true
          failedOnce[index] = false
        }
      } catch (error) {
        failedOnce[index] = true
        retryAfter[index] = now + INIT_RETRY_COOLDOWN_MS
        warn(`存储 ${chain[index].mode}.init 失败，保持降级`, error)
      }
    }
    const firstReady = ready.findIndex((value, index) => value && index < chain.length - 1)
    activeIndex = firstReady >= 0 ? firstReady : chain.length - 1
  }

  async function listFrom(index, limit) {
    const backend = chain[index]
    if (typeof backend.list !== 'function') return []
    return (await backend.list(limit)) ?? []
  }

  /**
   * 把可用后端里出现过、但某个后端没有的记录补写过去。
   * 这样「db 故障期写进 kv」的记录在 db 恢复后不会从读路径消失。
   */
  async function reconcile() {
    if (!needsReconcile) return
    needsReconcile = false
    const union = new Map()
    for (let index = 0; index < chain.length - 1; index += 1) {
      if (!ready[index]) continue
      try {
        for (const row of await listFrom(index, RECONCILE_LIMIT)) {
          if (row && row.id && !union.has(row.id)) union.set(row.id, row)
        }
      } catch (error) {
        ready[index] = false
        retryAfter[index] = Date.now() + INIT_RETRY_COOLDOWN_MS
        warn(`存储 ${chain[index].mode}.list 读取失败`, error)
      }
    }
    if (!union.size) return
    for (let index = 0; index < chain.length - 1; index += 1) {
      if (!ready[index]) continue
      let existing
      try {
        existing = new Set((await listFrom(index, RECONCILE_LIMIT)).map((row) => row && row.id).filter(Boolean))
      } catch (error) {
        ready[index] = false
        retryAfter[index] = Date.now() + INIT_RETRY_COOLDOWN_MS
        warn(`存储 ${chain[index].mode}.list 读取失败`, error)
        continue
      }
      for (const row of union.values()) {
        if (existing.has(row.id)) continue
        try {
          await chain[index].save(row)
        } catch (error) {
          ready[index] = false
          failedOnce[index] = true
          retryAfter[index] = Date.now() + INIT_RETRY_COOLDOWN_MS
          warn(`存储 ${chain[index].mode}.save 回填失败`, error)
          break
        }
      }
    }
  }

  async function readRows(limit) {
    await ensureBackends()
    await reconcile()
    const rows = new Map()
    for (let index = 0; index < chain.length; index += 1) {
      if (index < chain.length - 1 && !ready[index]) continue
      try {
        for (const row of await listFrom(index, limit)) {
          if (row && row.id && !rows.has(row.id)) rows.set(row.id, row)
        }
      } catch (error) {
        if (index < chain.length - 1) {
          ready[index] = false
          failedOnce[index] = true
          retryAfter[index] = Date.now() + INIT_RETRY_COOLDOWN_MS
        }
        warn(`存储 ${chain[index].mode}.list 失败`, error)
      }
    }
    return [...rows.values()].sort((a, b) => b.id.localeCompare(a.id)).slice(0, limit)
  }

  async function save(record) {
    await ensureBackends()
    await reconcile()
    for (let index = 0; index < chain.length; index += 1) {
      if (index < chain.length - 1 && !ready[index]) continue
      try {
        const value = await chain[index].save(record)
        ready[index] = true
        activeIndex = index
        return { value, mode: chain[index].mode }
      } catch (error) {
        if (index < chain.length - 1) {
          ready[index] = false
          failedOnce[index] = true
          retryAfter[index] = Date.now() + INIT_RETRY_COOLDOWN_MS
          // 下一次调用重新 init 后需要把其它后端的记录补回来
          needsReconcile = true
        }
        warn(`存储 ${chain[index].mode}.save 失败，降级`, error)
      }
    }
    return { value: null, mode: 'memory' }
  }

  async function getByDate(date) {
    await ensureBackends()
    await reconcile()
    for (let index = 0; index < chain.length; index += 1) {
      if (index < chain.length - 1 && !ready[index]) continue
      try {
        const value = await chain[index].getByDate(date)
        if (value) {
          ready[index] = true
          activeIndex = index
          return value
        }
      } catch (error) {
        if (index < chain.length - 1) {
          ready[index] = false
          failedOnce[index] = true
          retryAfter[index] = Date.now() + INIT_RETRY_COOLDOWN_MS
        }
        warn(`存储 ${chain[index].mode}.getByDate 失败`, error)
      }
    }
    return null
  }

  return {
    async init() {
      await ensureBackends()
      await reconcile()
      return { mode: chain[activeIndex].mode }
    },
    save,
    getByDate,
    async latest() {
      const rows = await readRows(1)
      return rows[0] ?? null
    },
    list: readRows,
    get mode() {
      return chain[activeIndex].mode
    }
  }
}

module.exports = { KEY_PREFIX, LATEST_KEY, createMemoryStorage, createCompositeStorage }
