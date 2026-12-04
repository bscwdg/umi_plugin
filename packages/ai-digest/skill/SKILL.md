---
name: ai-digest
description: 生成或读取「每日 AI 简报」。需要汇总 Hacker News 与 arXiv 当天 AI 资讯、输出带链接的中文 Markdown 清单时使用；只读取历史不触发抓取时用 latest。
---

# 每日 AI 简报（ai-digest）

## 何时使用

- 用户要求「今天的 AI 资讯 / AI 简报 / AI 圈值得看的内容」时，调用 `ai_digest_run`。
- 用户问「上次那份简报 / 最近一次简报」时，先调用 `ai_digest_latest`，不要重复抓取。
- 同一天重复请求默认幂等：`ai_digest_run` 直接返回当天已有结果；用户明确要求刷新时传 `force: true`。

## 工具

| 工具 | 作用 | 参数 |
| --- | --- | --- |
| `ai_digest_run` | 抓取 HN（Algolia AI/LLM 两条查询）与 arXiv（cs.AI/cs.LG/cs.CL），归一化打分后输出中文 Markdown | `force`（boolean，可选） |
| `ai_digest_latest` | 读取最近一次简报，不发起网络请求 | 无 |

返回值是结构化对象：`ok`、`date`（Asia/Shanghai 日期）、`status`（`ok`/`degraded`/`empty`）、
`itemCount`、`markdown`、`warnings`、可选 `error` 与 `reusedLatest`。模型可见的文本渲染由宿主的
`output.render` 产出，程序化调用请读结构化字段，不要解析 Markdown。

## 降级语义（必须如实转述，不要粉饰）

- `status: "degraded"`：部分数据源失败或模型不可用，清单仍可信，`warnings` 写明原因。
- `ok: false` 且 `error.code` 为 `PLUGIN_PERMISSION_DENIED`：缺少网络授权，提示用户去插件管理授权，不要编造资讯。
- `error.code` 为 `AI_DIGEST_SOURCES_UNAVAILABLE`：全部数据源不可用且无历史；可稍后重试。
- 带 `reusedLatest: true` 时，内容是上一次简报的复用，必须说明「数据源暂不可用，以下为最近一次结果」。

## 离线脚本

`skill/scripts/digest.mjs` 不依赖宿主即可运行，零第三方依赖（Node >= 20）：

```bash
# 离线（cwd 为 packages/ai-digest）：读取 test/fixtures 下三个夹具，不发任何网络请求
node skill/scripts/digest.mjs --fixture test/fixtures

# 在线：真实抓取（受网络环境影响），--force 忽略当天缓存
node skill/scripts/digest.mjs --force
```

成功时 Markdown 写到 stdout；失败时错误码与信息写到 stderr 并以非零码退出。
脚本与插件共用同一份 `core/`，规则版清单、去重、打分口径完全一致。
