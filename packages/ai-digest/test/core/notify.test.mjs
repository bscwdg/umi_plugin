// packages/ai-digest/test/core/notify.test.mjs —— 系统通知标题/正文裁剪

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core } from '../../../../test/_lib.mjs'

const { buildNotification, clampChars, TITLE_MAX, BODY_MAX } = core('notify.js')

function record(overrides = {}) {
  return {
    id: '2026-12-04',
    status: 'ok',
    markdown: '## 今日要点\n- 一条',
    ...overrides
  }
}

test('buildNotification：正常状态标题带日期，正文透传', () => {
  const note = buildNotification(record(), '12/04')
  assert.equal(note.title, 'AI 简报 12/04')
  assert.equal(note.body, '## 今日要点\n- 一条')
  assert.equal(note.silent, false)
})

test('buildNotification：降级与空数据状态在标题上显式标注', () => {
  assert.ok(buildNotification(record({ status: 'degraded' }), '12/04').title.includes('降级'))
  assert.ok(buildNotification(record({ status: 'empty' }), '12/04').title.includes('无数据'))
})

test('clampChars：超长按字符边界裁剪并补省略号，多字节不切坏', () => {
  assert.equal(clampChars('短', 40), '短')
  const longTitle = 'AI 简报 12/04 ' + '很'.repeat(60)
  const clipped = clampChars(longTitle, TITLE_MAX)
  assert.equal(clipped.length, TITLE_MAX)
  assert.ok(clipped.endsWith('…'))

  const longBody = '中'.repeat(BODY_MAX + 100)
  assert.equal(clampChars(longBody, BODY_MAX).length, BODY_MAX)
})
