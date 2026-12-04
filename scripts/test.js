// scripts/test.js —— 零依赖测试入口：跑全部 *.test.mjs（core 单测 + 宿主契约测试）
//
// node:test 自带发现与 TAP 输出，这里只负责固定 glob，
// 让 npm test 在仓库根一条命令跑齐 packages 与仓库级测试。

'use strict'

const { spawnSync, execFileSync } = require('node:child_process')
const { join } = require('node:path')

const repoRoot = join(__dirname, '..')
const patterns = ['packages/*/test/**/*.test.mjs', 'test/**/*.test.mjs']

// 先统一构建一次 dist：node --test 会并行起多个测试进程，
// 让每个进程自己生成会在 Windows 上抢 dist 目录（EPERM/ENOENT）。
execFileSync(process.execPath, [join(repoRoot, 'packages', 'ai-digest', 'tools', 'generate.js')], {
  cwd: repoRoot,
  stdio: 'inherit'
})

const result = spawnSync(process.execPath, ['--test', ...patterns], {
  cwd: repoRoot,
  stdio: 'inherit'
})
process.exit(result.status ?? 1)
