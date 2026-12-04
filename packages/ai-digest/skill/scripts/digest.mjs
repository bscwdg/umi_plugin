#!/usr/bin/env node
// packages/ai-digest/skill/scripts/digest.mjs —— 独立运行的简报脚本（双宿主外也能跑）
//
// 为什么独立成脚本：验收与排障时不能依赖宿主进程，--fixture 走本地夹具完全离线，
// 在线模式用全局 fetch + AbortController 兑现 8s 超时；领域逻辑仍复用同一份 core。

import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const here = dirname(fileURLToPath(import.meta.url))
// 源树与 dist 布局一致：skill/scripts 上两级即包根，core 在同级 core/
const coreRoot = join(here, '..', '..', 'core')
const { runDigest } = require(join(coreRoot, 'digest.js'))
const { createMemoryStorage } = require(join(coreRoot, 'storage.js'))
const { ERROR_CODES, HTTP_TIMEOUT_MS, TRIGGER } = require(join(coreRoot, 'types.js'))

function parseArgs(argv) {
  const args = { fixture: null, force: false }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token === '--fixture') args.fixture = argv[(index += 1)]
    else if (token === '--force') args.force = true
  }
  return args
}

function fixtureHttpPort(fixtureDir) {
  const read = (file) => readFileSync(join(fixtureDir, file), 'utf8')
  return {
    fetchText(url) {
      let body
      if (url.includes('hn.algolia.com') && url.includes('query=AI')) body = read('hn-ai.json')
      else if (url.includes('hn.algolia.com') && url.includes('query=LLM')) body = read('hn-llm.json')
      else if (url.includes('export.arxiv.org')) body = read('arxiv.xml')
      else {
        throw Object.assign(new Error(`夹具未覆盖该 URL：${url}`), { code: ERROR_CODES.OPERATION_FAILED })
      }
      return Promise.resolve({ status: 200, headers: {}, body })
    }
  }
}

function liveHttpPort(logger) {
  return {
    async fetchText(url) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS)
      try {
        const response = await fetch(url, {
          method: 'GET',
          signal: controller.signal,
          redirect: 'manual'
        })
        return {
          status: response.status,
          headers: Object.fromEntries(response.headers ?? new Headers()),
          body: await response.text()
        }
      } catch (error) {
        if (error?.name === 'AbortError') {
          throw Object.assign(new Error(`请求超时（${HTTP_TIMEOUT_MS}ms）`), { code: ERROR_CODES.TIMEOUT })
        }
        logger.warn(`fetch 失败：${error?.message ?? error}`)
        throw Object.assign(new Error(error?.message ?? '网络请求失败'), {
          // 保留上游稳定错误码（如权限拒绝），未知错误才归一为操作失败
          code: typeof error?.code === 'string' ? error.code : ERROR_CODES.OPERATION_FAILED
        })
      } finally {
        clearTimeout(timer)
      }
    }
  }
}

const args = parseArgs(process.argv.slice(2))
const logger = {
  info() {},
  warn(message) {
    process.stderr.write(`[warn] ${message}\n`)
  },
  error(message) {
    process.stderr.write(`[error] ${message}\n`)
  }
}

const ports = {
  clock: {
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  },
  logger,
  config: undefined,
  http: args.fixture ? fixtureHttpPort(args.fixture) : liveHttpPort(logger),
  // 独立脚本无宿主模型：规则版清单即可，链接全部保留
  model: undefined,
  storage: createMemoryStorage(logger),
  notify: undefined
}

const result = await runDigest(ports, { trigger: TRIGGER.TOOL, force: args.force })
if (!result.ok) {
  process.stderr.write(`${result.error.code}: ${result.error.message}\n`)
  process.exit(1)
}
for (const warning of result.warnings ?? []) process.stderr.write(`[warn] ${warning}\n`)
process.stdout.write(`${result.markdown}\n`)
