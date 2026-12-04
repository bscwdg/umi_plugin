// packages/ai-digest/core/digest.js —— 每日简报流程编排（host-free，依赖注入）
//
// 所有宿主差异都在 ports 上：core 不 import 任何宿主模块，也不直接访问网络/存储。
// 任何异常都在本文件收口成 {ok:false} 信封，绝不抛到宿主进程。

'use strict'

const { STATUS, TRIGGER, ERROR_CODES } = require('./types')
const { normalizeConfig } = require('./config')
const { todayKey } = require('./time')
const { normalizeItems } = require('./normalize')
const { selectCandidates, rankItems } = require('./rank')
const { buildMessages } = require('./prompt')
const { buildRuleMarkdown, resolveMarkdown } = require('./parse')
const { fetchWithRetry, runPool } = require('./http')
const { enabledSources } = require('./sources')
const { buildNotification } = require('./notify')

function envelopeError(code, message, extra = {}) {
  return { ok: false, error: { code, message }, ...extra }
}

function recordToData(record, extra = {}) {
  let payload = {}
  try {
    payload = JSON.parse(record.payload_json)
  } catch {
    payload = {}
  }
  return {
    ok: true,
    date: record.date ?? record.id,
    createdAt: record.created_at,
    trigger: record.trigger,
    status: record.status,
    itemCount: record.item_count,
    markdown: record.markdown,
    items: payload.items ?? [],
    warnings: payload.warnings ?? [],
    reusedLatest: false,
    source: payload.markdownSource ?? 'rule',
    ...extra
  }
}

/**
 * 生成一次简报。
 * @param {object} ports HostPorts：config/http/model/storage/notify/clock/logger
 * @param {{trigger?:string, force?:boolean}} [options]
 */
async function runDigest(ports, options = {}) {
  const trigger = options.trigger ?? TRIGGER.MANUAL
  const force = options.force === true
  const logger = ports.logger ?? { info() {}, warn() {}, error() {} }

  try {
    const nowMs = ports.clock.now()
    const date = todayKey(nowMs)
    const { config, warnings: configWarnings } = normalizeConfig(ports.config)
    for (const warning of configWarnings) logger.warn(warning)
    const warnings = [...configWarnings]

    // 1. 幂等：当天已有非空结果且非 force，直接回缓存
    if (!force) {
      const cached = await ports.storage.getByDate(date)
      if (cached && cached.item_count > 0) {
        return recordToData(cached, { cached: true })
      }
    }

    // 2. 权限预检：http 是全部数据源的唯一出口，缺失时明确报错，不造假数据
    if (!ports.http || typeof ports.http.fetchText !== 'function') {
      const latest = await ports.storage.latest().catch(() => null)
      return envelopeError(
        ERROR_CODES.PERMISSION_DENIED,
        '缺少 http 服务授权，无法抓取数据源；请在宿主插件管理中授予网络权限。',
        latest ? { data: recordToData(latest, { reusedLatest: true }) } : {}
      )
    }

    const sources = enabledSources(config)
    if (!sources.length) {
      return envelopeError(
        ERROR_CODES.OPERATION_FAILED,
        '所有数据源都已在配置中关闭（includeHN/includeArxiv 均为 false）。'
      )
    }

    // 3. 并发抓取（池上限 4、单请求 8s 超时、失败重试 1 次）
    const fetchResults = await runPool(
      sources.map((source) => () =>
        fetchWithRetry(
          () => source.fetch({ http: ports.http, clock: ports.clock }),
          ports.clock
        )
      )
    )
    const rawItems = []
    let failedSources = 0
    let permissionDenied = false
    fetchResults.forEach((result, index) => {
      const source = sources[index]
      if (!result.ok) {
        failedSources += 1
        if (result.error?.code === ERROR_CODES.PERMISSION_DENIED) permissionDenied = true
        warnings.push(`数据源 ${source.id} 抓取失败：${result.error?.message ?? result.error}`)
        logger.warn(`数据源 ${source.id} 失败：${result.error?.message ?? result.error}`)
        return
      }
      rawItems.push(...result.value)
    })

    // 4. 全部源失败：优先复用最近一次结果，没有历史则空结果 + 错误码
    if (failedSources === sources.length) {
      // 权限拒绝必须显式报错，不能伪装成普通网络故障，更不能降级成假数据
      if (permissionDenied) {
        const latest = await ports.storage.latest().catch(() => null)
        return envelopeError(
          ERROR_CODES.PERMISSION_DENIED,
          '数据源请求被宿主权限代理拒绝：请在插件管理中授予 http 域名访问权限。',
          latest ? { data: recordToData(latest, { reusedLatest: true }) } : {}
        )
      }
      const latest = await ports.storage.latest().catch(() => null)
      if (latest) {
        warnings.push('全部数据源不可用，返回最近一次简报（数据源暂不可用）。')
        return recordToData(latest, { ok: true, reusedLatest: true, warnings })
      }
      return envelopeError(ERROR_CODES.SOURCES_UNAVAILABLE, '全部数据源不可用，且没有历史简报可返回。', {
        data: { ok: false, date, status: STATUS.EMPTY, itemCount: 0, markdown: '', items: [], warnings }
      })
    }

    // 5. 归一化去重 → 打分 → 候选取 maxItems*2
    const normalized = normalizeItems(rawItems)
    if (!normalized.length) {
      const markdown = buildRuleMarkdown([], config, ['今天没有抓到符合条件的 AI 资讯。'])
      return finalize(ports, {
        date,
        nowMs,
        trigger,
        config,
        items: [],
        markdown,
        markdownSource: 'rule',
        status: STATUS.EMPTY,
        warnings
      })
    }
    const candidates = selectCandidates(normalized, nowMs, config.maxItems)
    const finalItems = rankItems(normalized, nowMs, config.maxItems)

    // 6. 模型摘要（可用才调）；失败/无能力回落规则版并标 degraded
    let markdown
    let markdownSource = 'rule'
    const modelAvailable = await isModelAvailable(ports.model, logger)
    if (modelAvailable) {
      try {
        const { messages, flaggedTitles } = buildMessages(candidates, config)
        if (flaggedTitles.length) warnings.push(`检测并转义了 ${flaggedTitles.length} 处疑似注入内容。`)
        const reply = await ports.model.chat(messages)
        const resolved = resolveMarkdown(reply?.text, finalItems, config)
        // 模型偶尔会无视语言约束输出整段英文；检测不到足够中文时回落中文规则版，
        // 至少保证标题/说明是中文，避免用户看到一篇“英文简报”。
        const cjkCount = (String(resolved.markdown ?? '').match(/[\u4e00-\u9fff]/g) ?? []).length
        // 中文简报至少要有足够的汉字；纯英文/几乎没有中文才回落，避免英文标题+链接
        // 让“中文点评”被误判（链接本身会拉高拉丁字符数）。
        if (resolved.source === 'model' && cjkCount < 20) {
          warnings.push('模型返回内容缺少中文，已回落中文规则版清单。')
          markdown = buildRuleMarkdown(finalItems, config, ['模型返回内容不是中文，已回落规则版清单。'])
          markdownSource = 'rule'
        } else {
          markdown = resolved.markdown
          markdownSource = resolved.source
          if (resolved.source === 'rule') warnings.push(resolved.reason)
        }
      } catch (error) {
        const code = error?.code ?? ERROR_CODES.OPERATION_FAILED
        warnings.push(`模型摘要失败（${code}），保留链接并回落规则版清单。`)
        markdown = buildRuleMarkdown(finalItems, config, ['模型暂不可用，以下为规则版清单，链接均保留。'])
      }
    } else {
      warnings.push('未授权或模型未就绪，使用规则版清单。')
      markdown = buildRuleMarkdown(finalItems, config)
    }

    // 7. 部分源失败/任何告警都标 degraded，否则 ok
    const status = warnings.length || failedSources > 0 ? STATUS.DEGRADED : STATUS.OK
    return finalize(ports, {
      date,
      nowMs,
      trigger,
      config,
      items: finalItems,
      markdown,
      markdownSource,
      status,
      warnings
    })
  } catch (error) {
    logger.error(`runDigest 未预期异常：${error?.stack ?? error}`)
    return envelopeError(
      error?.code && typeof error.code === 'string' ? error.code : ERROR_CODES.OPERATION_FAILED,
      error?.message ?? '简报生成失败'
    )
  }
}

async function isModelAvailable(model, logger) {
  if (!model || typeof model.chat !== 'function') return false
  if (typeof model.available !== 'function') return true
  try {
    return await model.available()
  } catch (error) {
    logger.warn(`模型就绪检查失败：${error?.message ?? error}`)
    return false
  }
}

/** 落库（失败只告警）→ 通知（无能力只记日志）→ 返回结构化结果 */
async function finalize(ports, input) {
  const { date, nowMs, trigger, items, markdown, markdownSource, status, warnings } = input
  const payload = { items, warnings, markdownSource }
  const record = {
    id: date,
    created_at: nowMs,
    trigger,
    markdown,
    payload_json: JSON.stringify(payload),
    item_count: items.length,
    status
  }

  try {
    await ports.storage.save(record)
    // 主表每天一行；运行历史表每次一行（可选能力，失败不能阻断推送）
    if (typeof ports.onDigest === 'function') {
      try {
        await ports.onDigest(record)
      } catch (error) {
        ports.logger?.warn?.(`运行历史写入失败：${error?.message ?? error}`)
      }
    }
  } catch (error) {
    ports.logger?.warn?.(`落库失败，仍继续推送：${error?.message ?? error}`)
    warnings.push('落库失败，本次结果未持久化。')
  }

  if (ports.notify && typeof ports.notify.show === 'function') {
    try {
      const label = date.slice(5).replace('-', '/')
      await ports.notify.show(buildNotification(record, label))
    } catch (error) {
      ports.logger?.warn?.(`通知失败：${error?.message ?? error}`)
      warnings.push('系统通知发送失败。')
    }
  } else {
    ports.logger?.info?.('无通知能力，仅记录日志与数据。')
  }

  return {
    ok: true,
    date,
    status,
    itemCount: items.length,
    markdown,
    items,
    warnings,
    reusedLatest: false,
    source: markdownSource
  }
}

module.exports = { runDigest, recordToData, envelopeError }
