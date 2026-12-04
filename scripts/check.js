// scripts/check.js —— 仓库静态门禁：契约一致性 / core 纯净度 / 生成物不混装
//
// 为什么不用 npm 依赖：AGENTS §7 要求零依赖可跑，node: 内置足够完成
// JSON 校验、源码扫描与 dist 产物比对。任何一项失败都以非零码退出。

'use strict'

const { execFileSync } = require('node:child_process')
const { existsSync, readFileSync, readdirSync, statSync } = require('node:fs')
const { join, relative } = require('node:path')

const repoRoot = join(__dirname, '..')
const pkgRoot = join(repoRoot, 'packages', 'ai-digest')
const failures = []

function fail(message) {
  failures.push(message)
}

function assert(condition, message) {
  if (!condition) fail(message)
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function walk(dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

const manifest = readJson(join(pkgRoot, 'contracts', 'plugin.manifest.json'))
const hosts = readJson(join(pkgRoot, 'contracts', 'hosts.json'))
const toolsContract = readJson(join(pkgRoot, 'contracts', 'tools.json'))

// 1. manifest 基础形状与 id 保留字
assert(/^[a-z][a-z0-9-]*$/.test(manifest.id), 'manifest.id 不符合小写连字符规则')
assert(!['host', 'plugin', 'system', 'app', 'umi'].includes(manifest.id), 'manifest.id 命中宿主保留字')
assert(manifest.apiVersion === 1, 'manifest.apiVersion 必须为 1')
assert(Array.isArray(manifest.hosts) && manifest.hosts.includes('umi') && manifest.hosts.includes('dsh'), 'manifest.hosts 必须同时含 umi/dsh')

// 2. 能力 / inject / permissions 三者对应（PLUGIN-API §二合并校验）
const serviceMap = hosts.umi.capabilityServiceMap
const mappedServices = manifest.capabilities
  .filter((capability) => !hosts.umi.surfaceCapabilities.includes(capability))
  .map((capability) => serviceMap[capability])
assert(mappedServices.every(Boolean), '存在无法映射到服务的 capability')
for (const service of mappedServices) {
  assert(manifest.permissions.services.includes(service), `permissions.services 缺少 ${service}`)
  assert(manifest.inject.includes(service), `inject 缺少 ${service}`)
}
assert(manifest.inject.includes('host'), 'inject 必须含 host（插件上下文）')
assert(
  JSON.stringify([...manifest.permissions.services].sort()) === JSON.stringify([...mappedServices].sort()),
  'permissions.services 与 capability 映射服务不一致'
)
assert(
  JSON.stringify(manifest.permissions.http.slice().sort()) === JSON.stringify(hosts.umi.httpDomains.slice().sort()),
  'permissions.http 与 hosts.umi.httpDomains 漂移'
)

// 3. configSchema：仅顶层标量、additionalProperties:false、五个约定字段
const schema = manifest.configSchema
assert(schema.type === 'object' && schema.additionalProperties === false, 'configSchema 必须是 object 且 additionalProperties:false')
const expectedProps = ['time', 'maxItems', 'includeHN', 'includeArxiv', 'style']
assert(JSON.stringify(Object.keys(schema.properties).sort()) === JSON.stringify([...expectedProps].sort()), 'configSchema 字段集合与任务书 §4 不一致')
for (const [key, prop] of Object.entries(schema.properties)) {
  assert(!['object', 'array'].includes(prop.type), `configSchema.${key} 必须是顶层标量`)
}
assert(schema.properties.maxItems.minimum === 3 && schema.properties.maxItems.maximum === 8, 'maxItems 约束必须是 3-8')

// 4. DSH 工具契约：参数禁额外键、输出 schema 为 object 根、命名避开保留名
for (const tool of toolsContract.tools) {
  assert(/^[a-z][a-z0-9_]*$/.test(tool.name), `工具名 ${tool.name} 不是 snake_case`)
  assert(tool.name !== 'run_code', 'run_code 是 DSH 保留工具名')
  assert(tool.parameters.type === 'object' && tool.parameters.additionalProperties === false, `${tool.name} 参数必须 additionalProperties:false`)
  assert(tool.output.schema.type === 'object', `${tool.name} 输出 schema 必须以 object 为根`)
}

// 5. core 纯净度：零定时器 / 零宿主依赖 / 零环境变量，require 只允许相对路径
const forbiddenCore = [
  { pattern: /setTimeout|setInterval|setImmediate/g, label: '定时器（应下沉到端口）' },
  { pattern: /require\(['"]node:\/?(fs|child_process|net|tls|http|https)['"]\)/g, label: 'node I/O 内置模块' },
  { pattern: /require\(['"](electron|@umi|@deepseek-ai)/g, label: '宿主模块依赖' },
  { pattern: /process\.env/g, label: 'process.env 读取' }
]
for (const file of walk(join(pkgRoot, 'core'))) {
  if (!file.endsWith('.js')) continue
  const source = readFileSync(file, 'utf8')
  for (const rule of forbiddenCore) {
    if (rule.pattern.test(source)) fail(`core/${relative(pkgRoot, file)} 含禁用内容：${rule.label}`)
    rule.pattern.lastIndex = 0
  }
  for (const match of source.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
    assert(match[1].startsWith('.'), `core/${relative(pkgRoot, file)} 存在非相对 require：${match[1]}`)
  }
  const firstLine = source.split('\n')[0]
  assert(/^\/\/ packages\/ai-digest\/.+\.js —— .+/.test(firstLine), `core/${relative(pkgRoot, file)} 缺少规范文件头`)
}

// 6. 迁移只允许 CREATE TABLE/INDEX（注释与空行剥离后逐条检查）
const sql = readFileSync(join(pkgRoot, 'migrations', '001-digest.sql'), 'utf8')
const statements = sql
  .split('\n')
  .filter((line) => line.trim() && !line.trim().startsWith('--'))
  .join('\n')
  .split(';')
  .map((statement) => statement.trim())
  .filter(Boolean)
for (const statement of statements) {
  assert(/^CREATE\s+(TABLE|INDEX)(\s+IF\s+NOT\s+EXISTS)?/i.test(statement), `迁移含非 CREATE 语句：${statement.slice(0, 40)}`)
}

// 7. 生成物：重新生成后比对双宿主清单一致性与互不混装
try {
  execFileSync(process.execPath, [join(pkgRoot, 'tools', 'generate.js')], { cwd: repoRoot, stdio: 'pipe' })
} catch (error) {
  fail(`生成器执行失败：${String(error.stderr ?? error.message).split('\n')[0]}`)
}
const distUmi = join(pkgRoot, 'dist', 'umi')
const distDsh = join(pkgRoot, 'dist', 'dsh')
const generatedPlugin = readJson(join(distUmi, 'plugin.json'))
assert(generatedPlugin.id === manifest.id, 'dist/umi/plugin.json id 漂移')
assert(generatedPlugin.version === manifest.version, 'dist/umi/plugin.json version 漂移')
assert(
  JSON.stringify(generatedPlugin.configSchema) === JSON.stringify(manifest.configSchema),
  'dist/umi/plugin.json configSchema 与中立 manifest 不一致'
)
assert(generatedPlugin.engines.host === manifest.engines.host, 'dist/umi engines.host 漂移')

const generatedPackage = readJson(join(distDsh, 'package.json'))
assert(generatedPackage.name === hosts.dsh.packageName, 'dist/dsh 包名漂移')
assert(generatedPackage.version === manifest.version, 'dist/dsh version 漂移')
assert(generatedPackage.type === 'module' && generatedPackage.main === 'index.js', 'DSH 包必须是 ESM 且入口 index.js')
assert(generatedPackage.engines.dsh === hosts.dsh.engines.dsh, 'dist/dsh engines.dsh 漂移')
assert(generatedPackage.dsh.bundle.patch === './cordis.patch.yml', 'dsh.bundle.patch 指向错误')
assert(
  JSON.stringify(generatedPackage.exports['./locale/*.json']) === '"./locale/*.json"',
  'DSH exports 缺少 locale'
)
assert(generatedPackage.exports['./icon'] === './icon.svg', 'DSH exports 缺少 ./icon')

const umiFiles = walk(distUmi).map((file) => relative(distUmi, file).split('\\').join('/'))
const dshFiles = walk(distDsh).map((file) => relative(distDsh, file).split('\\').join('/'))
for (const forbidden of ['package.json', 'cordis.patch.yml', 'index.js']) {
  assert(!umiFiles.includes(forbidden), `Umi 产物混入 DSH 文件：${forbidden}`)
}
for (const forbidden of ['plugin.json', 'main.js']) {
  assert(!dshFiles.includes(forbidden), `DSH 产物混入 Umi 文件：${forbidden}`)
}
assert(dshFiles.includes('core/package.json'), 'DSH core 缺少 type:commonjs 隔离清单')
assert(readJson(join(distDsh, 'core', 'package.json')).type === 'commonjs', 'DSH core 必须标记 commonjs')
assert(dshFiles.includes('locale/zh.json') && dshFiles.includes('locale/en.json'), 'DSH locale 不完整')
for (const locale of ['zh', 'en']) {
  const meta = readJson(join(distDsh, 'locale', `${locale}.json`)).meta
  assert(meta?.title && meta?.description, `locale/${locale}.json 缺少 meta.title/description`)
}

// 8. 适配层落地后入口必须随生成物出现；未落地阶段只提示不报错
const umiAdapterExists = existsSync(join(pkgRoot, 'adapters', 'umi', 'main.js'))
assert(!umiAdapterExists || umiFiles.includes('main.js'), 'Umi 适配层存在但 dist 缺 main.js')
const dshAdapterExists = existsSync(join(pkgRoot, 'adapters', 'dsh', 'index.js'))
assert(!dshAdapterExists || dshFiles.includes('index.js'), 'DSH 适配层存在但 dist 缺 index.js')
if (dshAdapterExists) {
  assert(dshFiles.includes('icon.svg'), 'DSH 适配层落地后必须随包原创 icon')
  const indexSource = readFileSync(join(pkgRoot, 'adapters', 'dsh', 'index.js'), 'utf8')
  assert(!/@deepseek-ai\/dsh-client/.test(indexSource), 'DSH client.js/index.js 禁止 import 宿主 Client 包')
}

// 9. 私钥/产物不入库的轻量扫描（git 已忽略，这里兜底防误放）
for (const file of walk(join(pkgRoot, 'contracts')).concat(walk(join(pkgRoot, 'core')))) {
  if (statSync(file).isFile() && readFileSync(file, 'utf8').includes('PRIVATE KEY')) {
    fail(`源码目录出现私钥内容：${relative(repoRoot, file)}`)
  }
}

if (failures.length) {
  console.error(`check 失败 ${failures.length} 项：`)
  for (const message of failures) console.error(`- ${message}`)
  process.exit(1)
}
console.log('check 通过：契约一致、core 纯净、双宿主生成物无混装')
