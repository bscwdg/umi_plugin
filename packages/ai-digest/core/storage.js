// packages/ai-digest/core/storage.js —— 存储端口组合（db → kv → 内存，逐级降级）
//
// 后端由适配层按宿主能力注入，core 不 import 任何宿主 API。
// 任一后端写失败只告警不阻断推送，并自动落到下一级；内存后端永远可用，
// 保证「写库失败仍然推送」的降级矩阵。

'use strict'

const LATEST_KEY = 'latest'
const KEY_PREFIX = 'digest:'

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
  let activeIndex = 0

  async function withFallback(method, args) {
    for (let index = activeIndex; index < chain.length; index += 1) {
      try {
        const value = await chain[index][method](...args)
        activeIndex = index
        return { value, mode: chain[index].mode }
      } catch (error) {
        logger.warn(`存储 ${chain[index].mode}.${method} 失败，降级：${error?.message ?? error}`)
        activeIndex = Math.min(index + 1, chain.length - 1)
      }
    }
    return { value: null, mode: 'memory' }
  }

  return {
    async init() {
      for (let index = 0; index < chain.length; index += 1) {
        try {
          await chain[index].init?.()
          activeIndex = index
          return { mode: chain[index].mode }
        } catch (error) {
          logger.warn(`存储 ${chain[index].mode}.init 失败，降级：${error?.message ?? error}`)
        }
      }
      activeIndex = chain.length - 1
      return { mode: 'memory' }
    },
    save(record) {
      return withFallback('save', [record])
    },
    async getByDate(date) {
      const result = await withFallback('getByDate', [date])
      return result.value
    },
    async latest() {
      const result = await withFallback('latest', [])
      return result.value
    },
    async list(limit) {
      const result = await withFallback('list', [limit])
      return result.value ?? []
    },
    get mode() {
      return chain[activeIndex].mode
    }
  }
}

module.exports = { KEY_PREFIX, LATEST_KEY, createMemoryStorage, createCompositeStorage }
