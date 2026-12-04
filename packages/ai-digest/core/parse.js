// packages/ai-digest/core/parse.js —— 模型 Markdown 解析与规则版兜底
//
// 模型输出不保证守规矩：这里只接受约定形状，结构不对就整体回落到规则版清单，
// 绝不半解析半采用，避免编造内容混进最终简报。

'use strict'

const SOURCE_LABEL = { hn: 'HN', arxiv: 'arXiv' }

/**
 * 规则版清单：标题 + 链接 + 来源，零模型依赖，任何降级路径都用它兜底。
 * @param {Array<import('./types').DigestItem>} items 已截断到 maxItems
 * @param {{ style:string }} config
 * @param {string[]} [notes] 需要显式告诉用户的降级说明
 */
function buildRuleMarkdown(items, config, notes = []) {
  const lines = ['## 今日要点']
  const highlights = items.slice(0, Math.min(3, items.length))
  if (!highlights.length) {
    lines.push('- 今天没有抓到符合条件的 AI 资讯。')
  } else {
    for (const item of highlights) lines.push(`- ${item.title}`)
  }
  lines.push('', '## 值得一读')
  if (!items.length) {
    lines.push('1. 暂无可用条目（数据源不可用或网络受限）。')
  } else {
    items.forEach((item, index) => {
      const source = SOURCE_LABEL[item.source] ?? item.source
      // 规则版不把英文摘要原样倒给用户；有中文摘要才用，否则给中文占位说明。
      const summary = String(item.summary ?? '')
      const comment = /[\u4e00-\u9fff]/.test(summary) ? summary : `${source} 今日新内容，点击标题查看原文`
      const suffix = config.style === 'detailed' && item.points ? `（${item.points} 分 / ${item.comments} 评）` : ''
      lines.push(`${index + 1}. [${item.title}](${item.url}) — ${comment}（${source}）${suffix}`)
    })
  }
  if (notes.length) lines.push('', ...notes.map((note) => `> ${note}`))
  return lines.join('\n')
}

/**
 * 校验模型输出：必须且只能含两个约定二级标题，「值得一读」条目数 <= maxItems，
 * 且每条都是 Markdown 链接。任何一项不满足返回 null 触发规则版回落。
 * @returns {{markdown:string, links:string[]}|null}
 */
function parseModelMarkdown(text, maxItems) {
  if (typeof text !== 'string' || !text.trim()) return null
  // 代码块、h1、h3 及更深层级直接拒绝；h2 走下面的精确双标题白名单。
  // 不用带回溯的前瞻（#{1,2} 回退成单 # 会误杀合规标题）。
  if (/```/m.test(text) || /^#\s/m.test(text) || /^#{3,}\s/m.test(text)) return null

  const headings = [...text.matchAll(/^##\s+(.+)$/gm)].map((match) => match[1].trim())
  if (headings.length !== 2 || headings[0] !== '今日要点' || headings[1] !== '值得一读') return null

  const section = text.split(/^##\s+值得一读\s*$/m)[1] ?? ''
  const linkLines = section
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^\d+\.\s*\[.+\]\(https?:\/\/.+\)/.test(line))
  if (!linkLines.length || linkLines.length > maxItems) return null

  const links = linkLines.map((line) => {
    const match = /\]\((https?:\/\/[^)\s]+)\)/.exec(line)
    return match ? match[1] : ''
  })
  if (links.some((link) => !link)) return null

  return { markdown: text.trim(), links }
}

/**
 * 优先采用模型输出；不合法则回落规则版并登记原因。
 * @returns {{markdown:string, source:'model'|'rule', reason?:string}}
 */
function resolveMarkdown(modelText, items, config, notes = []) {
  const parsed = parseModelMarkdown(modelText, config.maxItems)
  if (parsed) return { markdown: parsed.markdown, source: 'model' }
  const reason = modelText ? '模型输出不符合约定形状，回落规则版清单' : '模型不可用，使用规则版清单'
  return { markdown: buildRuleMarkdown(items, config, notes), source: 'rule', reason }
}

module.exports = { SOURCE_LABEL, buildRuleMarkdown, parseModelMarkdown, resolveMarkdown }
