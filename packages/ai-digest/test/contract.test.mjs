// packages/ai-digest/test/contract.test.mjs —— contracts -> 双宿主生成物一致性测试
//
// AGENTS §7 生成物契约：两份清单必须从中立 manifest 投影，且产物互不混装。
// 测试自己跑一次生成器，断言全部落在 dist/ 实物上，不相信手动维护的文件。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pkgRoot = join(here, '..')
const repoRoot = join(pkgRoot, '..', '..')

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

test('生成器从 contracts 重新产出 dist，退出码为 0', () => {
  assert.doesNotThrow(() => {
    execFileSync(process.execPath, [join(pkgRoot, 'tools', 'generate.js')], {
      cwd: repoRoot,
      stdio: 'pipe'
    })
  })
})

test('dist/umi/plugin.json 是中立 manifest 的 Umi 投影', () => {
  const manifest = readJson(join(pkgRoot, 'contracts', 'plugin.manifest.json'))
  const plugin = readJson(join(pkgRoot, 'dist', 'umi', 'plugin.json'))
  for (const key of ['id', 'name', 'version', 'apiVersion', 'description', 'capabilities', 'inject', 'activation', 'defaultEnabled', 'permissions']) {
    assert.deepEqual(plugin[key], manifest[key], `字段 ${key} 漂移`)
  }
  assert.deepEqual(plugin.engines, { host: manifest.engines.host })
  assert.deepEqual(plugin.configSchema, manifest.configSchema)
  assert.equal(plugin.engines.dsh, undefined)
})

test('dist/dsh/package.json 是 ESM bundle 且字段齐全', () => {
  const manifest = readJson(join(pkgRoot, 'contracts', 'plugin.manifest.json'))
  const hosts = readJson(join(pkgRoot, 'contracts', 'hosts.json'))
  const pkg = readJson(join(pkgRoot, 'dist', 'dsh', 'package.json'))
  assert.equal(pkg.name, hosts.dsh.packageName)
  assert.equal(pkg.version, manifest.version)
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, 'index.js')
  assert.equal(pkg.engines.dsh, hosts.dsh.engines.dsh)
  assert.equal(pkg.dsh.manifestVersion, hosts.dsh.manifestVersion)
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.ok(pkg.files.includes('index.js'))
  assert.ok(pkg.files.includes('cordis.patch.yml'))
  assert.ok(pkg.files.includes('core/**'))
  assert.ok(pkg.files.includes('locale/*.json'))
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./icon'], './icon.svg')
})

test('cordis.patch.yml 行 id/name 与包清单一致', () => {
  const hosts = readJson(join(pkgRoot, 'contracts', 'hosts.json'))
  const patch = readFileSync(join(pkgRoot, 'dist', 'dsh', 'cordis.patch.yml'), 'utf8')
  assert.ok(patch.startsWith('- insert:'))
  assert.ok(patch.includes(`id: ${hosts.dsh.rowId}`))
  assert.ok(patch.includes(`name: '${hosts.dsh.packageName}'`))
  assert.ok(patch.includes('config: {}'))
})

test('两份产物互不混装，DSH core 显式 commonjs', () => {
  const umiRoot = join(pkgRoot, 'dist', 'umi')
  const dshRoot = join(pkgRoot, 'dist', 'dsh')
  const umi = walk(umiRoot).map((f) => f.slice(umiRoot.length + 1).split('\\').join('/'))
  const dsh = walk(dshRoot).map((f) => f.slice(dshRoot.length + 1).split('\\').join('/'))
  for (const forbidden of ['package.json', 'cordis.patch.yml', 'index.js']) {
    assert.ok(!umi.includes(forbidden), `Umi 混入 ${forbidden}`)
  }
  for (const forbidden of ['plugin.json', 'main.js']) {
    assert.ok(!dsh.includes(forbidden), `DSH 混入 ${forbidden}`)
  }
  assert.equal(readJson(join(pkgRoot, 'dist', 'dsh', 'core', 'package.json')).type, 'commonjs')
})

test('同一份 core 落到两个产物，locale 双语言元信息齐全', () => {
  for (const host of ['umi', 'dsh']) {
    assert.ok(existsSync(join(pkgRoot, 'dist', host, 'core', 'digest.js')))
    assert.ok(existsSync(join(pkgRoot, 'dist', host, 'core', 'sources', 'hn.js')))
  }
  const zh = readJson(join(pkgRoot, 'dist', 'dsh', 'locale', 'zh.json'))
  const en = readJson(join(pkgRoot, 'dist', 'dsh', 'locale', 'en.json'))
  assert.ok(zh.meta.title && zh.meta.description)
  assert.ok(en.meta.title && en.meta.description)
  assert.notEqual(zh.meta.title, en.meta.title)
})
