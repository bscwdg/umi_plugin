// scripts/test.js —— 零依赖测试入口：跑全部 *.test.mjs（core 单测 + 宿主契约测试）
//
// node:test 自带发现与 TAP 输出，这里只负责固定 glob，
// 让 npm test 在仓库根一条命令跑齐 packages 与仓库级测试。

'use strict'

const { spawnSync, execFileSync } = require('node:child_process')
const { join } = require('node:path')

const repoRoot = join(__dirname, '..')
const patterns = ['packages/*/test/**/*.test.mjs', 'test/**/*.test.mjs']

// 先统一构建一次 dist：node --test 默认会并行起多个测试进程，
// 让每个进程自己生成会在 Windows 上抢 dist 目录（EPERM/ENOENT）。
execFileSync(process.execPath, [join(repoRoot, 'packages', 'ai-digest', 'tools', 'generate.js')], {
  cwd: repoRoot,
  stdio: 'inherit'
})

// 跨文件并发必须降到 1：contract.test.mjs 会重跑生成器（resetDir 先清空 dist），
// 生成器的 wx 锁只互斥写者，读 dist 的测试进程拿不到读锁，并行时会撞 ENOENT。
// 串行后「重生成」与「读实物」在进程级错开；单文件内部仍由 node:test 自己调度。
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...patterns], {
  cwd: repoRoot,
  stdio: 'inherit'
})
process.exit(result.status ?? 1)
