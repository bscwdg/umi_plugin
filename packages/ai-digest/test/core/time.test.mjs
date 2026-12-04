// packages/ai-digest/test/core/time.test.mjs —— Asia/Shanghai 调度纯函数测试
//
// 任务书硬性用例：固定时钟 07:00 -> 当天 08:30；09:00 -> 次日 08:30。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core } from '../../../../test/_lib.mjs'

const { parseTimeList, nextRunMs, todayKey, describeTimes, shanghaiParts } = core('time.js')

const SH_0700 = Date.UTC(2026, 11, 3, 23, 0, 0) // 2026-12-04 07:00 上海
const SH_0900 = Date.UTC(2026, 11, 4, 1, 0, 0) // 2026-12-04 09:00 上海
const MINUTE = 60000

test('parseTimeList：合法时刻解析、排序去重', () => {
  assert.deepEqual(parseTimeList('08:30'), [510])
  assert.deepEqual(parseTimeList(' 08:30 ,12:30, 08:30 '), [510, 750])
  assert.deepEqual(parseTimeList('00:00,23:59'), [0, 1439])
})

test('parseTimeList：非法形状整体返回 null，由调用方回落默认', () => {
  for (const bad of ['', '8:30', '24:00', '08:60', 'abc', '08:30,', null, undefined, 830]) {
    assert.equal(parseTimeList(bad), null, `应拒绝 ${JSON.stringify(bad)}`)
  }
})

test('nextRunMs：07:00 等到当天 08:30（90 分钟）', () => {
  const result = nextRunMs(SH_0700, '08:30')
  assert.equal(result.delayMs, 90 * MINUTE)
  assert.equal(result.minuteOfDay, 510)
  assert.equal(result.firesAt, SH_0700 + 90 * MINUTE)
  assert.equal(todayKey(result.firesAt), '2026-12-04')
})

test('nextRunMs：09:00 已过触发点，顺延到次日 08:30（23.5 小时）', () => {
  const result = nextRunMs(SH_0900, '08:30')
  assert.equal(result.delayMs, 23 * 60 * MINUTE + 30 * MINUTE)
  assert.equal(todayKey(result.firesAt), '2026-12-05')
  const parts = shanghaiParts(result.firesAt)
  assert.equal(parts.hour, 8)
  assert.equal(parts.minute, 30)
})

test('nextRunMs：多时刻取最近的下一个，全部错过则取明天最早的', () => {
  const at0800 = Date.UTC(2026, 11, 4, 0, 0, 0) // 上海 08:00
  const next = nextRunMs(at0800, '19:30,08:30,12:30')
  assert.equal(next.minuteOfDay, 510) // 08:30
  assert.equal(next.delayMs, 30 * MINUTE)

  // 09:00 时 08:30 已过，下一个是当天 12:30 而不是直接跳到明天
  const lateMorning = nextRunMs(SH_0900, '19:30,08:30,12:30')
  assert.equal(lateMorning.minuteOfDay, 750) // 12:30
  assert.equal(todayKey(lateMorning.firesAt), '2026-12-04')

  // 当天所有时刻都错过（20:00），才顺延到明天最早的 08:30
  const at2000 = Date.UTC(2026, 11, 4, 12, 0, 0) // 上海 20:00
  const late = nextRunMs(at2000, '19:30,08:30,12:30')
  assert.equal(late.minuteOfDay, 510)
  assert.equal(todayKey(late.firesAt), '2026-12-05')
})

test('nextRunMs：非法时间返回 null', () => {
  assert.equal(nextRunMs(SH_0900, 'nonsense'), null)
})

test('todayKey：按上海日历切日，不按 UTC 切', () => {
  assert.equal(todayKey(SH_0900), '2026-12-04')
  // UTC 12-03 17:00 = 上海 12-04 01:00，日期键已是次日
  assert.equal(todayKey(Date.UTC(2026, 11, 3, 17, 0, 0)), '2026-12-04')
  // UTC 12-04 15:59 = 上海 12-04 23:59，仍是当天
  assert.equal(todayKey(Date.UTC(2026, 11, 4, 15, 59, 0)), '2026-12-04')
  // UTC 12-04 16:00 = 上海 12-05 00:00，跨入次日
  assert.equal(todayKey(Date.UTC(2026, 11, 4, 16, 0, 0)), '2026-12-05')
})

test('describeTimes：人类可读时刻列表', () => {
  assert.equal(describeTimes('08:30,12:30,19:30'), '08:30, 12:30, 19:30')
})
