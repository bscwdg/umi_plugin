// packages/ai-digest/test/core/config.test.mjs —— 配置快照归一化与默认值兜底
//
// 重点覆盖宿主现状差异：第三方 ctx.config 可能为 undefined（宿主按 services 门控），
// core 必须回落 manifest 默认值而不是抛错。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core } from '../../../../test/_lib.mjs'

const { normalizeConfig, DEFAULTS } = core('config.js')

test('undefined 快照：完整回落默认值且无 warning', () => {
  const { config, warnings } = normalizeConfig(undefined)
  assert.deepEqual(config, DEFAULTS)
  assert.deepEqual(warnings, [])
})

test('部分快照：缺的字段补默认，合法字段保留', () => {
  const { config, warnings } = normalizeConfig({ maxItems: 8, style: 'detailed' })
  assert.equal(config.maxItems, 8)
  assert.equal(config.style, 'detailed')
  assert.equal(config.time, DEFAULTS.time)
  assert.equal(config.includeHN, true)
  assert.deepEqual(warnings, [])
})

test('非法值逐项回落并登记 warning，不抛错', () => {
  const { config, warnings } = normalizeConfig({
    time: '8:30',
    maxItems: 20,
    includeHN: 'yes',
    style: 'long'
  })
  assert.equal(config.time, DEFAULTS.time)
  assert.equal(config.maxItems, DEFAULTS.maxItems)
  assert.equal(config.includeHN, true)
  assert.equal(config.style, DEFAULTS.style)
  assert.equal(warnings.length, 4)
})

test('maxItems 边界：3 与 8 合法，2 与 9 回落', () => {
  assert.equal(normalizeConfig({ maxItems: 3 }).config.maxItems, 3)
  assert.equal(normalizeConfig({ maxItems: 8 }).config.maxItems, 8)
  assert.equal(normalizeConfig({ maxItems: 2 }).config.maxItems, DEFAULTS.maxItems)
  assert.equal(normalizeConfig({ maxItems: 9 }).config.maxItems, DEFAULTS.maxItems)
  assert.equal(normalizeConfig({ maxItems: 5.5 }).config.maxItems, DEFAULTS.maxItems)
})

test('多时刻字符串被接受，布尔开关支持显式 false', () => {
  const { config, warnings } = normalizeConfig({
    time: '08:30,12:30,19:30',
    includeHN: false,
    includeArxiv: false
  })
  assert.equal(config.time, '08:30,12:30,19:30')
  assert.equal(config.includeHN, false)
  assert.equal(config.includeArxiv, false)
  assert.deepEqual(warnings, [])
})
