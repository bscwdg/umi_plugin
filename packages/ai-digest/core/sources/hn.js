// packages/ai-digest/core/sources/hn.js —— Hacker News（Algolia）数据源
//
// 可替换 SourcePort：新数据源照这个形状 { id, enabled, async fetch(ctx) } 注册即可，
// digest 编排不需要改。域名白名单写在中立 manifest，用户配置里不出现 URL。

'use strict'

const SOURCE_ID = 'hn'
const BASE_URL = 'https://hn.algolia.com/api/v1/search'
const QUERIES = ['AI', 'LLM']

function buildUrl(query, nowMs) {
  const since = Math.floor((nowMs - 24 * 3600 * 1000) / 1000)
  const params = new URLSearchParams({
    query,
    tags: 'story',
    numericFilters: `created_at_i>${since}`,
    hitsPerPage: '50'
  })
  return `${BASE_URL}?${params.toString()}`
}

function mapHit(hit) {
  return {
    id: String(hit.objectID),
    source: SOURCE_ID,
    title: hit.title,
    // Algolia 的 url 可能为空（Ask HN 类），回退到 HN 讨论页，保证条目仍有可点链接
    url: hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`,
    publishedAt: Number(hit.created_at_i) * 1000,
    points: hit.points ?? 0,
    comments: hit.num_comments ?? 0,
    summary: hit.story_text ?? ''
  }
}

module.exports = {
  id: SOURCE_ID,
  enabled: (config) => config.includeHN !== false,
  /**
   * 两条查询（AI/LLM）按 objectID 去重；单条查询失败不拖垮另一条。
   * @param {{ http:{fetchText:(url:string)=>Promise<{status:number,body:string}>}, clock:{now:()=>number} }} ports
   */
  async fetch(ports) {
    const nowMs = ports.clock.now()
    const seen = new Set()
    const items = []
    for (const query of QUERIES) {
      const response = await ports.http.fetchText(buildUrl(query, nowMs))
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`HN 查询 ${query} 返回 HTTP ${response.status}`)
      }
      let payload
      try {
        payload = JSON.parse(response.body)
      } catch {
        throw new Error(`HN 查询 ${query} 响应不是合法 JSON`)
      }
      for (const hit of payload.hits ?? []) {
        if (!hit || seen.has(hit.objectID)) continue
        seen.add(hit.objectID)
        items.push(mapHit(hit))
      }
    }
    return items
  }
}
