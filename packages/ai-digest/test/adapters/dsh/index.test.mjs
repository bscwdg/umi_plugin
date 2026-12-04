// packages/ai-digest/test/adapters/dsh/index.test.mjs —— DSH 适配壳静态契约 + 工具行为测试
//
// 对应任务书 §10 与 AGENTS §7.1：静态断言 bundle 清单/exports/locale/icon/patch，
// 行为上用假 ctx.tools 捕获注册的纯对象工具，stub 全局 fetch 跑通生成/读取/拒权矩阵。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { ensureGenerated, loadFixture } from '../../../../../test/_lib.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const pkgRoot = join(here, '..', '..', '..')
const distDsh = join(pkgRoot, 'dist', 'dsh')
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

ensureGenerated()

const toolsContract = readJson(join(pkgRoot, 'contracts', 'tools.json'))
const hosts = readJson(join(pkgRoot, 'contracts', 'hosts.json'))
const dsh = await import(pathToFileURL(join(distDsh, 'index.js')).href)

function fakeCtx() {
  const registered = []
  const logger = {
    records: [],
    info(message) {
      this.records.push({ level: 'info', message: String(message) })
    },
    warn(message) {
      this.records.push({ level: 'warn', message: String(message) })
    },
    error(message) {
      this.records.push({ level: 'error', message: String(message) })
    }
  }
  const ctx = {
    logger,
    tools: {
      register(definition) {
        registered.push(definition)
      }
    }
  }
  return { ctx, registered, logger }
}

function installFetchStub(routes) {
  const originalFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    const route = routes.find((item) => item.match.test(String(url)))
    if (!route) throw Object.assign(new Error('fake fetch 未配置路由'), { code: 'PLUGIN_OPERATION_FAILED' })
    if (route.reject) throw route.reject
    return {
      status: 200,
      ok: true,
      headers: new Headers(),
      redirected: false,
      text: async () => route.body
    }
  }
  return {
    calls,
    restore() {
      globalThis.fetch = originalFetch
    }
  }
}

function fixtureRoutes() {
  return [
    { match: /hn\.algolia\.com.*query=AI/, body: loadFixture('hn-ai.json') },
    { match: /hn\.algolia\.com.*query=LLM/, body: loadFixture('hn-llm.json') },
    { match: /export\.arxiv\.org/, body: loadFixture('arxiv.xml') }
  ]
}

function assertOutputShape(schema, value) {
  const allowed = Object.keys(schema.properties)
  assert.deepEqual(
    Object.keys(value).filter((key) => !allowed.includes(key)),
    [],
    '返回值出现 output.schema 未声明字段，DSH 注册器会按 additionalProperties:false 拒绝'
  )
  for (const key of schema.required) assert.ok(Object.hasOwn(value, key), `缺少必填字段 ${key}`)
  if (value.status) assert.ok(['ok', 'degraded', 'empty'].includes(value.status))
}

test('入口为 ESM 命名导出 apply/inject/name，语法检查通过', () => {
  assert.equal(typeof dsh.apply, 'function')
  assert.deepEqual(dsh.inject, ['tools'])
  assert.equal(dsh.name, 'ai-digest')
  const result = spawnSync(process.execPath, ['--check', join(distDsh, 'index.js')])
  assert.equal(result.status, 0, result.stderr?.toString())
})

test('apply 按 tools.json 注册两个纯对象工具，schema 与契约同源', () => {
  const harness = fakeCtx()
  dsh.apply(harness.ctx, {})
  assert.equal(harness.registered.length, 2)
  assert.deepEqual(
    harness.registered.map((tool) => tool.name),
    toolsContract.tools.map((tool) => tool.name)
  )
  for (const [index, definition] of harness.registered.entries()) {
    const contract = toolsContract.tools[index]
    assert.equal(definition.description, contract.description)
    assert.deepEqual(definition.parameters, contract.parameters)
    assert.deepEqual(definition.output.schema, contract.output.schema)
    assert.equal(typeof definition.execute, 'function')
    assert.equal(typeof definition.output.render, 'function')
  }
})

test('静态契约：package.json/cordis.patch/locale/icon 齐全且无 Umi 入口混入', () => {
  const pkg = readJson(join(distDsh, 'package.json'))
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, 'index.js')
  for (const file of ['index.js', 'tools.json', 'cordis.patch.yml', 'core/**', 'locale/*.json', 'icon.svg', 'skill/**']) {
    assert.ok(pkg.files.includes(file), `files 缺少 ${file}`)
  }
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.engines.dsh, hosts.dsh.engines.dsh)

  const patch = readFileSync(join(distDsh, 'cordis.patch.yml'), 'utf8')
  assert.ok(patch.startsWith('- insert:'))
  assert.ok(patch.includes(`id: ${hosts.dsh.rowId}`))
  assert.ok(patch.includes(`name: '${hosts.dsh.packageName}'`))

  for (const locale of ['zh', 'en']) {
    const meta = readJson(join(distDsh, 'locale', `${locale}.json`)).meta
    assert.ok(meta.title && meta.description)
  }
  const iconPath = join(distDsh, 'icon.svg')
  assert.ok(existsSync(iconPath))
  assert.ok(statSync(iconPath).size <= 256 * 1024)
  assert.match(readFileSync(iconPath, 'utf8'), /^<\?xml|^<svg/)

  for (const forbidden of ['main.js', 'plugin.json']) {
    assert.ok(!existsSync(join(distDsh, forbidden)), `DSH 产物混入 Umi 文件 ${forbidden}`)
  }
  const source = readFileSync(join(pkgRoot, 'adapters', 'dsh', 'index.js'), 'utf8')
  assert.ok(!/(?:import|require)\s*\(?['"]@deepseek-ai\//.test(source), 'DSH 适配壳禁止 import 宿主包')
})

test('ai_digest_run：stub fetch 全链路生成，返回值严格满足 output.schema', async () => {
  const harness = fakeCtx()
  dsh.apply(harness.ctx, {})
  const fetchStub = installFetchStub(fixtureRoutes())
  try {
    const [runTool] = harness.registered
    const output = await runTool.execute({})
    const schema = toolsContract.tools[0].output.schema
    assertOutputShape(schema, output)
    assert.equal(output.ok, true)
    assert.ok(output.itemCount >= 3 && output.itemCount <= 8)
    assert.ok(output.markdown.includes('## 值得一读'))
    assert.ok(output.markdown.includes('https://'))
    // v0.1 不接模型：规则版清单必然带降级说明
    assert.equal(output.status, 'degraded')
    assert.ok(output.warnings.some((w) => w.includes('规则版')))
    assert.equal(fetchStub.calls.length, 3)

    const rendered = runTool.output.render({}, output)
    assert.equal(rendered.length, 1)
    assert.equal(rendered[0].type, 'text')
    assert.ok(rendered[0].text.includes('## 值得一读'))
  } finally {
    fetchStub.restore()
  }
})

test('幂等与 force：命中缓存不抓取，force 才重新请求', async () => {
  const harness = fakeCtx()
  dsh.apply(harness.ctx, {})
  const fetchStub = installFetchStub(fixtureRoutes())
  try {
    const [runTool] = harness.registered
    // 存储是模块级单例，可能已被同文件前序用例写入当天记录：force 先建立本用例自己的基线
    await runTool.execute({ force: true })
    assert.equal(fetchStub.calls.length, 3)
    const cached = await runTool.execute({})
    assert.equal(cached.ok, true)
    assert.equal(fetchStub.calls.length, 3, '幂等命中不应再抓取')
    await runTool.execute({ force: true, junk: 1 })
    assert.equal(fetchStub.calls.length, 6)
  } finally {
    fetchStub.restore()
  }
})

test('ai_digest_latest：无历史回 NOT_FOUND 信封，生成后读回同一份', async () => {
  const fresh = fakeCtx()
  dsh.apply(fresh.ctx, {})
  const latestTool = fresh.registered[1]
  // 模块级内存存储可能已被前序用例写入：用独立断言容忍两种初始态
  const before = await latestTool.execute({})
  if (before.ok === false) {
    assert.equal(before.error.code, 'PLUGIN_NOT_FOUND')
    assertOutputShape(toolsContract.tools[1].output.schema, before)
  }

  const fetchStub = installFetchStub(fixtureRoutes())
  try {
    const runOutput = await fresh.registered[0].execute({ force: true })
    const after = await latestTool.execute({})
    assert.equal(after.ok, true)
    assert.equal(after.markdown, runOutput.markdown)
    assertOutputShape(toolsContract.tools[1].output.schema, after)
  } finally {
    fetchStub.restore()
  }
})

test('权限拒权：错误码透传成结构化 error，返回值仍满足 output.schema', async () => {
  const harness = fakeCtx()
  dsh.apply(harness.ctx, {})
  const denied = Object.assign(new Error('域名未授权'), { code: 'PLUGIN_PERMISSION_DENIED' })
  const fetchStub = installFetchStub([{ match: /.*/, reject: denied }])
  try {
    const [runTool] = harness.registered
    const output = await runTool.execute({ force: true })
    assertOutputShape(toolsContract.tools[0].output.schema, output)
    assert.equal(output.ok, false)
    assert.equal(output.error.code, 'PLUGIN_PERMISSION_DENIED')
    const rendered = runTool.output.render({}, output)
    assert.ok(rendered[0].text.includes('PLUGIN_PERMISSION_DENIED'))
  } finally {
    fetchStub.restore()
  }
})

test('非法 config：归一化告警但不抛错，工具仍可注册', () => {
  const harness = fakeCtx()
  assert.doesNotThrow(() => dsh.apply(harness.ctx, { maxItems: 99, time: 'bad' }))
  assert.equal(harness.registered.length, 2)
  assert.ok(harness.logger.records.some((r) => r.level === 'warn'))
})
