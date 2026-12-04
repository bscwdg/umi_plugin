// scripts/pack-umi.js —— Umi Claw .umi-plugin 一键构建 + 自签 + 验签
//
// 打包 CLI 的 resolve() 依赖 cwd，所以本脚本在 UMI_CLAW_ROOT 下执行宿主脚本，
// 但 --source/--out/--key-file 全部传绝对路径（AGENTS §8.1 实测口径）。

'use strict'

const { execFileSync } = require('node:child_process')
const { existsSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')

const repoRoot = join(__dirname, '..')
const pkgRoot = join(repoRoot, 'packages', 'ai-digest')
const manifest = require(join(pkgRoot, 'contracts', 'plugin.manifest.json'))

const clawRoot = process.env.UMI_CLAW_ROOT
if (!clawRoot || !existsSync(join(clawRoot, 'scripts', 'umi-plugin.mjs'))) {
  console.error('请先设置 UMI_CLAW_ROOT 指向 umi-claw（claw-desktop）源码根目录')
  process.exit(1)
}

const keyFile = join(repoRoot, 'data', 'keys', 'dev-key.json')
const releaseDir = join(repoRoot, 'release')
const outFile = join(releaseDir, `${manifest.id}-${manifest.version}.umi-plugin`)
mkdirSync(join(repoRoot, 'data', 'keys'), { recursive: true })
mkdirSync(releaseDir, { recursive: true })

const cli = join(clawRoot, 'scripts', 'umi-plugin.mjs')
const run = (args) =>
  execFileSync(process.execPath, [cli, ...args], {
    cwd: clawRoot,
    stdio: 'inherit'
  })

// 1. 从 contracts 生成 dist/umi
execFileSync(process.execPath, [join(pkgRoot, 'tools', 'generate.js'), '--host', 'umi'], {
  cwd: repoRoot,
  stdio: 'inherit'
})

// 2. 首次运行自动生成开发签名钥；已存在则复用，保证升级保持同一 keyId（TOFU）
if (!existsSync(keyFile)) {
  run(['keygen', '--out', keyFile])
}

// 3. 打包（自签包必须带公钥，否则宿主侧 PACKAGE_KEY_UNKNOWN）
run([
  'pack',
  '--source',
  join(pkgRoot, 'dist', 'umi'),
  '--out',
  outFile,
  '--key-file',
  keyFile,
  '--include-public-key'
])

// 4. 验签，失败直接非零退出
run(['verify', '--file', outFile, '--allow-self-signed'])

console.log(`\n打包完成：${outFile}`)
