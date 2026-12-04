# Umi Plugin

> 一套源码，两个插件宿主：**Umi Claw**（Electron AI 工作台）与 **DeepSeek Harness**（DSH，Cordis 插件化 Agent Harness）。
> 状态：早期仓库（2026-11-15 起）。**当前只有文档，脚手架随首个插件落地（README/AGENTS 里的 `npm run build` / `pack:umi` / `npm test` 等命令尚不可执行）**。

---

## 这是什么

`umi_plugin` 是一个**跨宿主插件集合**：**同一份源码/同一个插件项目**，产出两个独立发布物——Umi Claw 的签名 `.umi-plugin` 与 DSH 可安装的 Cordis bundle。

为什么值得这么做：

- **Umi Claw** 的第三方插件是「受控第三方」：签名包、self-TOFU、`utilityProcess` 隔离、权限默认拒绝、无第三方 UI，用户价值靠「后台任务 + 系统通知 + 设置页」承载；
- **DSH** 的插件是「进程内可信代码」：npm 包 + `cordis.patch.yml`，Host 插件 `apply(ctx, config)`，可贡献工具/提示词/UI slot，也能以配置 bundle 接入 MCP；
- 两者能力模型不同，但**领域逻辑高度可复用**。把核心逻辑写成宿主无关的纯 JS，两边各写一层薄适配，就能避免「同一功能写两遍、行为慢慢漂移」。

本仓库的硬约束：**共享核心不得 import 任何宿主 API**；宿主适配层只经各自 `ctx`；两份清单元数据由脚本锁一致。详细规范见 [AGENTS.md](AGENTS.md)。

---

## 双宿主对照

| 维度 | Umi Claw（5.x） | DeepSeek Harness（DSH） |
| --- | --- | --- |
| 插件格式 | `.umi-plugin` zip：`plugin.json` + `main.js` + `SIGNATURE` | npm 包 + `cordis.patch.yml`（bundle） |
| 入口 | `main.js`（CJS，`activate(ctx)` / `deactivate()`） | `index.js`（`dist/dsh`，`type: module`）：`export function apply(ctx, config)`；可选 `client.js` |
| 运行位置 | Electron `utilityProcess`（单插件单进程） | 宿主进程内（Host 插件，**不受工作区沙箱约束**）；UI 在浏览器 Client |
| 信任模型 | 签名 + TOFU + 权限 broker；默认拒绝 | 进程内可信；安装/启用由插件管理器控制 |
| 能拿到什么 | `ctx` allowlist：db / kv / config / secrets / notifications / openclaw / registerIpc / jobs / onDispose | Cordis `ctx` 服务、工具/提示词注入、agent 生命周期、UI slots、locale、主题 token |
| 不能做什么 | 第三方 UI/路由、宿主路径、任意 fs/子进程/渠道、MCP | —（但仍须遵守宿主 API、主题、国际化与审批规则） |
| 安装方式 | 插件管理页选择 `.umi-plugin` → 验签 → TOFU → 安装 → 授权 → 启用 | 插件管理页「添加插件」（包名 / Git / 压缩包 / 本地目录）或 `plugin_manager install_bundle` |
| 隔离承诺 | 故障/权限收敛，**不是安全沙箱**；网络不承诺强隔离 | 无隔离承诺（等价于宿主代码）；安装需用户审批 |

---

## 宿主契约（Umi Claw，本地快照）

Umi Claw 侧的插件契约在宿主仓库 `umi-claw`，本仓库留了一份只读快照，写 Umi 适配层时先看这里：

- [docs/umi-claw/PLUGIN-API.md](docs/umi-claw/PLUGIN-API.md)——插件 API 契约：manifest / `ctx` / 权限 / 包格式 / 校验点
- [docs/umi-claw/PLUGIN-DEV-GUIDE.md](docs/umi-claw/PLUGIN-DEV-GUIDE.md)——自签自用插件开发规范：构建 / 打包 / 签名 / 安装 / 验收
- 快照来源（源 commit、日期、sha256）与更新步骤见 [docs/umi-claw/README.md](docs/umi-claw/README.md)。

**冲突以宿主仓库为准**；宿主规范变更后先同步快照，再按快照改适配层。

---

## 架构：一份 core，两个适配壳，两套发布物

> 调研结论很直接：可共享的是「领域逻辑 / SKILL.md / MCP / OpenAI 兼容网关 / 配置 schema 源」；必须分叉的是「包格式、入口与生命周期、能力访问、工具注册、UI、权限与签名、存储、版本线」。**不要把同一个包同时塞进两个宿主**，也不要把一边的假设带进另一边。

```text
packages/<id>/
├── contracts/
│   ├── plugin.manifest.json   # 中立真源：id/name/version/hosts/capabilities/configSchema/contributes
│   ├── tools.json             # 可共享的工具 schema（DSH tool / MCP tools/list 同源）
│   └── hosts.json             # 能力名词表（config/kv/secrets/model/notify/tools/jobs/ui/network…）
├── core/                      # host-free：领域逻辑 + HostPorts 接口，不 import 任何宿主
├── skill/                     # SKILL.md + scripts/ + references/（双宿主直接复用）
├── mcp-server/                # 可选：stdio MCP server（工具层单一实现）
├── gateway/                   # 可选：本地 OpenAI 兼容网关（provider 类插件）
├── adapters/
│   ├── umi/                   # Umi Claw 壳：main.js + activate(ctx) + 9 项能力 → HostPorts
│   └── dsh/                   # DSH 壳：index.js(apply) + client.js（cordis.patch.yml 由 tools 生成）
├── tools/                     # 生成器：contracts → dist/umi/plugin.json、dist/dsh/{package.json,patch}
├── test/                      # fake HostPorts 单测 + 两宿主契约测试
└── README.md
```

构建产物（不入库）：

```text
dist/umi/    # plugin.json + main.js + core → 打包成 dist/umi/<id>-<version>.umi-plugin（签名）
dist/dsh/    # package.json + cordis.patch.yml + index.js + client.js + locale/icon + core → npm pack / install_bundle
```

- **core 只依赖注入的 `HostPorts`**：不 import `electron`、`@deepseek-ai/*` 的运行时值，也不 import `@umi/plugin-sdk` 的值；两个 adapter 负责把宿主能力翻译成 HostPorts，缺能力就降级关掉对应 feature，而不是抛错。
- **中立 manifest 生成两份清单**：`contracts/plugin.manifest.json` 是唯一真源，`tools/` 产出 Umi `plugin.json` 与 DSH `package.json` / `cordis.patch.yml`；**禁止手写两份清单**（必然漂移）。
- **DSH 包必须带 `exports`**：`exports` 至少覆盖 `.`、`./locale/*.json`、`./icon`；有 UI 时加 `./client` 并在 `dsh.client` 声明 `platform`/`inject`/`immediately`，否则 client 半身加载不到。`cordis.patch.yml` 是生成物（不是作者手写模板）。
- **配置 schema 需要映射**：JSON Schema 子集是 Umi `configSchema` 与文档/权限的契约源；DSH 的 `Config` 是 **Schemastery**，由生成器显式映射（不是直接同源）；密钥字段标 `x-secret`，分别落 `ctx.secrets` / DSH credentials，不进普通 config。
- **共享层优先**：SKILL.md、MCP server、OpenAI 兼容网关、工作流/prompt 定义、测试 fixtures 都可两边复用；工具实现只写一遍，注册各写一遍。
- **分叉层明确**：包格式、`activate(ctx)` vs `apply(ctx)`、能力访问、工具/命令注册、UI（DSH client vs Umi headless）、签名/信任、存储/通知、版本线。
- **skill-first**：调研里反复出现“插件带 skill”的交付形态（genui / modlens / approval-llm）。双宿主的第一交付可以先只出 `skill/`（不需要任何宿主 API），验证有价值后再加两个 adapter。
- **第一版零运行时依赖**：core/adapters 不引入 npm 依赖；构建脚本只做复制与清单生成，需要 TS/JSX 时再用 esbuild 产出对应壳的产物。

---

## 能力映射（写插件前先看）

| 能力 | Umi Claw 写法 | DSH 写法 |
| --- | --- | --- |
| 模型调用 | `ctx.services.openclaw.chat/stream`（会话键强制 `conv:plugin:<id>:*`） | 通过 Cordis 服务/agent 扩展点；先 `cordis_inspect_query` 查 Service |
| 定时任务 | `ctx.jobs.every/timeout`（返回取消函数） | 宿主 timer/调度服务；或按宿主事件驱动（`turn/end` 等） |
| 通知 | `ctx.services.notifications.show({ title, body })` | 无统一系统通知；用 UI slot/会话提示/宿主事件表达 |
| 本地持久化 | `ctx.services.kv` / `ctx.services.db`（参数化 CRUD） | 用 inspection 找到的宿主存储服务；不要自建旁路文件 |
| 配置 | `configSchema` + 宿主设置页；子进程拿到启动时快照（改配置由宿主重启生效） | 插件 `Config` + `cordis.patch.yml` 的 `config` 层；`Config.listConfigs` 可查 |
| 用户可见 UI | 默认无 UI（通知 + 设置页）；自签插件可选 `ui/index.js` 同页 UI（`uiTrust=allowed`，全信任） | ✅ `client.js` 注册 slot（React、主题 token、locale） |
| 手动触发 | `registerIpc('run', ...)` 注册方法 `run`；宿主管理页「运行一次」经 `plugin:isolated:invoke` 调用（`plugin:<id>:<method>` 只用于官方 in-process 插件） | 注册 agent 工具 / 命令 / UI 动作 |
| 工具（模型可调用） | ❌ 第三方 v1 **无模型可调用工具贡献面**；工具只能由宿主/官方插件提供（MCP/http 后续受控开放） | `ctx.tools.register(defineTool)`（受限 JSON Schema 参数 + 结构化输出） |
| 技能（SKILL.md） | OpenClaw 技能目录（宿主同步）；第三方插件 v1 无技能贡献面 | `skill/` + `SKILL.md` 随 bundle，或 `skills add` |
| 外部集成 | ❌ v1 无 http/dialog/MCP | ✅ MCP 配置 bundle（`@deepseek-ai/dsh-mcp-client`）、shell/网络服务 |

**结论**：首批插件按「**skill-first → core + 两壳**」推进。先只出 `skill/`（SKILL.md + 脚本），不依赖任何宿主 API 就能验证价值；有效果后再加 Umi 壳（config / jobs / openclaw / notifications / kv / db / secrets）与 DSH 壳（config / tools / skills / client）。UI、MCP、外部网络等宿主专属能力留给后续插件。

---

## 安装与使用

> 当前仓库只有文档；以下命令依赖尚未落地的脚手架，先按“契约”阅读，脚手架随首个插件实现。Umi 侧打包还依赖 umi-claw 源码里的 CLI（见下）。

### 装到 Umi Claw（5.0+）

```powershell
# 0) 位置与目录（UMI_CLAW_ROOT 指向 umi-claw 源码；$pluginRoot 是本仓库）
$claw = $env:UMI_CLAW_ROOT
$pluginRoot = (Get-Location).Path
New-Item -ItemType Directory -Force "$pluginRoot\data\keys", "$pluginRoot\release" | Out-Null

# 1) 从 contracts 生成 dist/umi（脚手架落地后）
npm run build -- --host umi

# 2) 必须 cd 到 umi-claw 并给绝对路径：CLI 的 resolve('data/tmp')、resolve('electron/main/services/pluginPackage.ts')
#    都按 process.cwd() 解析，--source/--out/--key-file 也必须绝对（否则会落到 umi-claw 的 dist/release）
Push-Location $claw
try {
  node scripts/umi-plugin.mjs keygen --out "$pluginRoot\data\keys\dev-key.json"
  node scripts/umi-plugin.mjs pack `
    --source "$pluginRoot\dist\umi" --out "$pluginRoot\release\<id>-<version>.umi-plugin" `
    --key-file "$pluginRoot\data\keys\dev-key.json" --include-public-key
  node scripts/umi-plugin.mjs verify --file "$pluginRoot\release\<id>-<version>.umi-plugin" --allow-self-signed
} finally { Pop-Location }

# 3) 宿主：插件管理 → 第三方插件 → 选择安装包 → 核对指纹并勾选 TOFU → 安装
# 4) 授权（manifest 申请的服务）→ 启用 → 「运行一次」验证
```

- 自签包首次安装会展示指纹并要求确认（TOFU）；同 keyId 换指纹或换 keyId 会被拒绝。
- 未授权时服务调用返回 `PLUGIN_PERMISSION_DENIED`，插件必须降级提示。
- 卸载默认保留数据（`keepData=true`）；`keepData=false` 删除第三方 `plugin-data/<id>/`。「删除全部数据」是否覆盖第三方数据根当前**未实现**（PLAN-5.0 已登记为待补），不要对外承诺。
- 已知限制：含空格的数据目录 / Windows 用户名下，第三方隔离插件会以 `PLUGIN_PERMISSION_CONFIG_INVALID` 拒绝启动（NODE_OPTIONS 无法表达含空格路径）。

### 装到 DeepSeek Harness（DSH）

```powershell
# 从 contracts 生成 dist/dsh（package.json + cordis.patch.yml + index.js + locale/icon + core）
npm run build -- --host dsh

# 本地目录（开发期推荐）；spec 也支持 npm 包名 / Git 地址 / .tgz
dsh plugin --profile web add <绝对路径>\dist\dsh

# 检查 patch 层是否进入组合（应出现该包对应的层）
dsh --profile web --dump-config

# 卸载
dsh plugin --profile web remove <包名>
```

- **UI**：插件页 → 添加插件 → 输入包名 / Git 地址 / 压缩包 / 本地目录 → 安装 → 在 bundle 详情里启用行（或只启用某一行）。
- **Agent 工具**：`plugin_manager` 的 `install_bundle`（`target` 为包目录/包名），或使用插件市场索引。
- 安装/启停由插件管理器写入 profile 的 `package.json` 与 `cordis.patch.yml`；**不要手改这两个文件**。启停通常秒级生效（文件编辑可能 ~2s），替换已安装包需要重启加载新模块。
- **启动失败不是全有或全无**：Required 行或根配置/profile patch 失败才终止启动；普通（optional）插件行 import/apply/配置失败只记 warning 并跳过（`skippedBundles`/`warnings`）。排障先停用可疑 bundle；profile 起不来可用 `dsh rescue --from-default-profile <name>` 恢复。
- `engines.dsh` 声明支持的 DSH 版本线；**安装期会拒绝**不满足范围的 bundle，**启动期跳过并禁用**不兼容 bundle（不是整进程拒绝）。git 源码安装可能触发 `prepare`，pnpm 默认拦截构建脚本，用户显式 `allowBuilds` 等于允许该包代码在安装时执行且不在任何沙箱内——优先发预构建 npm / Release `.tgz`。
- 开发期也可以不打包：`dsh web --patch ./cordis.patch.yml`（patch 里插件行用绝对路径），但正式分发仍走 bundle。

---

## 安全与隐私

- **Umi Claw**：签名包 + TOFU + 权限 broker + `NODE_OPTIONS` 文件权限 + 显式 env 白名单；但它是「受控第三方」而非安全沙箱——网络不承诺强隔离，`_linkedBinding` 有残余风险。不要对外称「沙箱」。
- **DSH**：插件是进程内可信代码；安装/启用由用户审批，工具调用受宿主权限/审批机制约束。不要把 Umi Claw 的隔离假设当作 DSH 的安全边界。
- **通用**：密钥/token 永不写入配置、补丁、日志、README 示例或导出包；示例配置只放占位符。
- 插件默认最小权限；新增权限必须让用户显式重新授权（Umi Claw 升级只收窄）。

---

## 仓库结构

```text
umi_plugin/                  # 当前只有文档；以下为规划结构（随首个插件落地）
├── README.md
├── AGENTS.md               # 本仓库唯一的开发/协作规范（写代码前必读）
├── package.json            # 仓库级脚本（规划）
├── scripts/                # check / test / pack（规划）
├── packages/               # 每个插件一个包（一份 core + 两个壳 + 两套产物，规划）
├── test/                   # 仓库级一致性契约（规划）
└── docs/                   # 跨插件规范与调研；docs/umi-claw/ 为宿主契约快照（不新增计划文档，先问）
```

---

## 开发

```powershell
npm run check     # 中立 manifest → 两套清单一致性 / 双宿主入口 / patch / locale / icon / 包格式
npm test          # core 单测 + 宿主契约测试
```

> 仓库当前只有文档；以上脚本随首个插件一起落地，落地前不可执行。规则、目录、验收边界见 [AGENTS.md](AGENTS.md)。

---

## 插件列表

| 插件 | 宿主 | 能力 | 状态 |
| --- | --- | --- | --- |
| —— | —— | 首个插件规划中 | 🚧 |

首个插件选型原则：**skill-first**（先出 `skill/` 验证价值），再补两个壳；能力组合要两边都能承载（配置 → 定时/事件 → 模型调用 → 本地状态 → 用户可见反馈），并作为后续插件的参考实现。

---

## 路线图

1. **脚手架**：`npm run check` / `npm test` / `pack:umi`（`pack:umi` 封装 build+签名，规划），先把双宿主契约与 CI 立起来。
2. **首个插件**：先出 `skill/`（SKILL.md + 脚本）验证价值，再补 Umi 壳与 DSH 壳，作为双宿主参考样例。
3. **DSH 专属能力**：UI slot 插件（主题 token + locale）、MCP 配置 bundle、工具/提示词贡献。
4. **分发**：Umi Claw 签名包（官方/伙伴密钥由发布流水线注入）；DSH 插件市场索引。
5. **兼容与退役**：N/N-1、弃用窗口、发布清单与回归矩阵。

---

## 生态调研（2026-11，DeepSeek Harness）

> 目的：决定本仓库的插件形态与首批插件。方法：读 DSH 官方开发文档（`docs/user/develop/*`、`docs/user/guide/plugin-market.md`）+ **两组分别完成、交叉去重**的调研：第一组 17 个插件仓库、第二组 18 个插件仓库 + 1 个纯 MCP server 参照（两组均逐个读 README/manifest，并集 20+ 个可装插件，含 monorepo 子插件）+ 目录/索引交叉验证。
> 反例：6 个「目录仓库」里 3 个只是索引（不产出可装 bundle）；导购站线索中 8 个候选仓库在 GitHub 404——不能按列表描述写结论，必须逐条打 README。
> 口径：样本按**能力缝**挑，**不按 star 抽样**；24 个插件的表里不记 star。2026-11-16 单独补了一次高 star 快照，见本节末「高 star 快照」。

### 插件往哪条缝插（DSH 没有“插件类型”枚举）

| 类型 | 挂载点 | 代表 |
| --- | --- | --- |
| Tool | `ctx.tools.register`（JSON-Schema 子集 + 结构化输出） | engram 23 个工具、team-conductor 9 个工具、proactive |
| Skill | `SKILL.md` + front matter + 目录 rank 分层 | alibaba-java-guidelines（rank 600）、game-studio 37 技能 |
| MCP | patch 插一行 `@deepseek-ai/dsh-mcp-client` | context7、GitHub MCP、灵枢 stdio |
| UI | `client.js` + 命名 slot（conversation/sidebar/settings/toolview…） | open-app（5 个 slot）、spotlight、namecards、dsh-git |
| Orchestration | subagents / agent preset / `systemPrompt` 段 / guard | team-conductor、proactive、game-studio |
| Provider | `ctx.llm` / `ctx.web` / `sessionTitle` 等 seam | subscriptions、free-search、session-title-template |
| Market / Index | bundle + format-1 JSON 索引（只索引，不背书） | dsh-market、ai-plugins、awesome 目录 |

### 20+ 插件特性（README 实证，节选）

| # | 插件 | 类型 | 核心特性（README 摘要） |
| --- | --- | --- | --- |
| 1 | [dsh-market](https://github.com/dsh-market/dsh-market) | Market + UI | 浏览/搜索 10,000+ 社区目录；一键安装/热启停（写 `disabled` 行）；JSON/WebDAV/Gist 备份恢复；bundle 栈诊断与加载顺序调整 |
| 2 | [灵枢 LINGSHU](https://github.com/FuRongJun-1999/dsh-memory) | MCP + UI | 对话沉淀为 Markdown 认知图；零 LLM 的确定性裁决（记/取/写）；读/写/裁三层权限；Rust 检索内核，stdio MCP 多宿主共用 |
| 3 | [agent-vision-toolkit](https://github.com/Anionex/agent-vision-toolkit) | Skill + CLI | `glance/ground/detect/crop/trace` 五个 CLI + vision-skills 工作流（长截图 OCR、UI 还原、GUI 操作） |
| 4 | [modlens](https://github.com/liustack/modlens) | 视觉桥（Tool + 路由） | 粘贴图片→结构化 JSON 证据（OCR/版面/实体关系）；6 个视觉 provider + 本地 CLI 复用 + failover，回退不静默 |
| 5 | [dsh-engram](https://github.com/kenz1117/dsh-engram) | 记忆（Tool + UI） | 用户库/项目库双层分库；FTS5 + 向量 RRF + 关系边召回；证据门强制“有 ref 才准答”；SM-2 复习；侧栏九视图 |
| 6 | [open-app](https://github.com/2nd1st/dsh-plugin-open-app) | UI + MCP | 每个 app 一个侧栏容器 + 独立 workspace；增量占用 5 个官方 slot，不 shadow 官方组件；普通会话里的工具卡片变成运行中的 app |
| 7 | [subscriptions](https://github.com/V1ki/dsh-plugin-subscriptions) | LLM Provider | 把 ChatGPT/Claude/Grok/Copilot/Antigravity 订阅当 provider（OAuth，无 API key）；用量窗口；附带 web/x 搜索与图/视频生成工具 |
| 8 | [proactive](https://github.com/john-walks-slow/dsh-proactive) | 调度/编排 | `once/every/cron/file` 四种闹钟 + jitter；静默门禁（空闲阈值/安静时段/日预算）；唤醒 `resume/fork/new`；无内容时折叠成墓碑 |
| 9 | [team-conductor](https://github.com/LittleAlety/dsh-team-conductor) | Agent Team | 9 个工具（团队总览/成员/容量/消息/任务板）；kernel/conductor/session 三种委派引擎；settings.section + toolview 卡片 |
| 10 | [game-studio-presets](https://github.com/highho/dsh-game-studio-presets) | 预设 + 技能包 | 11 套按阶段切的 agent 预设；37 个技能按 6 个桶部署，每个预设只挂自己的桶 |
| 11 | [litingyes/dsh-plugins](https://github.com/litingyes/dsh-plugins) | MCP / UI / Tool | `dsh-context7` 一行 MCP；`dsh-git` 分支/提交树/rebase；`dsh-director` 故事板；`dsh-github` MCP + 写操作审批 |
| 12 | [RedHeartSecretMan/dsh-plugins](https://github.com/RedHeartSecretMan/dsh-plugins) | Provider | 可配模板的会话标题 provider；按所选模型能力路由视频输入（原生/故事板/发送前失败） |
| 13 | [ai-plugins](https://github.com/511659192/ai-plugins) | Index + UI + Skill | format-1 静态索引；拖拽文件夹注册工作区；内嵌 Java 规范技能；正文宽度三档 |
| 14 | [dsh-find-plugin](https://github.com/awesome-dsh-plugin/dsh-find-plugin) | Tool（生态检索） | `find_dsh_plugin` 按 GitHub topic 搜索 + star 重排 + 可直接执行的安装命令；凭据提额、403/429 降级、磁盘缓存 |
| 15 | [spotlight](https://github.com/0xsline/dsh-spotlight) | UI（命令面板） | `Ctrl+K` 模糊匹配 slash 命令/最近会话/UI 动作/插件设置；贡献 `/spotlight` 到原生 slash 菜单而非第二套注册表 |
| 16 | [plugin-namecards](https://github.com/3Tiga3/dsh-plugin-namecards) | UI（展示层） | 换图标/中文名/说明、收藏与排序；**只包装 `pluginManager.listBundles()` 返回值**，不改插件文件、不写配置 |
| 17 | [chrome-suite](https://github.com/Ln1m/dsh-chrome-suite) | UI | 会话头重启按钮；空闲 3 天会话归档成 zip；钱包（余额/本会话消耗/峰谷价） |
| 18 | [dsh-context](https://github.com/bowenliang123/dsh-context) | 上下文 | 跨会话上下文洞察页（Token/成本图表、热力图、组成环图）；Context/Fleet 标签页；右侧栏面板；`/context` 命令 |
| 19 | [dsh-genui](https://github.com/omdsh-dev/dsh-genui) | UI（渲染） | 把回复渲染成安全可交互组件（可排序表格、音视频播放器、可拖函数图），由严格 schema 守卫 |
| 20 | [dsh-free-search](https://github.com/DDDMUC/dsh-free-search) | Search Provider | 免 DeepSeek 官方 key 的多引擎搜索 provider；网页设置页切换引擎、一键测试、自动回退 |
| 21 | [dsh-wallpaper-engine](https://github.com/elysia395/dsh-wallpaper-engine) | UI/主题 | 把本机 Wallpaper Engine 的场景/Web/视频壁纸带进界面，配液态玻璃/字体/吉祥物预设；不注册工具、不增 token |
| 22 | [dsh-model-router](https://github.com/Alice-Marx/dsh-model-router) | 路由/工作区 | 任务→可审阅执行计划，选择模型或原生 CLI 工具；Bot 工作区支持多 Bot 委派、私有文件与远程电脑 |
| 23 | [dsh-vision-router](https://github.com/ysr666/dsh-vision-router) | 视觉路由 | 保留原聊天模型，点 `👁 Vision` 后粘贴图片自动路由到视觉后端；内置免 key 云端回退（注意：**图片可能发往第三方云，需评估数据出境**） |
| 24 | [dsh-cost-meter](https://github.com/Han-1413141/dsh-cost-meter) | 计费 | 按会话/模型/调用统计成本与 token；余额/订阅配额/预算同屏；多供应商定价、峰谷价与告警（**补充核实：不在两组报告正文**） |

> 另还有 `dsh-im`（9 通道 IM：飞书/微信/钉钉/企微/QQ/Slack/Telegram/Discord/WhatsApp，**无 Matrix**）、`dsh-TUI`（终端 UI）、`DSH-Spicy`（本机生图/生视频，**成人向 NSFW 内容**）等类型，说明生态已覆盖“终端、IM、本地媒体”多种入口。

### 跨宿主互操作：三层共享、多类分叉（细分见下表）

> 来自第二组 18 个插件仓库 + 1 个纯 MCP server 的对照。结论：**可以双宿主，但不要追求同一个包/同一个二进制**。

| 层 | 结论 |
| --- | --- |
| **可共享** | `SKILL.md` 技能层（唯一“零宿主 API”的交付形态）、MCP server（工具层总线）、OpenAI 兼容 API（provider 边界）、JSON Schema 配置源、prompt/工作流数据、测试 fixtures |
| **必须分叉** | 包格式/manifest、入口与生命周期（`activate(ctx)` vs `apply(ctx)`）、能力访问（Umi 9 项 ctx vs Cordis 面）、工具/命令注册、UI（client 半身 vs headless）、权限/签名/信任、存储/通知、版本线 |

由此得到 8 条落地建议：

1. **先做 skill-only 版本**：`SKILL.md` + `scripts/` + `references/`，不需要任何宿主 API；验证价值后再加两个壳（genui / modlens / approval-llm 都是这种交付形态）。
2. **工具只写一遍 MCP server**：DSH 用 `@deepseek-ai/dsh-mcp-client` 或 `dsh-mcp-manager`；Umi 走 OpenClaw `mcp.servers`，后续版本若要支持“插件自带 MCP”，应新增受控的 `mcp.registerServer`，不要开放 `child_process`。
3. **Provider 类统一为本地 OpenAI 兼容网关**：`/v1/models` + `/v1/chat/completions`，把鉴权/重试/fallback/usage 收敛在网关；两端只配 `baseURL/key/model`，不把业务逻辑写进宿主类型。
4. **中立 manifest 生成两套清单**：`contracts/plugin.manifest.json` → Umi `plugin.json` / DSH `package.json` + patch；手写两份必然漂移。
5. **HostPorts + 能力探测**：core 只依赖注入接口；缺能力时降级关掉对应 feature，而不是抛错。
6. **UI 明确分叉**：DSH 做富客户端（client 半身 + 命名 slot），Umi 只做设置页/无头；共享 view-model 与 HTTP/SSE 数据，不共享组件。
7. **权限/签名分叉、能力词表统一**：Umi 走 Ed25519 + keyring/TOFU，DSH 走 npm/GitHub/tarball + 版本 pin + **工具/审批沙箱**（插件代码本身不在沙箱内）；两套信任链不要交叉复用。
8. **按宿主线独立发版**：DSH 0.x minor 之间经常不兼容（社区插件有逐版本 pin 矩阵），Umi 走 `apiVersion` + `engines.host`；每条宿主线独立 artifact 与兼容表。

### 生态给我们的 8 条结论

1. **两半结构是默认形态**：Host 半管数据/工具/路由，浏览器半管 UI；两半生命周期不同（Host 改动要重启，Client 通常刷新页面）。本仓库的 DSH 适配层要按这个结构预留 `client.js`。
2. **注册即 disposer**：DSH 的框架在卸载时自动逆序撤销 `ctx` 上的注册；插件作者不需要写“擦屁股”代码，只需为自建资源用 `ctx.effect()` 返回清理。建议 Umi Claw SDK 也补 `ctx.effect()` 薄封装（宿主改造，登记到 Umi Claw 侧）。
3. **seam / provider / consumer 三层**：能力先定义抽象缝，插件注册 provider；多 provider 靠 rank/order/显式选择，插件可以“只加入候选、不抢占”。
4. **工具面要窄**：参数用受限 JSON Schema + `additionalProperties: false`，输出用结构化文档；**“装上 ≠ 会用”**——context7 实测 5,527 次工具调用里只占 0.33%，需要同时提供“何时该用”的引导与使用率观测。
5. **技能即文件**：`SKILL.md` + front matter，按目录 rank 分层（项目级 < 用户级 < 打包级）；打包技能走 provider，不改用户目录。
6. **MCP 是“配置一行”**：接入 MCP server 只需 patch 插一行 `mcp-client`，工具自动命名 `mcp__<server>__<tool>`；插件自己起 daemon 反而是少数派。
7. **本地优先 + 可导出**：数据落宿主数据根（SQLite/JSON 自管），对外导出 Markdown/JSON；召回内容要包协议标签防提示注入，入库前脱敏。
8. **分发即供应链分级**：npm 预构建 > Release `.tgz` > git 源码（后者要 `prepare`，pnpm 默认拦截构建脚本；`allowBuilds` 等于允许代码在机器上执行且不在沙箱内）。市场只做索引，安装前必须展示来源，listing ≠ endorsement。

### 对 umi_plugin 的结论

1. **形态定死**：一个 host-free `core` + `contracts`（中立 manifest / JSON Schema / 能力词表）+ 两个薄适配壳 + 两套发布物；**不追求同一个包/同一个二进制**。
2. **skill-first**：首个交付先出 `skill/`（SKILL.md + 脚本），不依赖任何宿主 API；验证有价值后再补 Umi 壳（config/jobs/openclaw/notifications/kv/db/secrets）与 DSH 壳（config/tools/skills/client）。
3. **复用与分叉边界**：工具只写一遍 MCP server、provider 统一本地 OpenAI 兼容网关、配置 schema 由 JSON Schema 映射到两端；注册、UI、签名/权限、存储、版本线各写。
4. **HostPorts + 能力探测**：core 只依赖注入接口；缺能力降级关掉 feature，不把宿主类型/路径写进 core。
5. **分发分级**：Umi Claw 走签名 `.umi-plugin`；DSH 优先 npm/Release `.tgz` 预构建，git 源码安装需要 `allowBuilds`，不作为默认路径。
6. **兼容闸门**：Umi `engines.host` 在安装期拒绝不兼容；DSH `engines.dsh` 在**安装期拒绝**、**启动期跳过并禁用**不兼容 bundle；按宿主线独立发版（DSH 0.x minor 之间常不兼容，peerDeps 必须单实例）。
7. **安全边界不照抄**：Umi 保留 `utilityProcess` + `SIGNATURE` + 权限 broker；DSH 侧明确“进程内可信、工具审批不沙箱化插件代码”；两套信任链不交叉复用。
8. **UI 与 patch 层**：DSH 只给命名插槽 + 只读投影（学 namecards/spotlight），Umi 保持无第三方 UI；不把 profile + 多层 patch 搬进 Umi Claw，保持单一 `plugin.json` + 安装页展示来源/签名者/申请能力。
9. **数据与密钥**：本地优先、可导出、可版本化；密钥标 `x-secret`，分别落 `ctx.secrets` / DSH credentials，不进 patch、不进日志、不进普通 config。

**官方参考**：[DSH 仓库](https://github.com/deepseek-ai/deepseek-harness)（“Everything is a Plugin”）｜[《第一个插件》](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/index.zh.md)｜[《打包与安装插件》](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)｜[《插件索引》](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.zh.md)。

### 高 star 快照（2026-11-16 补充）

上面的样本是「按能力缝挑代表」，不是按热度抽样；写作时也没记录 star。补查一次高热仓库，避免读者把 24 个样本误读成「生态主流」。

**口径**：GitHub Search API，三条查询 `topic:dsh-plugin`、`dsh in:name`、`"deepseek harness" plugin in:description`，各按 star 降序取前 100、合并去重，再按名称/描述复核是否真是 DSH 插件/入口/发行版/索引。数字为 2026-11-16 抓取值，会漂移；下表为 ≥5,000 star 的节选（按 star 降序，未做质量筛选）。

| star | 仓库 | 本调研已收 | 形态 / 备注 |
| ---: | --- | :---: | --- |
| 75,553 | [Ebony-Vinyl/dsh-our-free-model](https://github.com/Ebony-Vinyl/dsh-our-free-model) | 未收 | Provider：免登录/免 key 接前沿模型；**额度来源与可持续性不可验证，按本仓库信任模型属高风险供应链** |
| 36,070 | [anywhere-labs/dsh-desktop](https://github.com/anywhere-labs/dsh-desktop) | 未收 | 桌面发行版（内置 dsh-market） |
| 24,766 | [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) | 部分 | 插件索引；正文仅在能力缝表提过「awesome 目录」；自述「不排名、不代表质量」 |
| 23,596 | [ccch1mneyyy/dsh-Go](https://github.com/ccch1mneyyy/dsh-Go) | 未收 | 手机本机运行 / 远程遥控入口 |
| 23,255 | [deepseek-ai/dsh-superagent-prototype](https://github.com/deepseek-ai/dsh-superagent-prototype) | 未收 | 官方 Agent 编排原型（非插件本体） |
| 19,111 | [dataelement/dsh-desktop](https://github.com/dataelement/dsh-desktop) | 未收 | 桌面发行版（内置 dsh-market） |
| 12,511 | [dsh-market](https://github.com/dsh-market/dsh-market) | ✅ #1 | Market + UI |
| 10,429 | [zhu1090093659/dsh-web](https://github.com/zhu1090093659/dsh-web) | 未收 | 插件聚合 / 分发入口 |
| 8,674 | [kingcharleslzy-ai/dsh-purge](https://github.com/kingcharleslzy-ai/dsh-purge) | 未收 | 社区维护版宿主（兼容 / 状态诊断 / 提示词管理 / 本机备份回滚） |
| 7,753 | [ccch1mneyyy/dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI) | 部分 | 终端 UI（正文仅一句带过） |
| 7,245 | [DeepSeek-Balance-Whale-Widget](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget) | 未收 | UI 挂件（账户余额） |
| 7,057 | [dsh-wallpaper-engine](https://github.com/elysia395/dsh-wallpaper-engine) | ✅ #21 | UI / 主题 |
| 7,029 | [dsh-routing-suite](https://github.com/yjh051108/dsh-routing-suite) | 未收 | 模型路由 / 协议标准 |
| 6,309 | [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) | 未收 | 桌宠 |
| 5,840 | [T-Auto/dsh-ops](https://github.com/T-Auto/dsh-ops) | 未收 | 底层操作工具（省 token / 提速） |
| 5,180 | [omdsh-dev/DSH-better-sidebar](https://github.com/omdsh-dev/DSH-better-sidebar) | 未收 | 侧边栏底座 / 三方页面注册 |
| 5,134 | [bowenliang123/dsh-context](https://github.com/bowenliang123/dsh-context) | ✅ #18 | 上下文洞察 |

> 3,000–5,000 区间还有 `dsh-infinite-gen-5`（4,296，描述里直接写「求 Star 收藏」）、`dsh-anchored-standard`（3,715）、`dsh-tauri/deepseek-harness-desktop`（3,634）、`DSH-APP/DSHA`（3,440）、`dsh-pet-indesktop`（3,283）、`dsh-deep-whale`（3,113），方向同样是入口 / 皮肤 / 发行版 / 预设。

**覆盖率**：上表 17 个 ≥5,000 star 的 DSH 插件/入口/发行版/索引里，本调研只完整覆盖 3 个（dsh-market、dsh-wallpaper-engine、dsh-context），另有 dsh-TUI 与 awesome 索引仅在正文提及；样本中其余较高的是 `dsh-genui`（1,004）与 `dsh-model-router`（961）。高 star 主要分布在 **provider/免费额度接入**、**入口与发行版**（桌面、手机、TUI、IM）、**UI 层**（主题、挂件、桌宠、侧边栏）、**路由/底层操作/宿主维护**、**索引聚合与官方编排原型**——这些方向本调研都只是点状覆盖。

两条必须带上的 caveat：

1. **star 榜不能当插件清单**：`topic:dsh-plugin` 命中 3 万+ 仓库，前排混入 `morluto/rea`（461k，逆向工程工具）、`open-design`（108k）、`archify`（97k）、`PicGo`（27k）等挂了标签但与 DSH 无关的项目。必须按名称/描述/manifest 逐条复核，star 只能当**曝光度**，不能当质量或安全排序。
2. **热度 ≠ 可借鉴/安全**：榜首是「无 key 免费用前沿模型」这类高风险 provider；同批抓取里还有描述直接写「求 Star 收藏」的仓库（4,296 star，未进上表）；awesome 索引自己也声明不排名、不背书。高热更说明「免 key 模型、入口、皮肤/挂件」是流量入口，不代表工程形态值得照抄。

**结论不变**：架构结论（host-free `core` + 两个薄壳 + 中立 manifest + skill-first）与热度无关。但要注意取舍：**若按热度选型，首个插件会落在 provider / 入口 / UI，与 skill-first 相反**——选型时把这条作为显式理由写进插件状态，不默认「热 = 该做」。

---

## License

MIT，与 Umi Claw 保持一致（见 [LICENSE](LICENSE)）。
