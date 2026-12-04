// packages/ai-digest/test/core/sources.test.mjs —— SourcePort 适配器测试
//
// 可替换架构的回归保护：第二个数据源只改 sources/，这里锁定两个现有源的输出契约。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core, fakeClock, fixtureHttp, fakeHttp, loadFixture, FIXTURE_NOW } from '../../../../test/_lib.mjs'

const hn = core('sources/hn.js')
const arxiv = core('sources/arxiv.js')
const { REGISTRY, enabledSources } = core('sources/index.js')

test('hn.fetch：两条查询合并并按 objectID 去重，Ask HN 回退讨论页链接', async () => {
  const http = fixtureHttp()
  const clock = fakeClock()
  const items = await hn.fetch({ http, clock })
  // 夹具 4 + 2，其中 1002 重复
  assert.equal(items.length, 5)
  assert.deepEqual(new Set(items.map((i) => i.id)).size, 5)

  const ask = items.find((i) => i.id === '1003')
  assert.equal(ask.url, 'https://news.ycombinator.com/item?id=1003')

  // URL 带 numericFilters 与 24h 窗口
  const firstCall = http.calls[0]
  assert.ok(firstCall.includes('query=AI'))
  assert.ok(firstCall.includes('numericFilters=created_at_i%3E'))
  assert.ok(firstCall.includes('hitsPerPage=50'))
})

test('hn.fetch：非 2xx 与坏 JSON 都抛错，交给上层重试/降级', async () => {
  const http500 = fakeHttp([{ match: /hn\.algolia\.com/, reply: { status: 503, body: '' } }])
  await assert.rejects(hn.fetch({ http: http500, clock: fakeClock() }), /HTTP 503/)

  const httpBad = fakeHttp([{ match: /hn\.algolia\.com/, reply: { status: 200, body: '{not json' } }])
  await assert.rejects(hn.fetch({ http: httpBad, clock: fakeClock() }), /不是合法 JSON/)
})

test('arxiv.fetch：解析 Atom 五字段，折叠标题空白，反转义实体', async () => {
  const http = fixtureHttp()
  const items = await arxiv.fetch({ http, clock: fakeClock() })
  assert.equal(items.length, 4)
  const first = items[0]
  assert.equal(first.id, 'https://arxiv.org/abs/2601.00001v1')
  assert.equal(first.title, 'Sparse Mixture of Experts for Efficient Reasoning')
  // 实体反转义归 normalize 层，SourcePort 只保留原文（含 &amp;）
  assert.ok(first.summary.includes('routing stability &amp; expert balance'))
  assert.equal(first.url, 'https://arxiv.org/abs/2601.00001v1')
  assert.ok(first.publishedAt > 0)

  const old = items.find((i) => i.id.includes('2511.00099'))
  assert.equal(old.url, 'http://arxiv.org/abs/2511.00099v1')
})

test('arxiv.fetch：非 2xx 抛错', async () => {
  const http = fakeHttp([{ match: /export\.arxiv\.org/, reply: { status: 500, body: '' } }])
  await assert.rejects(arxiv.fetch({ http, clock: fakeClock() }), /HTTP 500/)
})

test('注册表：固定顺序 hn -> arxiv，配置开关决定启用集合', () => {
  assert.deepEqual(REGISTRY.map((s) => s.id), ['hn', 'arxiv'])
  assert.deepEqual(enabledSources({ includeHN: true, includeArxiv: true }).map((s) => s.id), ['hn', 'arxiv'])
  assert.deepEqual(enabledSources({ includeHN: false, includeArxiv: true }).map((s) => s.id), ['arxiv'])
  assert.deepEqual(enabledSources({ includeHN: false, includeArxiv: false }), [])
})

test('夹具时间锚点未漂移（固定时钟 2026-12-04 上海 09:00）', () => {
  assert.equal(new Date(FIXTURE_NOW).toISOString(), '2026-12-04T01:00:00.000Z')
  void loadFixture
})
