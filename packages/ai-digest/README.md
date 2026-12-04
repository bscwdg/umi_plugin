# 每日 AI 简报（ai-digest）

每天抓取 Hacker News（Algolia）与 arXiv 的公开 AI 资讯，归一化打分后生成中文 Markdown
简报：Umi Claw 侧可定时推送系统通知并持久化归档，DeepSeek Harness（DSH）侧以两个
agent 工具按需生成或读取。一份 host-free `core/`，两个薄适配壳，零运行时依赖。

## 支持的宿主与发布物

| 宿主 | 形态 | 入口 | 能力边界（v0.1） |
| --- | --- | --- | --- |
| Umi Claw `>=5.0.0 <6.0.0` | 自签 `.umi-plugin`（zip） | `dist/umi/main.js`（CJS，`activate(ctx)`） | 定时调度、db/kv 持久化、系统通知、openclaw 模型摘要、手动 IPC |
| DSH `>=0.2.1-rc.1 <0.3.0`，Node `>=20` | npm bundle（`type: module`） | `dist/dsh/index.js`（ESM，`apply(ctx, config)`） | 两个 `ctx.tools` 工具、内存存储、规则版清单；无定时、无 UI、无模型接入 |

两个发布物分别由 `tools/generate.js` 从 `contracts/` 单一真源生成，禁止手写或互相混装；
`dist/` 不入库。

## 配置项

中立 manifest 的 `configSchema` 只允许顶层标量，`additionalProperties: false`：

| 字段 | 类型 | 默认 | 约束与说明 |
| --- | --- | --- | --- |
| `time` | string | `"08:30"` | Asia/Shanghai 的 `HH:mm`，英文逗号分隔多时刻，如 `08:30,12:30,19:30`；非法值整体回落默认并告警 |
| `maxItems` | integer | `5` | 3-8，超出区间回落默认 |
| `includeHN` | boolean | `true` | 关闭后不抓 Hacker News |
| `includeArxiv` | boolean | `true` | 关闭后不抓 arXiv |
| `style` | string | `"brief"` | 仅 `brief` / `detailed` |

Umi Claw 第三方不申请 config 服务，宿主按 `configSchema` 渲染设置页并注入只读快照，
改配置需重启插件生效；DSH 侧配置写在 `cordis.patch.yml` 的 `config` 层。

## 权限与契约要求

Umi Claw（见 `contracts/plugin.manifest.json`，最小申请）：

- 服务：`db`、`kv`、`notifications`、`http`、`openclaw`，与 capabilities/inject 一一对应；
  未授权的服务缺失时降级（如无 http 明确报权限错误，不造假数据）。
- HTTP 域名白名单写死：`hn.algolia.com`、`export.arxiv.org`，用户配置里不出现 URL。
- IPC 通道只有 `plugin:ai-digest:run` / `plugin:ai-digest:latest` / `plugin:ai-digest:history`。
- Umi 侧插件页面在 `ui/`：宿主 `uiTrust=allowed` 后通过 `umi-plugin://` 在详情弹窗内加载（全信任同页 UI，见宿主 ADR）；DSH 产物不包含 `ui/`。

DSH（见 `contracts/hosts.json` 与 `contracts/tools.json`）：

- `inject: ["tools"]`，注册 `ai_digest_run`（可选 `force: boolean`）与 `ai_digest_latest`；
  参数与输出均 `additionalProperties: false`，输出配 `render` 文本视图。
- 不 import 任何 `@deepseek-ai/*` 宿主包，工具按 dsh-tools 注册器接受的纯对象契约手写；
  适配壳按各工具 output schema 白名单塑形，未声明字段不外泄。
- `engines.dsh` 不满足时宿主安装期拒绝、启动期跳过该 bundle，不影响其它插件。

## 降级语义

| 失败点 | 行为 |
| --- | --- |
| 某个数据源失败 | 另一源继续，状态标 `degraded`，原因进 `warnings` |
| 全部源失败 | 优先返回最近一次简报并标 `reusedLatest`；无历史则 `AI_DIGEST_SOURCES_UNAVAILABLE` 错误信封 |
| 模型失败/未接入 | 规则版「标题 + Markdown 链接」清单，标 `degraded`，链接全部保留 |
| 写库失败 | 仍然推送结果，记 warning，存储逐级降到内存 |
| 未授权 http | `PLUGIN_PERMISSION_DENIED` 明确报错，不静默降级成假数据 |

任何异常都在 core 收口成 `{ ok: false, error: { code, message } }`，不抛到宿主进程。

## 已知限制（v0.1）

- DSH 侧仅进程内内存存储，重启后历史丢失；无定时调度、无 client UI、不接宿主模型，
  因此输出恒为规则版 `degraded` 清单。持久化与定时在后续版本评估。
- `time` 只支持离散时刻列表，不支持「开始时间-结束时间-固定间隔」模式。
- 不做渠道发送、MCP server、多语言、用户自定义域名；数据源固定为 HN 与 arXiv。
- Umi Claw 真机安装/隔离/权限的完整 e2e 在 umi-claw 仓库验收，本仓库只保证包契约与逻辑。

## 验证方法

```powershell
# 仓库根目录，Node >= 20，零 npm 运行时依赖
npm run check       # 契约一致性 / core 纯净度 / 双宿主生成物不混装
npm test            # 生成 dist 后跑全部 node:test（已固定跨文件并发=1，避免 dist 读写竞争）

# 语法检查一次只传一个文件
Get-ChildItem dist/dsh/index.js, dist/umi/main.js, skill/scripts/digest.mjs |
  ForEach-Object { node --check $_.FullName }

# skill 离线脚本（不联网，夹具在 test/fixtures）
node skill/scripts/digest.mjs --fixture test/fixtures

# Umi 打包验签（需要 UMI_CLAW_ROOT 指向 umi-claw 源码）
$env:UMI_CLAW_ROOT = 'D:\work2026\files\claw-desktop'
npm run pack:umi

# DSH 真机安装与组合配置核对
dsh plugin --profile <name> add (Get-Location)\dist\dsh
dsh --profile <name> --dump-config
```

## 验收记录（2026-12-04，Asia/Shanghai）

环境：Node v24.14.0；Windows + PowerShell；DSH 安装版 dsh-tools 0.2.1-rc.3、Cordis 4.0.5。

- `npm test`：110/110 通过（core 73、生成物契约 6、Umi fake ctx 20、DSH 契约/行为 8、
  skill 3）；`npm run check` 通过。新增 history IPC、运行历史表（每次生成一行）、存储恢复与
  Umi 插件页面（ui/）。
- DSH 注册器实证：用 asar 内真实 `assertSupportedJsonSchema` 与 `validateJsonSchemaValue`
  校验 dist 适配壳，注册期 schema、成功/降级/拒权三类返回值与 render 形状全部通过。
- DSH 真机：`dsh plugin --profile ai-digest-verify add ...\dist\dsh` 经插件管理器安装成功，
  `--dump-config` 组合树出现 `id: ai-digest` / `name: '@local/ai-digest'` patch 行；
  另用真实 Cordis + 真实 ToolRuntime 从 profile 安装位置挂载 bundle，两个工具进入注册表，
  经注册表定义离线调用返回 5 条规则版简报并通过 output schema 强校验。验收后已用
  `dsh plugin remove` 移除（`~/.dsh/profiles/ai-digest-verify` 仅剩空 profile 脚手架）。
- Umi 打包：`npm run pack:umi` 生成 `release/ai-digest-0.2.2.umi-plugin`，verify `ok: true`，
  Ed25519 自签 keyId `self-725f5efcbf041b23`（与上一切片同一把钥，TOFU 不变）。
  整包字节数与 sha256 随每次构建变化，以交付说明和 `release/` 实测为准，不在此处固化。
- Umi 运行时证据（切片②）：宿主真实 `createChildRuntime` 下 init/activate/invoke/deactivate
  三场景通过；本切片未改动 Umi 侧源码与 core，重新打包内容等价。
- 密钥、`dist/`、`release/`、`.tmp/` 均不入库；提交后 `git status` 干净。
