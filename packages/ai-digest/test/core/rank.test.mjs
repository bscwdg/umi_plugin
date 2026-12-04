// packages/ai-digest/test/core/rank.test.mjs —— 打分、半衰期与候选截断

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core, FIXTURE_NOW } from '../../../../test/_lib.mjs'

const { scoreItem, rankItems, selectCandidates } = core('rank.js')

const HOUR = 3600000

function hnItem(overrides = {}) {
  return {
    id: overrides.id ?? 'hn-1',
    source: 'hn',
    title: 'HN item',
    url: 'https://example.com/1',
    publishedAt: FIXTURE_NOW - HOUR,
    points: 100,
    comments: 20,
    summary: ''
  }
}

test('scoreItem：24h 半衰期让旧内容时效分减半', () => {
  const fresh = scoreItem({ ...hnItem(), publishedAt: FIXTURE_NOW }, FIXTURE_NOW)
  const dayOld = scoreItem({ ...hnItem(), publishedAt: FIXTURE_NOW - 24 * HOUR }, FIXTURE_NOW)
  const heat = Math.log1p(100) * 12 + Math.log1p(20) * 2
  assert.ok(Math.abs(fresh - (40 + heat)) < 0.01)
  assert.ok(Math.abs(dayOld - (20 + heat)) < 0.01)
  assert.ok(fresh > dayOld)
})

test('scoreItem：arXiv 72h 内新投稿加权高于旧稿', () => {
  const freshArxiv = scoreItem(
    { id: 'a1', source: 'arxiv', title: 'a', url: 'https://arxiv.org/a', publishedAt: FIXTURE_NOW - 2 * HOUR, points: 0, comments: 0, summary: '' },
    FIXTURE_NOW
  )
  const oldArxiv = scoreItem(
    { id: 'a2', source: 'arxiv', title: 'b', url: 'https://arxiv.org/b', publishedAt: FIXTURE_NOW - 100 * HOUR, points: 0, comments: 0, summary: '' },
    FIXTURE_NOW
  )
  assert.ok(freshArxiv > oldArxiv + 5)
})

test('rankItems：按分数降序，同分新内容优先，输出稳定', () => {
  const items = [
    { ...hnItem({ id: 'low' }), points: 1, comments: 0, publishedAt: FIXTURE_NOW - 48 * HOUR },
    { ...hnItem({ id: 'hot' }), points: 400, comments: 200, publishedAt: FIXTURE_NOW - 10 * HOUR },
    { ...hnItem({ id: 'mid' }), points: 50, comments: 10, publishedAt: FIXTURE_NOW - 5 * HOUR }
  ]
  const ranked = rankItems(items, FIXTURE_NOW, 10)
  assert.deepEqual(ranked.map((item) => item.id), ['hot', 'mid', 'low'])
  for (const item of ranked) assert.equal(typeof item.score, 'number')
})

test('rankItems：limit 截断', () => {
  const items = Array.from({ length: 6 }, (_, index) => ({
    ...hnItem({ id: `item-${index}` }),
    points: index * 10,
    publishedAt: FIXTURE_NOW - index * HOUR
  }))
  assert.equal(rankItems(items, FIXTURE_NOW, 3).length, 3)
})

test('selectCandidates：候选取 maxItems 的两倍', () => {
  const items = Array.from({ length: 20 }, (_, index) => ({
    ...hnItem({ id: `c-${index}` }),
    points: index,
    publishedAt: FIXTURE_NOW - index * HOUR
  }))
  assert.equal(selectCandidates(items, FIXTURE_NOW, 5).length, 10)
  assert.equal(selectCandidates(items, FIXTURE_NOW, 8).length, 16)
})
