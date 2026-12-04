// packages/ai-digest/core/rank.js —— 打分与候选截断（纯函数）
//
// 打分维度固定可解释：时效 24h 半衰期 + HN 热度（points/评论对数加权）
// + arXiv 新投稿加权。权重是常量不是配置项，避免用户可调参数膨胀。

'use strict'

const HOUR_MS = 3600000
const HALF_LIFE_HOURS = 24

const W_RECENCY = 40
const W_HN_POINTS = 12
const W_HN_COMMENTS = 2
const W_ARXIV_FRESH = 8
const W_ARXIV_OLD = 2
const ARXIV_FRESH_WINDOW = 72 * HOUR_MS

/**
 * @param {import('./types').DigestItem} item
 * @param {number} nowMs 注入时钟
 * @returns {number}
 */
function scoreItem(item, nowMs) {
  const ageHours = item.publishedAt > 0 ? Math.max(0, (nowMs - item.publishedAt) / HOUR_MS) : 24
  const recency = Math.pow(0.5, ageHours / HALF_LIFE_HOURS) * W_RECENCY

  let heat = 0
  if (item.source === 'hn') {
    heat = Math.log1p(item.points) * W_HN_POINTS + Math.log1p(item.comments) * W_HN_COMMENTS
  } else if (item.source === 'arxiv') {
    heat = item.publishedAt > 0 && nowMs - item.publishedAt <= ARXIV_FRESH_WINDOW ? W_ARXIV_FRESH : W_ARXIV_OLD
  }

  return Number((recency + heat).toFixed(4))
}

/**
 * 打分排序并取前 limit 条；同分时新内容优先，保证输出稳定可测。
 * @returns {Array<import('./types').DigestItem>}
 */
function rankItems(items, nowMs, limit) {
  return items
    .map((item) => ({ ...item, score: scoreItem(item, nowMs) }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      if (b.publishedAt !== a.publishedAt) return b.publishedAt - a.publishedAt
      return a.id.localeCompare(b.id)
    })
    .slice(0, limit)
}

/**
 * 模型候选取 maxItems*2（给模型留选择空间），最终落库/通知再截到 maxItems。
 * @param {Array<import('./types').DigestItem>} items
 */
function selectCandidates(items, nowMs, maxItems) {
  return rankItems(items, nowMs, Math.max(1, maxItems * 2))
}

module.exports = { scoreItem, rankItems, selectCandidates }
