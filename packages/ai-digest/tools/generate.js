// packages/ai-digest/tools/generate.js —— 从 contracts 单一真源生成两个宿主的 dist 产物
//
// 为什么必须代码生成：AGENTS §2.1 禁止手写两份宿主清单，id/version/configSchema
// 漂移只是时间问题。这里零第三方依赖，只用 node:fs；dist/ 不入库、不手改。
// 布局约束：core 是 CJS，DSH 包根是 type:module，所以 dist/dsh/core/ 下放
// type:commonjs 的 package.json，index.js 用 createRequire 加载，避免 ESM/CJS 撞车。

'use strict'

const {
  cpSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  openSync,
  closeSync,
  statSync
} = require('node:fs')
const { join, dirname } = require('node:path')

const packageRoot = join(__dirname, '..')
const contractsDir = join(packageRoot, 'contracts')
const distRoot = join(packageRoot, 'dist')
const LOCK_FILE = join(distRoot, '.generate.lock')
const LOCK_STALE_MS = 30000
const LOCK_WAIT_MS = 15000

/** 零依赖短睡眠：Atomics.wait 不引入定时器依赖，构建工具在主线程短暂等待可接受 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * 跨进程互斥：node --test 会并行起多个测试进程，各自触发生成时，
 * Windows 上 rmSync 与并发读撞在一起会 EPERM/ENOENT。锁文件用 wx 独占创建，
 * 崩溃残留锁按 mtime 陈旧阈值接管。
 */
function withGenerateLock(run) {
  mkdirSync(distRoot, { recursive: true })
  const startedAt = Date.now()
  let handle
  for (;;) {
    try {
      handle = openSync(LOCK_FILE, 'wx')
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      let stale = false
      try {
        stale = Date.now() - statSync(LOCK_FILE).mtimeMs > LOCK_STALE_MS
      } catch {
        stale = true
      }
      if (stale) {
        rmSync(LOCK_FILE, { force: true })
        continue
      }
      if (Date.now() - startedAt > LOCK_WAIT_MS) throw error
      sleepSync(80)
    }
  }
  try {
    return run()
  } finally {
    closeSync(handle)
    rmSync(LOCK_FILE, { force: true })
  }
}

function readJson(relativePath) {
  return JSON.parse(readFileSync(join(contractsDir, relativePath), 'utf8'))
}

function readFileSyncSafe(relativePath) {
  const target = join(packageRoot, relativePath)
  return existsSync(target) ? target : null
}

function writeJson(target, value) {
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function writeText(target, text) {
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, text, 'utf8')
}

function copyDirIfExists(sourceRelative, targetDir, targetName) {
  const source = join(packageRoot, sourceRelative)
  if (!existsSync(source)) return false
  cpSync(source, join(targetDir, targetName), { recursive: true })
  return true
}

function resetDir(dir) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
}

/** Umi Claw：plugin.json 由中立 manifest 投影，运行时只放 CJS 文件 */
function buildUmi(manifest) {
  const outDir = join(distRoot, 'umi')
  resetDir(outDir)

  const pluginJson = {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    apiVersion: manifest.apiVersion,
    engines: { host: manifest.engines.host },
    description: manifest.description,
    capabilities: manifest.capabilities,
    inject: manifest.inject,
    activation: manifest.activation,
    defaultEnabled: manifest.defaultEnabled,
    permissions: manifest.permissions,
    configSchema: manifest.configSchema,
    // Umi 插件页面（全信任同页 UI）：DSH 产物不投影该字段
    ...(manifest.ui ? { ui: manifest.ui } : {})
  }
  writeJson(join(outDir, 'plugin.json'), pluginJson)

  const umiMain = readFileSyncSafe(join('adapters', 'umi', 'main.js'))
  if (umiMain) cpSync(umiMain, join(outDir, 'main.js'))

  copyDirIfExists(join('core'), outDir, 'core')
  copyDirIfExists(join('migrations'), outDir, 'migrations')
  copyDirIfExists(join('skill'), outDir, 'skill')
  // 插件页面只进 Umi 产物，不混进 DSH 包（buildDsh 不拷 ui/）
  copyDirIfExists(join('ui'), outDir, 'ui')

  const readme = readFileSyncSafe('README.md')
  if (readme) cpSync(readme, join(outDir, 'README.md'))

  return { host: 'umi', outDir, entryCopied: Boolean(umiMain) }
}

/** DSH：package.json + cordis.patch.yml + locale/icon，core 以 CJS 子包落盘 */
function buildDsh(manifest, hosts, toolsContract) {
  const dsh = hosts.dsh
  const outDir = join(distRoot, 'dsh')
  resetDir(outDir)

  const dshIndex = readFileSyncSafe(join('adapters', 'dsh', 'index.js'))
  if (dshIndex) cpSync(dshIndex, join(outDir, 'index.js'))

  copyDirIfExists(join('core'), outDir, 'core')
  // 根 package.json 是 type:module，这里显式把 core 标回 commonjs，内部裸 require 不用改
  writeJson(join(outDir, 'core', 'package.json'), { type: 'commonjs', private: true })

  copyDirIfExists(join('skill'), outDir, 'skill')

  // 工具 schema 是中立契约的一部分：适配壳运行期按它注册，不在 JS 里手写第二份
  writeJson(join(outDir, 'tools.json'), toolsContract)

  mkdirSync(join(outDir, 'locale'), { recursive: true })
  writeJson(join(outDir, 'locale', 'zh.json'), dsh.locale.zh)
  writeJson(join(outDir, 'locale', 'en.json'), dsh.locale.en)

  const iconSource = readFileSyncSafe(join('assets', 'icon.svg'))
  if (iconSource) cpSync(iconSource, join(outDir, 'icon.svg'))

  const patch = [
    '- insert:',
    '    - id: ' + dsh.rowId,
    `      name: '${dsh.packageName}'`,
    '      config: {}',
    ''
  ].join('\n')
  writeText(join(outDir, 'cordis.patch.yml'), patch)

  const runtimeFiles = [
    'index.js',
    'tools.json',
    'cordis.patch.yml',
    'core/**',
    'locale/*.json',
    'icon.svg',
    'skill/**'
  ]
  const packageJson = {
    name: dsh.packageName,
    version: manifest.version,
    private: true,
    type: 'module',
    main: 'index.js',
    description: manifest.description,
    license: 'MIT',
    engines: { dsh: dsh.engines.dsh, node: dsh.engines.node },
    exports: {
      '.': './index.js',
      './locale/*.json': './locale/*.json',
      './icon': './icon.svg',
      './skill/*': './skill/*'
    },
    files: runtimeFiles,
    dsh: {
      manifestVersion: dsh.manifestVersion,
      bundle: { patch: './cordis.patch.yml' }
    }
  }
  writeJson(join(outDir, 'package.json'), packageJson)

  return { host: 'dsh', outDir, entryCopied: Boolean(dshIndex) }
}

function main() {
  const hostFlag = process.argv[2] === '--host' ? process.argv[3] : 'all'
  if (!['all', 'umi', 'dsh'].includes(hostFlag)) {
    throw new Error(`未知 --host：${hostFlag}（支持 umi / dsh / all）`)
  }
  const manifest = readJson('plugin.manifest.json')
  const hosts = readJson('hosts.json')
  const toolsContract = readJson('tools.json') // 提前校验 JSON 合法性，坏文件在这里直接失败

  withGenerateLock(() => {
    mkdirSync(distRoot, { recursive: true })
    const results = []
    if (hostFlag === 'all' || hostFlag === 'umi') results.push(buildUmi(manifest))
    if (hostFlag === 'all' || hostFlag === 'dsh') results.push(buildDsh(manifest, hosts, toolsContract))

    for (const result of results) {
      const files = []
      walk(result.outDir, files)
      console.log(
        `[generate] ${result.host} -> ${result.outDir}（${files.length} 个文件，入口 ${result.entryCopied ? '已生成' : '待适配层落地'}）`
      )
    }
  })
}

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else out.push(full)
  }
}

main()
