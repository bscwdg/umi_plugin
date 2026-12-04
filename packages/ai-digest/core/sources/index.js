// packages/ai-digest/core/sources/index.js —— SourcePort 注册表
//
// 这套架构最有说服力的地方：第二个插件/第二个数据源只改 sources/ 与这里，
// digest 编排、打分、提示词完全不动。

'use strict'

const hn = require('./hn')
const arxiv = require('./arxiv')

/** 固定顺序即抓取顺序；新增数据源往这里追加即可 */
const REGISTRY = [hn, arxiv]

function enabledSources(config) {
  return REGISTRY.filter((source) => source.enabled(config))
}

module.exports = { REGISTRY, enabledSources }
