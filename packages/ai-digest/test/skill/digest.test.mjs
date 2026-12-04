// packages/ai-digest/test/skill/digest.test.mjs —— skill 独立脚本离线验收
//
// 任务书 §10：node skill/scripts/digest.mjs --fixture 必须不联网跑通；
// 同时验收 dist 产物里的脚本副本，保证打包后的相对 core 路径仍然成立。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureGenerated } from '../../../../test/_lib.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const pkgRoot = join(here, '..', '..')
const fixtureDir = join(pkgRoot, 'test', 'fixtures')

ensureGenerated()

function runScript(scriptPath, extraArgs = []) {
  return spawnSync(
    process.execPath,
    [scriptPath, '--fixture', fixtureDir, ...extraArgs],
    { encoding: 'utf8' }
  )
}

test('源码树脚本：--fixture 离线生成规则版简报，退出码 0', () => {
  const result = runScript(join(pkgRoot, 'skill', 'scripts', 'digest.mjs'))
  assert.equal(result.status, 0, result.stderr)
  assert.ok(result.stdout.includes('## 今日要点'))
  assert.ok(result.stdout.includes('## 值得一读'))
  assert.ok(result.stdout.includes('https://'))
  assert.ok(result.stderr.includes('规则版'))
})

test('dist/dsh 脚本副本：相对 core 路径在打包布局下仍可运行', () => {
  const result = runScript(join(pkgRoot, 'dist', 'dsh', 'skill', 'scripts', 'digest.mjs'))
  assert.equal(result.status, 0, result.stderr)
  assert.ok(result.stdout.includes('## 值得一读'))
})

test('夹具缺失：失败走 stderr + 非零退出，不抛未捕获异常', () => {
  const result = spawnSync(
    process.execPath,
    [join(pkgRoot, 'skill', 'scripts', 'digest.mjs'), '--fixture', join(pkgRoot, 'no-such-fixture')],
    { encoding: 'utf8' }
  )
  assert.notEqual(result.status, 0)
  assert.ok(result.stderr.length > 0)
})
