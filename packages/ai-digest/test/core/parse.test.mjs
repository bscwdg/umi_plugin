// packages/ai-digest/test/core/parse.test.mjs —— 模型 Markdown 校验与规则版兜底

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core, loadFixture } from '../../../../test/_lib.mjs'

const { parseModelMarkdown, resolveMarkdown, buildRuleMarkdown } = core('parse.js')

const items = [
  { id: '1', source: 'hn', title: 'HN 标题', url: 'https://a.example/1', points: 10, comments: 2, summary: '摘要' },
  { id: '2', source: 'arxiv', title: 'arXiv 标题', url: 'https://arxiv.org/2', points: 0, comments: 0, summary: '论文摘要' }
]
const config = { maxItems: 5, style: 'brief' }

test('parseModelMarkdown：夹具中的合规模型输出通过并提取链接', () => {
  const parsed = parseModelMarkdown(loadFixture('model.md'), 5)
  assert.ok(parsed)
  assert.equal(parsed.links.length, 3)
  assert.ok(parsed.markdown.startsWith('## 今日要点'))
})

test('parseModelMarkdown：结构违规一律返回 null，不做半解析', () => {
  const valid = `## 今日要点
- a

## 值得一读
1. [t](https://a.example/x) — 点评（HN）`
  assert.ok(parseModelMarkdown(valid, 5))

  assert.equal(parseModelMarkdown(null, 5), null)
  assert.equal(parseModelMarkdown('```\n## 今日要点\n```', 5), null)
  assert.equal(parseModelMarkdown('## 今日要点\n### 子标题\n## 值得一读\n1. [t](https://a)', 5), null)
  assert.equal(parseModelMarkdown('## 别的标题\n## 值得一读\n1. [t](https://a)', 5), null)
  assert.equal(parseModelMarkdown('只有一个二级标题\n## 今日要点', 5), null)
})

test('parseModelMarkdown：链接条目超过 maxItems 返回 null', () => {
  const lines = ['## 今日要点', '- x', '', '## 值得一读']
  for (let i = 0; i < 6; i += 1) lines.push(`${i + 1}. [t${i}](https://a.example/${i}) — 点评（HN）`)
  assert.equal(parseModelMarkdown(lines.join('\n'), 5), null)
})

test('parseModelMarkdown：值得一读没有 Markdown 链接行返回 null', () => {
  const broken = `## 今日要点
- a

## 值得一读
1. 纯文本没有链接`
  assert.equal(parseModelMarkdown(broken, 5), null)
})

test('resolveMarkdown：模型不可用（空串）回落规则版并给原因', () => {
  const resolved = resolveMarkdown('', items, config)
  assert.equal(resolved.source, 'rule')
  assert.ok(resolved.reason.includes('模型不可用'))
  assert.ok(resolved.markdown.includes('## 今日要点'))
  assert.ok(resolved.markdown.includes('https://a.example/1'))
})

test('resolveMarkdown：模型乱输出时回落，合规时原样采用', () => {
  const fallback = resolveMarkdown('随便说点什么，没有约定结构', items, config)
  assert.equal(fallback.source, 'rule')
  assert.ok(fallback.reason.includes('不符合约定形状'))

  const model = resolveMarkdown(loadFixture('model.md'), items, config)
  assert.equal(model.source, 'model')
})

test('buildRuleMarkdown：空条目给出明确空态，notes 引用追加', () => {
  const empty = buildRuleMarkdown([], config, ['今天没有抓到符合条件的 AI 资讯。'])
  assert.ok(empty.includes('今天没有抓到'))
  assert.ok(empty.includes('暂无可用条目'))

  const full = buildRuleMarkdown(items, { ...config, style: 'detailed' })
  assert.ok(full.includes('[HN 标题](https://a.example/1)'))
  assert.ok(full.includes('（HN）'))
  assert.ok(full.includes('10 分 / 2 评'))
})
