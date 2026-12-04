// packages/ai-digest/core/http.js —— 重试/并发约束（fetch 与定时器都由端口注入）
//
// core 不直接碰网络也不碰定时器（AGENTS §2.2 硬规则）：8s 单请求超时由 http 端口
// 实现负责（Umi 宿主代理 / DSH、skill 的 AbortController），退避 sleep 由 clock
// 端口注入，测试可传假时钟即时跑完。这里只保留重试次数与并发池的纯编排逻辑。

'use strict'

const { HTTP_RETRY_BASE_MS, HTTP_MAX_CONCURRENCY } = require('./types')

/**
 * 失败重试 1 次，指数退避（400ms 基线）；第二次失败抛出最后一个错误。
 * @param {(attempt:number)=>Promise<any>} task
 * @param {{sleep:(ms:number)=>Promise<void>}} clock 退避时钟由端口注入，core 不碰 timer
 */
async function fetchWithRetry(task, clock, baseDelay = HTTP_RETRY_BASE_MS) {
  let lastError
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await task(attempt)
    } catch (error) {
      lastError = error
      if (attempt === 1) break
      if (clock && typeof clock.sleep === 'function') {
        await clock.sleep(baseDelay * 2 ** attempt)
      }
    }
  }
  throw lastError
}

/**
 * 固定并发上限的任务池；单任务失败不拖垮整体，结果按入参顺序返回。
 * @param {Array<()=>Promise<any>>} tasks
 * @param {number} [limit]
 * @returns {Promise<Array<{ok:true,value:any}|{ok:false,error:Error}>>}
 */
async function runPool(tasks, limit = HTTP_MAX_CONCURRENCY) {
  const results = new Array(tasks.length)
  let cursor = 0
  const workerCount = Math.max(1, Math.min(limit, tasks.length || 1))
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < tasks.length) {
      const index = cursor
      cursor += 1
      try {
        results[index] = { ok: true, value: await tasks[index]() }
      } catch (error) {
        results[index] = { ok: false, error }
      }
    }
  })
  await Promise.all(workers)
  return results
}

module.exports = { fetchWithRetry, runPool }
