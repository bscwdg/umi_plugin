// packages/ai-digest/core/time.js —— Asia/Shanghai 时区调度纯函数
//
// 为什么不用固定 86400000 轮询：跨天、夏令时（虽然上海当前无 DST）、时钟漂移都会让
// 固定间隔逐渐偏离用户设置的时刻。每次执行后按「下一个时刻」重算 timeout，全部逻辑
// 走注入的 clock.now()，同一份代码可以用固定时钟单测。

'use strict'

const TIME_ZONE = 'Asia/Shanghai'
const MINUTE_MS = 60000
const DAY_MINUTES = 24 * 60

/**
 * 解析 "08:30" 或 "08:30,12:30,19:30" 为一天内的分钟数组（排序去重）。
 * 只接受 HH:mm（24 小时制）；任何一段非法整体返回 null，由调用方回落默认。
 * @param {unknown} value
 * @returns {number[]|null}
 */
function parseTimeList(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const parts = value.split(',').map((part) => part.trim())
  if (!parts.length) return null
  const minutes = []
  for (const part of parts) {
    const match = /^(\d{2}):(\d{2})$/.exec(part)
    if (!match) return null
    const hour = Number(match[1])
    const minute = Number(match[2])
    if (hour > 23 || minute > 59) return null
    minutes.push(hour * 60 + minute)
  }
  return [...new Set(minutes)].sort((a, b) => a - b)
}

/**
 * 取某时刻在 Asia/Shanghai 的日历部件与 UTC+8 偏移毫秒。
 * 偏移每次现算：即便未来政策变化，函数仍然正确，不把 +8 写死进算术。
 * @param {number} nowMs
 * @returns {{year:number, month:number, day:number, hour:number, minute:number, offsetMs:number}}
 */
function shanghaiParts(nowMs) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })
  const fields = {}
  for (const item of formatter.formatToParts(new Date(nowMs))) {
    if (item.type !== 'literal') fields[item.type] = Number(item.value)
  }
  // en-CA 给的是上海墙上时间；用「墙上时间对应的 UTC 时刻」与真实时刻之差求偏移
  const wallAsUtc = Date.UTC(
    fields.year,
    fields.month - 1,
    fields.day,
    fields.hour === 24 ? 0 : fields.hour,
    fields.minute,
    fields.second
  )
  return {
    year: fields.year,
    month: fields.month,
    day: fields.day,
    hour: fields.hour === 24 ? 0 : fields.hour,
    minute: fields.minute,
    offsetMs: wallAsUtc - nowMs
  }
}

/** 本地日期键 YYYY-MM-DD（Asia/Shanghai），同时作为存储主键 */
function todayKey(nowMs) {
  const parts = shanghaiParts(nowMs)
  const month = String(parts.month).padStart(2, '0')
  const day = String(parts.day).padStart(2, '0')
  return `${parts.year}-${month}-${day}`
}

/**
 * 计算从 nowMs 到下一个触发时刻的毫秒；当天时刻已过则顺延到明天最早的一个。
 * @param {number} nowMs 注入时钟
 * @param {string} timeValue 配置原值（逗号分隔多时刻）
 * @returns {{delayMs:number, firesAt:number, minuteOfDay:number}|null} 非法时间返回 null
 */
function nextRunMs(nowMs, timeValue) {
  const times = parseTimeList(timeValue)
  if (!times || !times.length) return null
  const parts = shanghaiParts(nowMs)
  const midnightWall = Date.UTC(parts.year, parts.month - 1, parts.day, 0, 0, 0)
  const candidates = times.map((minuteOfDay) => ({
    minuteOfDay,
    atMs: midnightWall - parts.offsetMs + minuteOfDay * MINUTE_MS
  }))
  const upcoming = candidates.find((item) => item.atMs > nowMs)
  if (upcoming) {
    return { delayMs: upcoming.atMs - nowMs, firesAt: upcoming.atMs, minuteOfDay: upcoming.minuteOfDay }
  }
  const first = candidates[0]
  const next = {
    minuteOfDay: first.minuteOfDay,
    atMs: midnightWall - parts.offsetMs + DAY_MINUTES * MINUTE_MS + first.minuteOfDay * MINUTE_MS
  }
  return { delayMs: next.atMs - nowMs, firesAt: next.atMs, minuteOfDay: next.minuteOfDay }
}

/** 日志/通知里用的人类可读时刻列表 */
function describeTimes(timeValue) {
  const times = parseTimeList(timeValue)
  if (!times) return timeValue
  return times
    .map((minuteOfDay) => `${String(Math.floor(minuteOfDay / 60)).padStart(2, '0')}:${String(minuteOfDay % 60).padStart(2, '0')}`)
    .join(', ')
}

module.exports = { TIME_ZONE, parseTimeList, shanghaiParts, todayKey, nextRunMs, describeTimes }
