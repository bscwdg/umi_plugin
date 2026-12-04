// packages/ai-digest/core/config.js —— 配置快照归一化（纯函数）
//
// 为什么 core 自己兜底默认值：Umi Claw 5.2.1 的第三方子进程按 services 门控
// ctx.config，而 config 不在第三方公开服务清单里，实测 ctx.config 可能为 undefined；
// DSH 侧用户也可能只给部分 config。任何入口都先过这里，保证下游拿到完整形状。

'use strict'

const { parseTimeList } = require('./time')

const DEFAULTS = Object.freeze({
  time: '08:30',
  maxItems: 5,
  includeHN: true,
  includeArxiv: true,
  style: 'brief'
})

const STYLES = ['brief', 'detailed']

/**
 * 把宿主配置快照归一化为完整形状；非法值回落默认并登记 warning，不抛错。
 * @param {Record<string, unknown>} [raw] 宿主只读快照，允许 undefined
 * @returns {{ config: Record<string, any>, warnings: string[] }}
 */
function normalizeConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const warnings = []
  const config = { ...DEFAULTS }

  if (typeof source.time === 'string' && parseTimeList(source.time)) {
    config.time = source.time
  } else if (source.time !== undefined) {
    warnings.push(`time 非法（${String(source.time)}），回落默认 ${DEFAULTS.time}`)
  }

  if (Number.isInteger(source.maxItems)) {
    if (source.maxItems >= 3 && source.maxItems <= 8) {
      config.maxItems = source.maxItems
    } else {
      warnings.push(`maxItems 超出 3-8（${source.maxItems}），回落默认 ${DEFAULTS.maxItems}`)
    }
  } else if (source.maxItems !== undefined) {
    warnings.push(`maxItems 必须是整数，回落默认 ${DEFAULTS.maxItems}`)
  }

  if (typeof source.includeHN === 'boolean') config.includeHN = source.includeHN
  else if (source.includeHN !== undefined) warnings.push('includeHN 必须是布尔，回落 true')

  if (typeof source.includeArxiv === 'boolean') config.includeArxiv = source.includeArxiv
  else if (source.includeArxiv !== undefined) warnings.push('includeArxiv 必须是布尔，回落 true')

  if (typeof source.style === 'string' && STYLES.includes(source.style)) {
    config.style = source.style
  } else if (source.style !== undefined) {
    warnings.push(`style 仅支持 brief/detailed（${String(source.style)}），回落 ${DEFAULTS.style}`)
  }

  return { config, warnings }
}

module.exports = { DEFAULTS, STYLES, normalizeConfig }
