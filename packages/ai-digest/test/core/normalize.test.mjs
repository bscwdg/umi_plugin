// packages/ai-digest/test/core/normalize.test.mjs —— 归一化、HTML 清洗与双键去重

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core } from '../../../../test/_lib.mjs'

const { stripHtml, normalizeUrl, normalizeTitle, toItem, dedupe, normalizeItems } = core('normalize.js')

test('stripHtml：去标签、实体反转义、空白折叠，不执行脚本', () => {
  assert.equal(stripHtml('<b>Hello</b> &amp; <i>world</i>'), 'Hello & world')
  assert.equal(stripHtml('<script>alert(1)</script>safe'), 'alert(1) safe')
  assert.equal(stripHtml('  a\n\n\t b  '), 'a b')
  assert.equal(stripHtml(null), '')
})

test('normalizeUrl：去 fragment/跟踪参数/默认端口，坏链回落原串', () => {
  assert.equal(
    normalizeUrl('https://Example.com:443/a?utm_source=x&id=1#frag'),
    'https://example.com/a?id=1'
  )
  assert.equal(normalizeUrl('not a url'), 'not a url')
  assert.equal(normalizeUrl('  '), '')
})

test('toItem：缺字段补零、标题截断，标题链接全缺丢弃', () => {
  const item = toItem({
    id: 7,
    source: 'hn',
    title: '  Title  ',
    url: 'https://example.com',
    publishedAt: 1000,
    points: 3,
    summary: '<p>hi</p>'
  })
  assert.equal(item.id, '7')
  assert.equal(item.title, 'Title')
  assert.equal(item.summary, 'hi')
  assert.equal(item.comments, 0)
  assert.equal(toItem({ id: 1, source: 'hn' }), null)
})

test('dedupe：规范化 URL 相同即去重，保留先出现的条目', () => {
  const items = normalizeItems([
    { id: 'a', source: 'hn', title: 'Same', url: 'https://x.com/p?utm_source=1' },
    { id: 'b', source: 'arxiv', title: 'Same (mirror)', url: 'https://x.com/p?utm_source=2' },
    { id: 'c', source: 'hn', title: 'Other', url: 'https://x.com/q' }
  ])
  assert.equal(items.length, 2)
  assert.equal(items[0].id, 'a')
})

test('dedupe：同标题不同链接也算重复（标题双键）', () => {
  const items = dedupe([
    { id: 'a', source: 'hn', title: 'Duplicate Title', url: 'https://a.example/1' },
    { id: 'b', source: 'arxiv', title: 'duplicate title', url: 'https://b.example/2' }
  ])
  assert.equal(items.length, 1)
  assert.equal(items[0].id, 'a')
})

test('normalizeTitle：小写化并截断到 160 字', () => {
  assert.equal(normalizeTitle('HELLO'), 'hello')
  assert.equal(normalizeTitle('x'.repeat(200)).length, 160)
})

test('normalizeItems：空输入与全空壳安全返回空数组', () => {
  assert.deepEqual(normalizeItems(), [])
  assert.deepEqual(normalizeItems([{ id: 1, source: 'hn' }]), [])
})
