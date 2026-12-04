// test/_lib.mjs —— 仓库级测试库：假时钟/假端口/夹具加载（零 npm 依赖）
//
// 为什么集中在这里：AGENTS §7 要求测试只用 node: 内置 + 仓库测试库；
// 所有假端口都显式记录调用，断言「调了几次、降级走哪条链」才有据可查。

import { createRequire } from 'node:module'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const require = createRequire(import.meta.url)
const here = dirname(fileURLToPath(import.meta.url))

/** 固定时钟锚点：2026-12-04T01:00:00Z（上海 09:00），全仓库测试共用 */
export const FIXTURE_NOW = Date.UTC(2026, 11, 4, 1, 0, 0)

export const fixturePath = (...parts) => join(here, '..', 'packages', 'ai-digest', 'test', 'fixtures', ...parts)

export function loadFixture(name) {
  return readFileSync(fixturePath(name), 'utf8')
}

/** core 是 CJS，测试是 ESM：统一从这里 require，路径只维护一次 */
export function core(modulePath) {
  return require(join(here, '..', 'packages', 'ai-digest', 'core', modulePath))
}

const pkgRoot = join(here, '..', 'packages', 'ai-digest')
let generatedEnsured = false

/**
 * 保证 dist 与当前源码同步：marker 齐全就跳过，缺任一文件才跑生成器。
 * node --test 并行跑多个测试文件时，靠 marker + 生成器自带的跨进程锁避免重复重建 dist。
 */
export function ensureGenerated() {
  if (generatedEnsured) return
  const markers = [
    join(pkgRoot, 'dist', 'umi', 'plugin.json'),
    join(pkgRoot, 'dist', 'umi', 'main.js'),
    join(pkgRoot, 'dist', 'dsh', 'package.json'),
    join(pkgRoot, 'dist', 'dsh', 'core', 'digest.js')
  ]
  if (!markers.every(existsSync)) {
    execFileSync(process.execPath, [join(pkgRoot, 'tools', 'generate.js')], {
      cwd: join(here, '..'),
      stdio: 'pipe'
    })
  }
  generatedEnsured = true
}

/** 假时钟：sleep 记录延迟但立即兑现，测试不真等；now 可手动推进 */
export function fakeClock(start = FIXTURE_NOW) {
  const sleeps = []
  let current = start
  return {
    sleeps,
    now: () => current,
    advance(ms) {
      current += ms
    },
    sleep(ms) {
      sleeps.push(ms)
      return Promise.resolve()
    }
  }
}

/** 收集日志的假 logger；warn/error 内容直接可断言 */
export function fakeLogger() {
  const records = []
  return {
    records,
    info(message) {
      records.push({ level: 'info', message: String(message) })
    },
    warn(message) {
      records.push({ level: 'warn', message: String(message) })
    },
    error(message) {
      records.push({ level: 'error', message: String(message) })
    }
  }
}

/**
 * 假 http 端口：routes 按顺序匹配 URL，命中返回 {status, body}，
 * 支持四种路由形状：
 * - { match, status, body } 静态响应
 * - { match, reply: {status, body} } 现成响应对象
 * - { match, reply: (url) => 响应或 Promise } 动态
 * - { match, reject: Error } 模拟拒绝/超时
 * 每次调用都记录，便于断言重试与并发。
 */
export function fakeHttp(routes = []) {
  const calls = []
  return {
    calls,
    fetchText(url) {
      calls.push(url)
      for (const route of routes) {
        const matched = typeof route.match === 'function' ? route.match(url) : route.match.test(url)
        if (!matched) continue
        if (route.reject) return Promise.reject(route.reject)
        if (typeof route.reply === 'function') return Promise.resolve(route.reply(url))
        if (route.reply && typeof route.reply === 'object') return Promise.resolve(route.reply)
        return Promise.resolve({ status: route.status ?? 200, body: route.body ?? '' })
      }
      const error = new Error(`fakeHttp 未配置路由：${url}`)
      error.code = 'PLUGIN_OPERATION_FAILED'
      return Promise.reject(error)
    }
  }
}

/** 按夹具默认路由的 http：HN 两条查询 + arXiv 一条 */
export function fixtureHttp(overrides = {}) {
  const routes = [
    { match: /hn\.algolia\.com.*query=AI/, reply: () => ({ status: 200, body: loadFixture('hn-ai.json') }) },
    { match: /hn\.algolia\.com.*query=LLM/, reply: () => ({ status: 200, body: loadFixture('hn-llm.json') }) },
    { match: /export\.arxiv\.org/, reply: () => ({ status: 200, body: loadFixture('arxiv.xml') }) },
    ...(overrides.routes ?? [])
  ]
  return fakeHttp(routes)
}

/** 假模型端口：chat 记录消息，可控制可用性与失败次数 */
export function fakeModel(options = {}) {
  const calls = []
  let failuresLeft = options.failTimes ?? 0
  return {
    calls,
    availableCalls: 0,
    async available() {
      this.availableCalls += 1
      return options.ready !== false
    },
    async chat(messages) {
      calls.push(messages)
      if (failuresLeft > 0) {
        failuresLeft -= 1
        const error = new Error(options.failMessage ?? '模型暂不可用')
        error.code = options.failCode ?? 'PLUGIN_TIMEOUT'
        throw error
      }
      return { text: options.text ?? loadFixture('model.md'), model: 'fake-model' }
    }
  }
}

/** 假通知端口：记录展示内容，可配置成失败验证降级 */
export function fakeNotify(options = {}) {
  const shown = []
  return {
    shown,
    async show(notification) {
      if (options.fail) throw new Error('通知通道不可用')
      shown.push(notification)
    }
  }
}

const { createMemoryStorage } = core('storage.js')

/**
 * 装配一套完整 HostPorts；任何一项都能用 overrides 替换，
 * 缺省配置让 runDigest 在离线夹具上跑通完整 happy path。
 */
export function buildPorts(overrides = {}) {
  const clock = overrides.clock ?? fakeClock()
  const logger = overrides.logger ?? fakeLogger()
  const storage = overrides.storage ?? createMemoryStorage(logger)
  const ports = {
    clock,
    logger,
    config: overrides.config,
    http: overrides.http === undefined ? fixtureHttp() : overrides.http,
    model: overrides.model === undefined ? fakeModel() : overrides.model,
    storage,
    notify: overrides.notify === undefined ? fakeNotify() : overrides.notify
  }
  for (const [key, value] of Object.entries(overrides.ports ?? {})) {
    ports[key] = value
  }
  return ports
}
