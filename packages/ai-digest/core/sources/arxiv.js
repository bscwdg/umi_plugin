// packages/ai-digest/core/sources/arxiv.js —— arXiv Atom 数据源
//
// 零依赖解析固定形状的 Atom：只抽 entry 内需要的五个字段，不引入 XML 库，
// 也不执行任何脚本/不跟随重定向（宿主 http 端口本身已 manual redirect）。

'use strict'

const SOURCE_ID = 'arxiv'
const FEED_URL =
  'https://export.arxiv.org/api/query?search_query=cat:cs.AI+OR+cat:cs.LG+OR+cat:cs.CL&sortBy=submittedDate&sortOrder=descending&max_results=20'

function tagValue(entry, tag) {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(entry)
  if (!match) return ''
  // 真实 arXiv Atom 的 title/summary 经常带换行缩进，这里在源边界折叠空白，
  // 不把换行污染透传到归一化/模型层。
  return match[1].replace(/\s+/g, ' ').trim()
}

function entryLink(entry) {
  const match = /<link[^>]*href="([^"]+)"[^>]*>/i.exec(entry)
  return match ? match[1] : ''
}

function parseAtom(xml) {
  const entries = xml.match(/<entry[\s\S]*?<\/entry>/gi) ?? []
  return entries.map((entry) => {
    const id = tagValue(entry, 'id')
    const published = Date.parse(tagValue(entry, 'published'))
    return {
      id: id || entryLink(entry),
      source: SOURCE_ID,
      title: tagValue(entry, 'title'),
      url: entryLink(entry) || id,
      publishedAt: Number.isFinite(published) ? published : 0,
      points: 0,
      comments: 0,
      summary: tagValue(entry, 'summary')
    }
  })
}

module.exports = {
  id: SOURCE_ID,
  enabled: (config) => config.includeArxiv !== false,
  /**
   * @param {{ http:{fetchText:(url:string)=>Promise<{status:number,body:string}>} }} ports
   */
  async fetch(ports) {
    const response = await ports.http.fetchText(FEED_URL)
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`arXiv 返回 HTTP ${response.status}`)
    }
    return parseAtom(response.body)
  }
}
