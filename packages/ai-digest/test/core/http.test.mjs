// packages/ai-digest/test/core/http.test.mjs —— 重试退避与并发池（无真实定时器）

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core, fakeClock } from '../../../../test/_lib.mjs'

const { fetchWithRetry, runPool } = core('http.js')

test('fetchWithRetry：首次失败重试一次后成功，退避走注入时钟', async () => {
  const clock = fakeClock()
  let attempts = 0
  const value = await fetchWithRetry(async () => {
    attempts += 1
    if (attempts === 1) throw Object.assign(new Error('临时失败'), { code: 'PLUGIN_TIMEOUT' })
    return 'ok'
  }, clock)
  assert.equal(value, 'ok')
  assert.equal(attempts, 2)
  assert.deepEqual(clock.sleeps, [400])
})

test('fetchWithRetry：两次都失败时抛最后一个错误，总共只试两次', async () => {
  const clock = fakeClock()
  let attempts = 0
  await assert.rejects(
    fetchWithRetry(async () => {
      attempts += 1
      throw new Error(`fail-${attempts}`)
    }, clock),
    /fail-2/
  )
  assert.equal(attempts, 2)
  assert.equal(clock.sleeps.length, 1)
})

test('fetchWithRetry：没有注入 sleep 也不会挂死', async () => {
  let attempts = 0
  await assert.rejects(
    fetchWithRetry(async () => {
      attempts += 1
      throw new Error('x')
    }, {}),
    /x/
  )
  assert.equal(attempts, 2)
})

test('runPool：结果按入参顺序返回，单任务失败不拖垮整体', async () => {
  const tasks = [
    async () => 'a',
    async () => {
      throw new Error('boom')
    },
    async () => 'c'
  ]
  const results = await runPool(tasks, 4)
  assert.equal(results.length, 3)
  assert.deepEqual(results[0], { ok: true, value: 'a' })
  assert.equal(results[1].ok, false)
  assert.equal(results[1].error.message, 'boom')
  assert.deepEqual(results[2], { ok: true, value: 'c' })
})

test('runPool：并发不超过 limit（同时在跑的任务数有上限）', async () => {
  let running = 0
  let maxRunning = 0
  const tasks = Array.from({ length: 8 }, () => async () => {
    running += 1
    maxRunning = Math.max(maxRunning, running)
    await Promise.resolve()
    running -= 1
    return 'done'
  })
  const results = await runPool(tasks, 3)
  assert.equal(maxRunning <= 3, true)
  assert.equal(results.every((r) => r.ok), true)
})
