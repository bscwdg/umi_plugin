// packages/ai-digest/core/types.js —— 跨宿主共享的类型词表与常量
//
// 为什么集中在这里：两个适配壳与 core 都靠同一套状态码/状态字符串分支，
// 散在各文件里迟早漂移；这里只放纯常量与 JSDoc，零宿主依赖、零运行时依赖。

'use strict'

/** 简报数据状态机：ok 正常 / degraded 降级但可用 / empty 无源数据 */
exports.STATUS = Object.freeze({
  OK: 'ok',
  DEGRADED: 'degraded',
  EMPTY: 'empty'
})

/** 触发来源：cron 定时 / manual 管理页运行一次 / tool DSH 工具 */
exports.TRIGGER = Object.freeze({
  CRON: 'cron',
  MANUAL: 'manual',
  TOOL: 'tool'
})

/**
 * 稳定错误码：与 Umi Claw 宿主错误码同形（PLUGIN_*），DSH 侧复用同一串信封。
 * 适配层只允许按 code 分支，禁止 message.includes()。
 */
exports.ERROR_CODES = Object.freeze({
  PERMISSION_DENIED: 'PLUGIN_PERMISSION_DENIED',
  TIMEOUT: 'PLUGIN_TIMEOUT',
  OPERATION_FAILED: 'PLUGIN_OPERATION_FAILED',
  NOT_FOUND: 'PLUGIN_NOT_FOUND',
  SOURCES_UNAVAILABLE: 'AI_DIGEST_SOURCES_UNAVAILABLE'
})

exports.HTTP_TIMEOUT_MS = 8000
exports.HTTP_RETRY_BASE_MS = 400
exports.HTTP_MAX_CONCURRENCY = 4

/**
 * @typedef {Object} DigestItem 归一化后的资讯条目
 * @property {string} id 源内稳定 id（HN objectID / arXiv entry id 兜底）
 * @property {'hn'|'arxiv'} source 数据源
 * @property {string} title 去 HTML 后的标题
 * @property {string} url 原文链接（只渲染成 Markdown 链接，不自动请求）
 * @property {number} publishedAt 发布时间毫秒
 * @property {number} points HN 分数（arXiv 为 0）
 * @property {number} comments HN 评论数（arXiv 为 0）
 * @property {string} summary 去 HTML 后的摘要，<=200 字
 * @property {number} [score] 打分结果
 *
 * @typedef {Object} DigestRecord 落库记录，字段与 migrations/001-digest.sql 对齐
 * @property {string} id YYYY-MM-DD（Asia/Shanghai 本地日期）
 * @property {number} created_at 毫秒
 * @property {string} trigger cron | manual | tool
 * @property {string} markdown 最终简报正文
 * @property {string} payload_json 结构化结果 JSON
 * @property {number} item_count 条目数
 * @property {'ok'|'degraded'|'empty'} status
 */
