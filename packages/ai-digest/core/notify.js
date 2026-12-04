// packages/ai-digest/core/notify.js —— 系统通知内容裁剪（纯函数）
//
// 宿主通知只接受标题+正文且有展示上限：title <= 40 字、body <= 500 字。
// 裁剪按字符边界做，避免截断多字节字符。

'use strict'

const TITLE_MAX = 40
const BODY_MAX = 500

function clampChars(text, max) {
  const value = String(text ?? '')
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

/**
 * @param {import('./types').DigestRecord} record
 * @param {string} dateLabel MM-DD
 */
function buildNotification(record, dateLabel) {
  const tag = record.status === 'degraded' ? '（降级）' : record.status === 'empty' ? '（无数据）' : ''
  const title = clampChars(`AI 简报 ${dateLabel}${tag}`, TITLE_MAX)
  const body = clampChars(record.markdown, BODY_MAX)
  return { title, body, silent: false }
}

module.exports = { TITLE_MAX, BODY_MAX, clampChars, buildNotification }
