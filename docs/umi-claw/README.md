# 宿主契约快照（Umi Claw）

> 本目录保存 `umi-claw`（claw-desktop）仓库里与插件开发直接相关的契约文档的**只读快照**，供本仓库写 Umi Claw 适配层时查阅。真源在宿主仓库：**冲突以宿主为准**，这里不承载自己的规则。

## 来源

| 项 | 值 |
| --- | --- |
| 宿主仓库 | <https://github.com/bscwdg/umi-claw>（本地工作区 `D:\work2026\files\claw-desktop`） |
| 源 commit | `583d91b4e0b218a1b60f08037bcfec5859b10185`（2026-12-04） |
| 同步日期 | 2026-12-04 |
| 同步范围 | `doc/PLUGIN-API.md`、`doc/PLUGIN-DEV-GUIDE.md` |

| 快照文件 | 上游 | 源文件 sha256 | 说明 |
| --- | --- | --- | --- |
| [PLUGIN-API.md](PLUGIN-API.md) | `doc/PLUGIN-API.md` | `BF72018C94B2CCA871AD6C28C57F8EFF6643CE57DBDC27B3F0CE9C875336340B` | 插件 API 契约：manifest / 生命周期 / `ctx` / 权限 / 包格式 / 校验点 |
| [PLUGIN-DEV-GUIDE.md](PLUGIN-DEV-GUIDE.md) | `doc/PLUGIN-DEV-GUIDE.md` | `D22614F886FBFE5969D18BE1750DFE10C7B6405C7A929A570862FD91FBA5463D` | 自签自用插件开发规范：构建 / 打包 / 签名 / 安装 / 验收 |

## 没同步什么

- **`doc/PLAN-5.0-EXTENSIBILITY.md` 不复制**：宿主架构/扩展性计划，随施工频繁变动；快照里对它的引用已改为源 commit 的固定链接（`https://github.com/bscwdg/umi-claw/blob/583d91b4…/doc/PLAN-5.0-EXTENSIBILITY.md`）。
- **宿主 `AGENTS.md` 不复制**：本仓库有自己的 [AGENTS.md](../../AGENTS.md)，只在上位契约一节点名引用。
- **代码/模板/脚本不复制**（`scripts/umi-plugin.mjs`、`templates/plugin` 等）：打包/验签命令必须在宿主仓库根目录执行，见 `PLUGIN-DEV-GUIDE.md` §9。

## 冲突与更新

- 快照与上游冲突 → **以宿主仓库为准**；回来改本仓库文档并重新同步。
- 宿主契约变了但快照还没同步 → 提交信息里注明「宿主契约已变更，快照待同步」，**不要按旧快照写适配层**。
- 更新步骤（在指向目标 commit 的 claw-desktop 工作区执行）：

```powershell
$claw = 'D:\work2026\files\claw-desktop'   # 指到目标 commit 的工作区
$dst  = 'D:\work2026\files\umi_plugin\docs\umi-claw'
Copy-Item "$claw\doc\PLUGIN-API.md", "$claw\doc\PLUGIN-DEV-GUIDE.md" $dst -Force
# 然后手工重做三件事：
#   1) 两个文件头补「同步快照」横幅（源 commit / 日期）
#   2) 正文里指向 PLAN-5.0-EXTENSIBILITY.md 的链接换成新 commit 的固定链接
#   3) 回写本页的 commit、日期与 sha256（Get-FileHash <src> -Algorithm SHA256）
```
