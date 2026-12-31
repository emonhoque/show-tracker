// A production build of a checkout for measuring, with the settings of the bench stack. Writes .next/perf-build.json: what it was made of.
//
//   node scripts/perf/build.mjs [checkout=.]
//
// The application's font comes from Fontshare. Where that host cannot be reached, a font that Next.js ships stands in for it: scripts, styles
// and every server figure are the same, the figures of a browser (paint, layout shift, font bytes) are not, and the build says so.
// public/sw.js, which a build stamps with its version, is put back afterwards.
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { DIR } from './stack.mjs'

const checkout = path.resolve(process.argv[2] ?? '.')
const settings = Object.fromEntries([...readFileSync(path.join(DIR, 'app.env'), 'utf8').matchAll(/^export (\w+)='(.*)'$/gm)].map(([, name, value]) => [name, value]))
const env = { ...process.env, ...settings }
const run = (command, args) => { const done = spawnSync(command, args, { cwd: checkout, env, stdio: 'inherit' }); return done.status ?? 1 }
const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).trim()

const font = path.join(checkout, 'public/assets/fonts/satoshi-variable.woff2')
const worker = path.join(checkout, 'public/sw.js')
const kept = readFileSync(worker)
let standIn = false
try {
  if (run(process.execPath, ['scripts/prepare-satoshi.mjs']) !== 0) {
    if (existsSync(font)) throw new Error('public/assets/fonts/satoshi-variable.woff2 is there but is not the pinned font: remove it first')
    mkdirSync(path.dirname(font), { recursive: true })
    copyFileSync(createRequire(path.join(checkout, 'package.json')).resolve('next/dist/next-devtools/server/font/geist-latin.woff2'), font)
    standIn = true
    console.log('The font could not be fetched: a stand-in is used.')
  }
  for (const step of [['scripts/update-version.mjs'], ['demo/prepare.mjs'], ['node_modules/next/dist/bin/next', 'build']]) if (run(process.execPath, step) !== 0) throw new Error(`${step[0]} failed`)
  const lock = JSON.parse(readFileSync(path.join(checkout, 'package.json'), 'utf8'))
  writeFileSync(path.join(checkout, '.next', 'perf-build.json'), JSON.stringify({ commit: git('rev-parse', 'HEAD'), changed: git('status', '--porcelain', '--', 'app', 'components', 'lib', 'supabase', 'proxy.ts', 'next.config.ts', 'package-lock.json').split('\n').filter(Boolean).length,
    version: lock.version, next: lock.dependencies?.next, node: process.version, font: standIn ? 'stand-in' : 'satoshi', at: new Date().toISOString() }, null, 1))
} finally {
  writeFileSync(worker, kept)
  if (standIn) rmSync(font, { force: true })
}
