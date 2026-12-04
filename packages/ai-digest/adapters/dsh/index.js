// packages/ai-digest/adapters/dsh/index.js —— DeepSeek Harness 适配壳：ctx.tools 注册两个简报工具
//
// v0.1 边界（任务书 §7）：不做定时与 UI，存储只用 core 内存后端；网络走全局 fetch
// + AbortController 8s 超时；不接模型服务，统一规则版清单。
// 不 import 任何 @deepseek-ai/* 宿主包：工具按 dsh-tools 0.2.1-rc.3 注册器接受的
// 纯对象契约手写（register 只强校验 output.schema 与 render，parameters 原样透传）。

import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const here = dirname(fileURLToPath(import.meta.url))
const { runDigest, recordToData } = require('./core/digest')
const { createMemoryStorage } = require('./core/storage')
const { normalizeConfig } = require('./core/config')
const { ERROR_CODES, HTTP_TIMEOUT_MS, TRIGGER } = require('./core/types')
const toolsContract = require('./tools.json')

const name = 'ai-digest'
const inject = ['tools']

function createClock() {
  return {
    now: () => Date.now(),
    // core 的重试退避需要 sleep；DSH 适配层允许用定时器，core 本身仍然零定时器
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  }
}

/** 全局 fetch 端口：8s  AbortController 超时、手动重定向，输出 core 期望的 {status,headers,body} */
function createFetchPort(logger) {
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
        const body = await response.text()
        return {
          status: response.status,
          headers: Object.fromEntries(response.headers ?? new Headers()),
          body
        }
      } catch (error) {
        if (error?.name === 'AbortError') {
          throw Object.assign(new Error(`请求超时（${HTTP_TIMEOUT_MS}ms）`), { code: ERROR_CODES.TIMEOUT })
        }
        logger.warn(`DSH fetch 失败：${error?.message ?? error}`)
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

// 插件进程内单例内存存储：两个工具共享同一份历史；v0.1 不做持久化（README 写明限制）
let sharedStorage
function getStorage(logger) {
  if (!sharedStorage) sharedStorage = createMemoryStorage(logger)
  return sharedStorage
}

/**
 * 把 core 信封塑形为严格满足 tools.json output.schema 的值：
 * 注册器成功路径会按 additionalProperties:false 强校验，未声明字段（items/source/warnings）
 * 必须剔除。白名单直接取契约 schema 的 properties，core 以后加字段也不会从这里漏出去。
 */
function toToolOutput(result, contract) {
  const allowed = new Set(Object.keys(contract.output.schema.properties))
  const data = result.ok ? result : result.data ?? {}
  const output = { ok: result.ok === true }
  for (const key of ['date', 'status', 'markdown']) {
    if (allowed.has(key) && typeof data[key] === 'string' && data[key] !== '') output[key] = data[key]
  }
  if (allowed.has('itemCount') && typeof data.itemCount === 'number') output.itemCount = data.itemCount
  if (allowed.has('warnings') && Array.isArray(data.warnings)) output.warnings = data.warnings
  if (allowed.has('reusedLatest') && data.reusedLatest === true) output.reusedLatest = true
  if (!output.ok && allowed.has('error') && result.error) {
    output.error = {
      code: String(result.error.code ?? ERROR_CODES.OPERATION_FAILED),
      message: String(result.error.message ?? '简报生成失败')
    }
  }
  return output
}

/** 按契约文件构造注册器接受的纯工具对象，render 与 output.schema 在这里配对 */
function defineDigestTool(contract, execute) {
  return {
    name: contract.name,
    description: contract.description,
    parameters: contract.parameters,
    output: {
      schema: contract.output.schema,
      render: (_args, value) => [
        {
          type: 'text',
          text: value.ok
            ? value.markdown
            : `[${value.error?.code ?? 'ERROR'}] ${value.error?.message ?? value.markdown ?? '简报不可用'}`
        }
      ]
    },
    async execute(args) {
      return execute(args ?? {})
    }
  }
}

function apply(ctx, config = {}) {
  const logger = ctx.logger ?? console
  const { config: normalized, warnings } = normalizeConfig(config)
  for (const warning of warnings) logger.warn(warning)

  const ports = {
    clock: createClock(),
    logger,
    config: normalized,
    http: createFetchPort(logger),
    // v0.1 不接宿主模型：core 自动回落规则版清单，能力边界写进 README
    model: undefined,
    storage: getStorage(logger),
    notify: undefined
  }

  const [runContract, latestContract] = toolsContract.tools
  ctx.tools.register(
    defineDigestTool(runContract, async (args) =>
      toToolOutput(
        await runDigest(ports, { trigger: TRIGGER.TOOL, force: args.force === true }),
        runContract
      )
    )
  )
  ctx.tools.register(
    defineDigestTool(latestContract, async () => {
      const record = await ports.storage.latest()
      if (!record) {
        return {
          ok: false,
          error: { code: ERROR_CODES.NOT_FOUND, message: '还没有生成过简报' }
        }
      }
      return toToolOutput(recordToData(record), latestContract)
    })
  )
}

export { apply, inject, name }
