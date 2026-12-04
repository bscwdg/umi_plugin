// packages/ai-digest/test/core/storage.test.mjs —— db -> kv -> 内存逐级降级

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core, fakeLogger } from '../../../../test/_lib.mjs'

const { createMemoryStorage, createCompositeStorage } = core('storage.js')

function record(id) {
  return {
    id,
    created_at: 1,
    trigger: 'manual',
    markdown: `md-${id}`,
    payload_json: '{}',
    item_count: 1,
    status: 'ok'
  }
}

function failingBackend(mode, methods = []) {
  return {
    mode,
    async init() {},
    async save() {
      if (methods.includes('save')) throw new Error(`${mode} save down`)
    },
    async getByDate() {
      if (methods.includes('get')) throw new Error(`${mode} get down`)
      return null
    },
    async latest() {
      if (methods.includes('latest')) throw new Error(`${mode} latest down`)
      return null
    },
    async list() {
      if (methods.includes('list')) throw new Error(`${mode} list down`)
      return []
    }
  }
}

test('内存后端：save/getByDate/latest/list 闭环且按日期排序', async () => {
  const storage = createMemoryStorage(fakeLogger())
  await storage.save(record('2026-12-04'))
  await storage.save(record('2026-12-02'))
  await storage.save(record('2026-12-03'))
  assert.equal((await storage.getByDate('2026-12-03')).markdown, 'md-2026-12-03')
  assert.equal((await storage.latest()).id, '2026-12-04')
  assert.deepEqual((await storage.list(10)).map((r) => r.id), ['2026-12-04', '2026-12-03', '2026-12-02'])
})

test('组合存储：db 写入失败自动降级到 kv，下一次调用会重试 db', async () => {
  const logger = fakeLogger()
  const kv = createMemoryStorage(logger)
  kv.mode = 'kv'
  const composite = createCompositeStorage([failingBackend('db', ['save']), kv], logger)
  await composite.init()
  const result = await composite.save(record('2026-12-04'))
  assert.equal(result.mode, 'kv')
  assert.equal(composite.mode, 'kv')
  assert.equal((await kv.getByDate('2026-12-04')).id, '2026-12-04')
  assert.ok(logger.records.some((r) => r.message.includes('db.save 失败')))
})

test('组合存储：db 故障期写 kv，db 恢复后 latest/history 仍可见并回填 db', async () => {
  const logger = fakeLogger()
  let dbDown = true
  const dbRows = new Map()
  const db = {
    mode: 'db',
    async init() {},
    async save(row) {
      if (dbDown) throw new Error('db save down')
      dbRows.set(row.id, row)
    },
    async getByDate(id) {
      if (dbDown) throw new Error('db get down')
      return dbRows.get(id) ?? null
    },
    async latest() {
      if (dbDown) throw new Error('db latest down')
      return [...dbRows.values()].sort((a, b) => b.id.localeCompare(a.id))[0] ?? null
    },
    async list(limit) {
      if (dbDown) throw new Error('db list down')
      return [...dbRows.values()].sort((a, b) => b.id.localeCompare(a.id)).slice(0, limit)
    }
  }
  const kv = createMemoryStorage(logger)
  kv.mode = 'kv'
  const composite = createCompositeStorage([db, kv], logger)
  await composite.init()

  const saved = await composite.save(record('2026-12-04'))
  assert.equal(saved.mode, 'kv', 'db 故障时写 kv')

  dbDown = false
  // 操作失败后有 1s 冷却，等一次再验证恢复；真实授权场景也远大于这个窗口。
  await new Promise((resolve) => setTimeout(resolve, 1100))
  const latest = await composite.latest()
  assert.equal(latest.id, '2026-12-04', 'db 恢复后 kv 故障期记录仍可见')
  assert.deepEqual((await composite.list(10)).map((r) => r.id), ['2026-12-04'])
  assert.equal(dbRows.get('2026-12-04')?.id, '2026-12-04', 'kv 记录回填到 db')
})

test('组合存储：全部后端不可用时内存兜底，latest 仍可返回', async () => {
  const logger = fakeLogger()
  const composite = createCompositeStorage(
    [failingBackend('db', ['save', 'get', 'latest']), failingBackend('kv', ['save', 'get', 'latest'])],
    logger
  )
  await composite.init()
  const result = await composite.save(record('2026-12-04'))
  assert.equal(result.mode, 'memory')
  assert.equal((await composite.latest()).id, '2026-12-04')
  assert.equal(composite.mode, 'memory')
})

test('组合存储：init 失败逐级尝试，最终落内存不抛错', async () => {
  const logger = fakeLogger()
  const brokenInit = {
    mode: 'db',
    async init() {
      throw new Error('migrate denied')
    },
    async save() {},
    async getByDate() {
      return null
    },
    async latest() {
      return null
    },
    async list() {
      return []
    }
  }
  const composite = createCompositeStorage([brokenInit], logger)
  const result = await composite.init()
  assert.equal(result.mode, 'memory')
  assert.ok(logger.records.some((r) => r.message.includes('db.init 失败')))
})
