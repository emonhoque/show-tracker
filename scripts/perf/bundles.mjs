// How much JavaScript and CSS a finished production build holds, for each route. Reads the build's own files: no server, no database, no
// browser, so it answers in seconds and two builds of one commit give the same figures.
//
//   node scripts/perf/bundles.mjs <label> [checkout=.]
//
// `first` is what the route's first load asks for, compressed as a host sends it (brotli 11; gzip beside it). `own` is the part no other page needs in
// common: what is left after the files every page of the application loads.
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { isMain, writeResult } from './results.mjs'

export function bundles(checkout) {
  const build = path.join(checkout, '.next')
  const stats = path.join(build, 'diagnostics', 'route-bundle-stats.json')
  if (!existsSync(stats)) throw new Error(`No finished build with route statistics in ${build}`)
  const sizes = new Map()
  const size = (file) => {
    if (!sizes.has(file)) {
      const bytes = readFileSync(path.join(checkout, file))
      sizes.set(file, { raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length, brotli: brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length })
    }
    return sizes.get(file)
  }
  const kb = (files, key) => Math.round(files.reduce((sum, file) => sum + size(file)[key], 0) / 102.4) / 10
  // The development pages are never opened by a member.
  const routes = JSON.parse(readFileSync(stats, 'utf8')).filter(({ route }) => !route.startsWith('/dev/') && !route.startsWith('/_'))
  const shared = routes.map(({ firstLoadChunkPaths }) => firstLoadChunkPaths).reduce((all, files) => all.filter((file) => files.includes(file)))
  const all = []
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(directory, entry.name))
      else all.push(path.relative(checkout, path.join(directory, entry.name)))
    }
  }
  walk(path.join(build, 'static'))
  const [scripts, styles] = ['.js', '.css'].map((ending) => all.filter((file) => file.endsWith(ending)))
  return {
    shared: { files: shared.length, raw: kb(shared, 'raw'), gzip: kb(shared, 'gzip'), brotli: kb(shared, 'brotli') },
    total: { scripts: scripts.length, raw: kb(scripts, 'raw'), gzip: kb(scripts, 'gzip'), brotli: kb(scripts, 'brotli'), styles: styles.length, cssGzip: kb(styles, 'gzip'), cssBrotli: kb(styles, 'brotli') },
    routes: Object.fromEntries(routes.sort((a, b) => a.route.localeCompare(b.route)).map(({ route, firstLoadChunkPaths: files }) => [route, { files: files.length, raw: kb(files, 'raw'), gzip: kb(files, 'gzip'), first: kb(files, 'brotli'), own: kb(files.filter((file) => !shared.includes(file)), 'brotli') }])),
  }
}

if (isMain(import.meta.url)) {
  const [label = 'run', checkout = '.'] = process.argv.slice(2)
  const result = bundles(path.resolve(checkout))
  for (const [route, r] of Object.entries(result.routes)) console.log(`${route.padEnd(44)} ${String(r.first).padStart(7)} KB in ${String(r.files).padStart(2)} files, ${String(r.own).padStart(6)} KB its own`)
  console.log(`\non every page: ${result.shared.brotli} KB in ${result.shared.files} files; whole build: ${result.total.brotli} KB in ${result.total.scripts} scripts, ${result.total.cssBrotli} KB CSS (brotli)`)
  writeResult(`bundles-${label}`, { label, ...result })
}
