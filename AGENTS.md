# AGENTS.md —— umi_plugin 仓库统一 AI 规范

> 版本：v1（2026-11-15）｜适用分支：`main`
> 性质：**本仓库唯一的 AI/人类协作规范**。`README.md` 讲「是什么、怎么用」，本文件讲「怎么写、怎么验收」。
> 上位契约：宿主规范优先——Umi Claw 见其仓库 `AGENTS.md` 与本仓库 `docs/umi-claw/PLUGIN-API.md` / `docs/umi-claw/PLUGIN-DEV-GUIDE.md`（宿主 `doc/` 的只读快照，同步口径见 `docs/umi-claw/README.md`）；DeepSeek Harness（DSH）见其 `cordis-plugin-development` 技能与 `cordis-composition-reference`。本文件与宿主规范冲突时，**宿主规范优先**，并回来修本文件。
> 原则：每条规则写清「为什么」和「怎么校验」；**没有校验方法的条款不写进来**。

---

## 0. 一分钟上手

```powershell
# 仓库当前处于「只有文档」阶段：脚手架（package.json/scripts/packages）随第一个插件落地时补齐，
# 下文命令在脚手架落地前不可执行；README 同口径。
# 落定后的命令约定（实现时会同步本节为实测口径）：
npm run check       # 清单一致性 / 双宿主入口 / 包格式静态检查
npm test            # core 逻辑单测 + 两个宿主的契约测试
npm run pack:umi    # 封装 build + umi-claw pack/verify（规划；需要 UMI_CLAW_ROOT 指向 umi-claw 源码）
```

**开工前必读**：`README.md` → 本文件 → 目标插件的 `README.md` → 对应宿主规范。

---

## 1. 这是什么仓库

一套源码，两个插件宿主：

| 宿主 | 插件形态 | 运行方式 | 信任模型 |
| --- | --- | --- | --- |
| **Umi Claw**（Electron AI 工作台） | `.umi-plugin`（zip：`plugin.json` + `main.js` + `SIGNATURE`） | Electron `utilityProcess` 隔离进程；`ctx` allowlist | 受控/可审核第三方：签名 + TOFU + 权限 broker |
| **DeepSeek Harness**（DSH，Cordis 插件宿主） | npm 包 + `cordis.patch.yml` bundle | 宿主进程内（Host 插件，**不受工作区沙箱约束**），可选浏览器 `client.js` | 进程内可信代码；由插件管理器安装/启用；安装确认与工具审批不等于沙箱 |

**两个宿主不能混为一谈**：

- Umi Claw 的隔离假设（拿不到宿主路径、服务默认拒绝、无第三方 UI）不得带进 DSH 适配层；
- DSH 的进程内能力（`ctx` 服务、工具/提示词注入、UI slot）不得带进 `.umi-plugin` 入口；
- 共享逻辑只放 `core`，适配层各管各的，**不要用零散的 `if (isDsh)` 在 core 里分叉**。

---

## 2. 双宿主架构（本仓库最硬的部分）

### 2.1 一份 core，两个适配壳，两套发布物

每个插件是 `packages/<id>/` 一个包，但**产出两个独立发布物**——不要把一个包装进两个宿主：

```text
packages/<id>/
├── contracts/
│   ├── plugin.manifest.json  # 中立真源：id/name/version/hosts/capabilities/configSchema/contributes
│   ├── tools.json            # 工具 schema（DSH defineTool / MCP tools/list 同源）
│   └── hosts.json            # 能力词表
├── core/                     # host-free（CJS）：领域逻辑 + HostPorts 接口，零宿主依赖
├── skill/                    # SKILL.md + scripts/ + references/（双宿主直接复用）
├── mcp-server/               # 可选：stdio MCP server（工具层单一实现）
├── gateway/                  # 可选：本地 OpenAI 兼容网关（provider 类）
├── adapters/
│   ├── umi/                  # CJS：main.js + activate(ctx) + 9 项能力 → HostPorts
│   └── dsh/                  # ESM：index.js(apply) + client.js（cordis.patch.yml 由 tools 生成）
├── tools/                    # 生成器：contracts → dist/umi、dist/dsh
├── test/                     # fake HostPorts 单测 + 两宿主契约测试
└── README.md
```

构建产物（不入库）：

```text
dist/umi/   # plugin.json + main.js + core → 打包成 dist/umi/<id>-<version>.umi-plugin（签名）
dist/dsh/   # package.json(type module，含 exports/files/dsh.bundle.patch/dsh.client)
            # + index.js + client.js + cordis.patch.yml + locale/icon + core
            # → npm pack / install_bundle
```

约定与理由：

1. **`core` 只依赖注入的 `HostPorts`**：core 用 CJS 写、零宿主依赖、零运行时依赖；两个 adapter 负责把宿主能力翻译成 HostPorts，缺能力就降级关掉对应 feature，而不是抛错。
2. **中立 manifest 是唯一真源**：`contracts/plugin.manifest.json` 生成 Umi `plugin.json` 与 DSH `package.json` / `cordis.patch.yml`；**禁止手写两份清单**（必然漂移）。
3. **两个产物分开发布**：Umi 只装 `dist/umi`，DSH 只装 `dist/dsh`；不要把 DSH 的 `package.json`/`index.js` 混进 `.umi-plugin`，也不要把 `main.js` 混进 npm 包。
4. **四者 id 一致**：`contracts/plugin.manifest.json` 的 id = `plugin.json` 的 id = `cordis.patch.yml` 行 id = `package.json` name 后缀；方便用户和宿主在日志/清单里对上号。
5. **DSH 产物用官方形态**：`dist/dsh/package.json` 为 `type: module` + `main: index.js` + `dsh.bundle.patch` + 可选 `dsh.client`；`exports` 至少覆盖 `.`、`./locale/*.json`、`./icon`，有 UI 时加 `./client`（官方 client 半身靠 exports 解析，只有 `files` 不够）。Umi 产物为 `plugin.json` + CJS `main.js`。两边各按自己的规范，不互相迁就。
6. **配置 schema 要映射**：JSON Schema 子集是契约源；Umi 直接生成 `configSchema`，DSH 的 `Config` 是 **Schemastery**，由生成器显式映射（不能直接同源）；`x-secret` 字段走 secrets/credentials，不进普通 config。

### 2.2 适配层边界

**共用/禁止清单**：

| 位置 | 允许 | 禁止 |
| --- | --- | --- |
| `core/**` | 纯 JS、纯函数、显式传参、可单测 | `require('node:fs')`、`electron`、`@deepseek-ai/*`、`@umi/plugin-sdk` 的运行时值、宿主模块、`process.env`、输出密钥、网络、定时器 |
| `adapters/umi/**` | `ctx`（`registerIpc`/`jobs`/`services`/`logger`/`onDispose`） | `electron`、`electron/main/**`、其他 adapter 的代码、**未声明权限的 `node:fs`**、`node:child_process`（权限模型会拒）、直接读写数据目录 |
| `adapters/dsh/**` | Cordis `ctx` 服务、`ctx.effect`/`ctx.on`、`Config` | `require('@deepseek-ai/dsh-client-*')`（宿主 Client 包会变）、手改用户 profile 文件、把宿主路径发给模型 |
| `adapters/dsh/client.js` | React（模块表提供）、`ctx.slots.*`、`--dsw-alias-*` 主题 token、locale 服务 | 第二个 React、CDN/UMD、改 app root、`document.body` 追加节点、读别的插件 DOM、硬编码路由 |

**Umi Claw 侧硬规则**：

- 所有注册物返回 disposer 或登记 `onDispose`，停用由宿主 LIFO 清理；
- `registerIpc(method)` 只允许 `plugin:<id>:<method>` 语义；`method` 不含冒号/空白；手动触发统一用 `run`（宿主管理页「运行一次」约定）；
- 权限默认拒绝：`plugin.json` 的 `permissions.services` 只申请真正用到的服务；未授权时插件必须降级/提示，不能假设授权成功；
- Umi 侧第三方默认无 UI（通知 + configSchema 设置页 + 日志）；自签插件可选 `ui/` 同页 UI（宿主 `uiTrust=allowed` 后通过 `umi-plugin://` 加载，全信任，见宿主 `doc/ADR-插件同页UI全信任.md`）；DSH 侧仍走 `client.js`；
- 错误用 `code` 分支，禁止 `message.includes()`。

**DSH 侧硬规则**：

- `index.js`（`dist/dsh` 内，`type: module`）导出 `apply(ctx, config)`；`inject` 声明**所需**服务（Cordis 等待依赖就绪；可选注入是另一种形状）；注册资源一律 `ctx.effect`/`ctx.on` 并返回清理；
- 配置进 `Config`，用户通过 `cordis.patch.yml` 的 `config` 层修改；不要在代码里藏可调参数；
- 展示元信息必须齐：`locale` 的 `meta.title`/`meta.description` + 图标；缺失会落到默认插画/包名（属于交付缺陷）；
- UI 必须走 slot 注册，按宿主主题 token 与组件模式实现；不得 `require` 宿主 Client 包；
- 安装/启用/诊断以宿主 `plugin_manager` 结果为准，不以日志或进程列表自证。

---

## 3. 目录与归属

```text
umi_plugin/                  # 当前只有文档；以下为规划结构
├── README.md
├── AGENTS.md
├── package.json            # 仓库级（规划；private；scripts/devDependencies）
├── scripts/                # check / test / pack / 发布辅助（规划；零业务逻辑）
├── packages/               # 每个插件一个包（规划；一份 core + 两个壳 + 两套产物）
│   └── <id>/               # contracts/ core/ skill/ adapters/ tools/ test/
├── docs/                   # 仅放跨插件规范与调研（规划；不新增计划文档，先问）
└── test/                   # 仓库级契约测试（规划；跨包一致性）
```

- 插件 id：小写连字符（`^[a-z][a-z0-9-]*$`），禁止宿主保留字（`host`/`plugin`/`system`/`app`/`umi`）。
- 新增插件必须同时给出：`contracts/plugin.manifest.json`、`core/`、`skill/`（有交付时）、`adapters/umi/main.js`、`adapters/dsh/index.js`（+ 可选 `client.js`）、`tools/` 生成器、`README.md`、`test/`；`cordis.patch.yml` 是生成物，不作为作者交付文件。缺一个不算完成。
- **不入库**：`node_modules/`、`dist/`、`release/`、`*.umi-plugin`、`*.tgz`、签名私钥/`*.key.json`、`data/`、日志。
- 不手改生成物：`dist/` 与 `*.umi-plugin`/`*.tgz` 一律由 `tools/` 生成；两份宿主清单也由中立 manifest 生成。

---

## 4. 清单、版本与兼容

- Umi Claw（由中立 manifest 生成到 `dist/umi/plugin.json`）：必须带 `apiVersion`（当前 `1`）与 `engines.host`（如 `>=5.0.0 <6.0.0`）；`permissions` 形状按 `PLUGIN-API.md`，未知键 fail-closed。
- DSH（由中立 manifest 生成到 `dist/dsh/package.json`）：必须带 `dsh.bundle.patch`；建议声明 `dsh.manifestVersion: 1`、`engines.dsh`（SemVer）与 `engines.node`。官方发布文档明确：`engines.dsh`（优先）或锁步的 `@deepseek-ai/dsh-*` peer 范围不满足时，**安装期拒绝该 bundle、启动期跳过并禁用**（不是整进程拒绝）；没有 `engines.dsh` 时按 peer 检查。prerelease 线要给每条发布线显式锚点，否则会静默排除 `0.1.0-rc.x`。`dsh.manifestVersion` 目前只是声明，读取方不强制校验（以安装的 DSH 版本实测为准）。
- 版本：语义化版本；**以 `contracts/plugin.manifest.json` 为唯一真源**，生成的两份清单版本必须一致；不兼容的 API/配置变更升 major。
- 兼容承诺：至少 N/N-1 与 6 个月弃用窗口（与 Umi Claw `PLUGIN-API.md` 对齐）；DSH 侧以 `cordis_inspect_query` 与安装的 DSH 版本为准，不猜 API。
- 每个插件 `README.md` 必须写：支持的宿主、权限/契约要求、配置项、已知限制、验证方法。

---

## 5. 代码风格

以本仓库现状为准，不发明新风格：

| 项 | 规则 |
| --- | --- |
| 缩进 | 2 空格；续行 4 空格对齐 |
| 换行/编码 | LF；UTF-8 无 BOM |
| 引号 | 单引号 |
| 分号 | JS/TS 源码**不加行尾分号**；生成的 `client.js` 若由构建产出，可在文件头标注「生成物」并沿用模板风格 |
| 文件头 | 首行 `// <相对路径> —— <一句话职责>`，随后空注释行写**为什么** |
| 注释语言 | 中文，写「为什么」和踩过的坑，不写「这行在赋值」 |
| 类型 | 仅当引入 TS 时 `strict`；公共导出显式类型 |
| 依赖 | `core`/适配层零运行时依赖；devDependencies 只用于测试/构建 |
| 日志 | 不输出密钥、token、绝对用户路径；Umi Claw 日志带插件 id |

渲染/浏览器代码（`client.js`）额外要求：跟随 DSH 模板的模块格式；不得依赖未声明的 external；不得引入第二份 React。

---

## 6. 配置与数据

| 宿主 | 配置 | 数据 | 密钥 |
| --- | --- | --- | --- |
| Umi Claw | `configSchema`（JSON Schema 子集，见 `PLUGIN-API.md` §七）由宿主渲染；子进程拿到的是启动时快照，**改配置由宿主重启插件生效** | `ctx.services.kv` / `ctx.services.db`（参数化、表白名单） | `ctx.services.secrets`，命名空间 `plugin:<id>:*` |
| DSH | 插件 `Config`（Cordis schema）；用户写在 `cordis.patch.yml` 的 `config` | 通过 inspection 找到宿主的存储服务；不要自建旁路文件 | 走宿主 credentials/`!!js` 引用，**不把密钥写进 patch** |

通用：

- 数据写入要幂等、可重入；坏数据 fail-safe（保留旧值/备份，不静默清空）。
- 配置文件/状态文件必须可版本化（`schemaVersion`），迁移失败不丢用户数据。
- 删除数据是显式操作；卸载默认保留数据（Umi Claw 语义）。

---

## 7. 测试与验收：先写断言，再写实现

### 7.1 硬性

- `core/**` 的纯逻辑：`node --test` 单测，**零 npm 依赖**（只 `node:` 内置 + 仓库测试库）；用 fake `HostPorts` 注入，不 mock 被测逻辑。
- 每个插件必须有**宿主契约测试**：
  - Umi Claw：fake `ctx`（记录 `registerIpc`/`jobs`/`services` 调用）→ 断言权限最小、`run` 可触发、失败降级、dispose 清理，且能力只走 `HostPorts`；
  - DSH：静态契约 + 行为契约——`node --check` 入口语法、生成的 `package.json`/exports/`files` 完整、`cordis.patch.yml` 行 id/name 可解析、locale/icon 存在、`client.js` 不 import 宿主 Client 包；能起 DSH 的环境再补真实挂载验证。
- **打包契约**：Umi `.umi-plugin` 的 pack/verify 必须过（复用 umi-claw `scripts/umi-plugin.mjs`，源目录为 `dist/umi`）；DSH 包必须在 `dist/dsh` 的 `files` 覆盖全部运行时文件。
- **生成物契约**：`tools/` 生成的 `dist/umi/plugin.json` 与 `dist/dsh/package.json` 必须与中立 manifest 一致（id/version/configSchema/hosts），且两份产物不互相包含对方的入口文件。
- 新测试脚本必须注册进仓库级 `npm test`（或 CI），否则等于没写。
- 改断言 = 改契约：单独提交并说明「原断言错在哪」。

### 7.2 运行口径

```powershell
npm run check     # 静态一致性：中立 manifest → 两份清单、双入口、patch/locale/icon、包格式
npm test          # core 单测 + 宿主契约测试
# node --check 一次只检查一个文件（多传参只查第一个），逐文件跑：
Get-ChildItem dist/dsh/index.js, dist/umi/main.js, dist/dsh/client.js -ErrorAction SilentlyContinue |
  ForEach-Object { node --check $_.FullName }
```

Umi Claw 侧真机安装/隔离/权限的完整验收仍在 umi-claw 仓库跑（`test/plugin-install.e2e.mjs` 等）；本仓库只保证包契约与插件逻辑，不重复宿主验收。

---

## 8. 打包与发布

### 8.1 Umi Claw（`.umi-plugin`）

```powershell
# 0) 位置与目录（UMI_CLAW_ROOT 指向 umi-claw 源码；$pluginRoot 是本仓库）
$claw = $env:UMI_CLAW_ROOT
$pluginRoot = (Get-Location).Path
New-Item -ItemType Directory -Force "$pluginRoot\data\keys", "$pluginRoot\release" | Out-Null

# 1) 从 contracts 生成 dist/umi（plugin.json + main.js + core）
npm run build -- --host umi

# 2) 到 umi-claw 里跑 CLI：它的 resolve() 依赖 cwd；--source/--out/--key-file 必须绝对路径
Push-Location $claw
try {
  node scripts/umi-plugin.mjs keygen --out "$pluginRoot\data\keys\dev-key.json"
  node scripts/umi-plugin.mjs pack `
    --source "$pluginRoot\dist\umi" --out "$pluginRoot\release\<id>-<version>.umi-plugin" `
    --key-file "$pluginRoot\data\keys\dev-key.json" --include-public-key
  node scripts/umi-plugin.mjs verify --file "$pluginRoot\release\<id>-<version>.umi-plugin" --allow-self-signed
} finally { Pop-Location }
```

- 源目录是 `dist/umi`，`release/` 是打包输出：`plugin.json`、`main.js`、`core/**` 会一起进包；`.umi-plugin` 里的文件集由签名精确覆盖。**不要把 `dist/dsh` 或 `adapters/dsh` 混进来。**
- `npm run pack:umi`（规划）封装上面的 build+keygen+pack+verify；手工命令仅用于排障。
- 私钥只在 `data/keys/`（已忽略），**永不入库、不进包、不进日志**。
- 发布物：签名包 + 整包 `sha256`（CLI 只输出 per-file sha256，整包用 `Get-FileHash`/`sha256` 另算）+ 变更说明；首次安装走 self-TOFU，官方/伙伴签名需发布流水线密钥。

### 8.2 DSH（npm 包 / 本地目录）

```powershell
# 1) 从 contracts 生成 dist/dsh（package.json + cordis.patch.yml + index.js + locale/icon + core）
npm run build -- --host dsh
# 2) 开发期本地目录安装；发布时 npm pack dist/dsh 或挂 Release .tgz
dsh plugin --profile web add <绝对路径>\dist\dsh
# 3) 确认 patch 层进入组合
dsh --profile web --dump-config
# 4) 卸载
dsh plugin --profile web remove <包名>
```

- `dist/dsh/package.json` 的 `files` 必须覆盖：`index.js`、`cordis.patch.yml`、`client.js`（如有）、`locale/*.json`、`icon.svg`、`core/**`（被入口 import 的都要）；`exports` 至少覆盖 `.`、`./locale/*.json`、`./icon`，有 UI 时加 `./client` 并声明 `dsh.client`。**不要把 `main.js`/`plugin.json` 混进 npm 包**；
- **不要手改用户 profile 的 `package.json` / `cordis.patch.yml`**：安装、启用、停用由插件管理器或 `plugin_manager` 写入；启停秒级生效（文件编辑可能 ~2s），替换已安装包需要重启加载新模块（HMR 不保证）；
- **启动失败不是全有或全无**：Required 行或根配置/profile patch 失败才终止启动；普通（optional）插件行 import/apply/配置失败只记 warning 并跳过（`skippedBundles`/`warnings`）；排障先停可疑 bundle，profile 起不来用 `dsh rescue --from-default-profile <name>`；
- 分发按供应链分级：npm 预构建 > Release `.tgz` > git 源码。git 源码安装会触发 `prepare`，pnpm 默认拦截构建脚本，用户显式 `allowBuilds` 等于允许该包代码在安装时执行且不在任何沙箱内——默认走预构建，不把 git 源码安装作为推荐路径；
- 发布物：npm 包（或 Release `.tgz`，源目录 `dist/dsh`）+ 兼容的 DSH 版本范围 + 图标/本地化元信息。

---

## 9. 提交规范

```text
<type>(<scope>): <中文描述，说清改了什么 + 为什么>
```

- type：`feat` / `fix` / `perf` / `refactor` / `test` / `docs` / `chore`；scope 用插件 id 或 `repo` / `hosts`。
- 一次提交只做一件事；**搬家/重命名与逻辑改动绝不混在一起**。
- 不提交产物（`dist/`、`*.umi-plugin`、`node_modules/`）、密钥、签名私钥。
- 提交信息写可验收事实（命令/断言/宿主行为），不写「修复一些问题」。
- **每个 commit 前必须有独立对抗审查**（§11.6）。

---

## 10. 禁止清单（违反即回退）

1. 把宿主 API/路径/环境变量混进 `core/**`，或反向从宿主 import 本仓库内部实现。
2. Umi Claw 侧访问未在 `permissions` 声明的服务，或未声明权限的 `fs`、`child_process`、`electron`。
3. Umi Claw 第三方入口声明宿主 pages/routes/slot（A 例外：自签插件可在 `plugin.json` 声明 `ui`，入口 `ui/index.js` 导出 `mount(container, ctx)`；IPC 仍只有 `plugin:<id>:*`）。
4. DSH `client.js` require 宿主 Client 包、改 app root、向 `document.body` 追加节点、读其他插件 DOM。
5. 手改 `.umi-plugin`、生成的 `dist/`、用户 profile 的 `package.json`/`cordis.patch.yml`（安装/启停必须经插件管理器）。
6. 提交签名私钥、`.umi-plugin`、`node_modules/`、`dist/`、日志、截图。
7. 把密钥/token 写进 `config`/`cordis.patch.yml`/日志/README 示例。
8. Umi Claw 侧用 `message.includes()` 判断错误（用 `code`）；用 `window.confirm/alert`（用宿主 `ConfirmDialog`）。
9. 全仓格式化式提交（会淹没真实改动）。
10. 未经确认新增计划/规范文档，或绕过宿主契约自造 API。
11. 手写两份宿主清单（`plugin.json` / `package.json`）或把两个发布物混装：一律由 `contracts/` + `tools/` 生成，分别输出到 `dist/umi` 与 `dist/dsh`。

---

## 11. 给 AI 的额外约束

1. **先读再改**：改任一插件前，先读它的 `README.md`、中立 manifest 与生成的两份清单、宿主规范与对应测试。断言就是改动边界。
2. **不猜宿主 API**：Umi Claw 以 `PLUGIN-API.md`/源码为准；DSH 以 `cordis_inspect_query`（Service/Event/Config/Slots）与已安装包的 `lib/types` 为准。查不到就停，不要编。
3. **不动无关代码**：修 A 不顺手改 B 的格式/命名/注释。
4. **别把「能跑」当「完成」**：`npm test` 绿不等于宿主验收；Umi Claw 的真机安装/隔离在 umi-claw 仓库跑，DSH 的安装/槽位以真实挂载为准。
5. **不确定就停**：涉及宿主契约/权限/签名的改动，先回报再动。
6. **对抗审查（硬规则）**：
   - 每个 commit 前：执行者自测 → 派独立子代理**找反例**（路径漏改、断言被改松、边界越界、双宿主漂移、文档数字与实测不一致）→ 逐条三态处置（属实已修/前提不成立附证据）→ 通过才提交；提交体写明审查结论。
   - 每个工作包收尾：两次互不可见的独立检查（事实核对 + 对抗复核），结论入档。
   - 子代理只读：不提交、不改文件、不跑写操作。
7. **不新增文档**：新计划/新规范先问；`docs/` 只放跨插件约定与调研。

---

## 12. 自检（交付前跑一遍）

```powershell
npm run check
npm test
# Umi Claw 包（需要 UMI_CLAW_ROOT）
node "$env:UMI_CLAW_ROOT/scripts/umi-plugin.mjs" verify --file release/<id>-<version>.umi-plugin --allow-self-signed
# DSH 包静态检查（node --check 一次只查一个文件，逐文件跑）
Get-ChildItem dist/dsh/index.js, dist/umi/main.js, dist/dsh/client.js -ErrorAction SilentlyContinue |
  ForEach-Object { node --check $_.FullName }
```

人工检查：

- [ ] 中立 manifest 与生成的两份清单（`dist/umi/plugin.json`、`dist/dsh/package.json`）的 id/name/version/configSchema 一致
- [ ] `cordis.patch.yml` 行 id/name 与包名一致；`files` 与 `exports`（含 `./client`）覆盖全部运行时文件
- [ ] `locale`/`icon` 齐全；`client.js` 只用主题 token、无宿主 Client 包 import
- [ ] 两份产物没有互相混装（`.umi-plugin` 无 DSH 入口，npm 包无 `main.js`）
- [ ] 没有密钥/私钥/产物/日志入库；`git status` 干净
- [ ] 每个 commit 有对抗审查记录

---

## 13. 参考

- Umi Claw 插件契约：本仓库 `docs/umi-claw/PLUGIN-API.md` + `docs/umi-claw/PLUGIN-DEV-GUIDE.md`（宿主快照，同步口径见 `docs/umi-claw/README.md`）；上游 `umi-claw/doc/PLUGIN-API.md`、`umi-claw/doc/PLAN-5.0-EXTENSIBILITY.md`、`umi-claw/AGENTS.md`
- DSH 官方文档：<https://github.com/deepseek-ai/deepseek-harness>（“Everything is a Plugin”、MIT、Developer Preview、可能存在破坏性变更）；开发教程 `docs/user/develop/basic/{index,publish,tool,config}.zh.md`；插件索引 `docs/user/guide/plugin-market.zh.md`
- DSH 插件开发技能：`cordis-plugin-development`（Host / UI / MCP bundle / practices / verification）、`cordis-composition-reference`（patch 方言与可安装包清单）、`dsh-package-manifest`（`dsh` 字段）
- DSH 安装：Plugin Manager（`@deepseek-ai/dsh-plugin-manager` / `dsh-client-ui-plugin-manager`）、`plugin_manager` 工具、`dsh plugin --profile <p> add|remove`
- 生态调研摘要（20+ 插件、7 类能力缝、8 条生态结论 + 9 条落地结论、跨宿主共享/分叉矩阵）：见 `README.md` 的「生态调研」一节
