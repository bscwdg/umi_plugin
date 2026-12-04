// packages/ai-digest/core/normalize.js —— 条目归一化与双键去重（纯函数）
//
// 数据源返回的形状各不相同，统一在这里收口：去 HTML、trim、长度截断、
// URL 规范化、按「规范化 URL + 标题」双键去重。打分在去重之后进行。

'use strict'

const TITLE_MAX = 160
const SUMMARY_MAX = 200

const ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' '
}

/** 去 HTML 标签 + 常见实体反转义 + 空白折叠；不执行任何脚本 */
function stripHtml(input) {
  if (input === null || input === undefined) return ''
  return String(input)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#\d+|[a-z]+);/gi, (entity) => ENTITIES[entity.toLowerCase()] ?? entity)
    .replace(/\s+/g, ' ')
    .trim()
}

function clampText(text, max) {
  const clean = stripHtml(text)
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

/**
 * 规范化 URL：小写 host、去 fragment 与跟踪参数、去默认端口。
 * 无法解析时返回原串 trimmed，保证调用方不会因为一条坏链接丢掉整条资讯。
 */
function normalizeUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return ''
  try {
    const url = new URL(raw.trim())
    url.hash = ''
    for (const key of [...url.searchParams.keys()]) {
      if (key.startsWith('utm_') || key === 'spm' || key === 'ref' || key === 'fbclid' || key === 'gclid') {
        url.searchParams.delete(key)
      }
    }
    if ((url.protocol === 'https:' && url.port === '443') || (url.protocol === 'http:' && url.port === '80')) {
      url.port = ''
    }
    return url.toString()
  } catch {
    return raw.trim()
  }
}

function normalizeTitle(title) {
  return clampText(title, TITLE_MAX).toLowerCase()
}

/**
 * 把源返回的原始字段收敛成 DigestItem。
 * @param {Object} raw 源适配器产出的半结构化对象
 * @returns {import('./types').DigestItem|null} 标题/链接全缺时丢弃
 */
function toItem(raw) {
  const title = clampText(raw.title, TITLE_MAX)
  const url = normalizeUrl(raw.url)
  if (!title && !url) return null
  const publishedAt = Number.isFinite(raw.publishedAt) ? raw.publishedAt : 0
  return {
    id: String(raw.id ?? `${raw.source}:${url || title}`),
    source: raw.source,
    title: title || url,
    url,
    publishedAt,
    points: Number.isFinite(raw.points) ? raw.points : 0,
    comments: Number.isFinite(raw.comments) ? raw.comments : 0,
    summary: clampText(raw.summary, SUMMARY_MAX)
  }
}

/**
 * 双键去重：规范化 URL 与规范化标题任意一个已见过即视为重复，保留先出现的条目。
 * 源适配器已按各自 id 去过一层，这里负责跨源/跨查询的最终去重。
 * @param {Array<import('./types').DigestItem>} items
 * @returns {Array<import('./types').DigestItem>}
 */
function dedupe(items) {
  const seenUrls = new Set()
  const seenTitles = new Set()
  const out = []
  for (const item of items) {
    const urlKey = item.url || `no-url:${item.id}`
    const titleKey = normalizeTitle(item.title)
    if (seenUrls.has(urlKey) || (titleKey && seenTitles.has(titleKey))) continue
    seenUrls.add(urlKey)
    if (titleKey) seenTitles.add(titleKey)
    out.push(item)
  }
  return out
}

/** 归一化入口：逐条收敛 → 过滤空壳 → 双键去重 */
function normalizeItems(rawItems) {
  const items = []
  for (const raw of rawItems ?? []) {
    const item = toItem(raw)
    if (item) items.push(item)
  }
  return dedupe(items)
}

module.exports = { stripHtml, clampText, normalizeUrl, normalizeTitle, toItem, dedupe, normalizeItems }
