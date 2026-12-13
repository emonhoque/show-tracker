// Runs before every `npm run build` and `npm run dev` (package.json prebuild, predev). In a demo build
// (SHOW_TRACKER_DEMO=1) it copies the demo's generated artwork (demo/art) to public/demo-art and builds the Demo Mode
// snapshot. Every other build gets neither: a public/demo-art left behind by an earlier local demo build is removed (only
// when it carries this script's marker), so production deployments never serve the demo's artwork. The Vercel build
// command stays `npm run build` (vercel.json), so a demo deployment needs no command of its own.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const target = join(here, '..', 'public', 'demo-art')
const marker = join(target, '.copied-by-demo-prepare')

if (process.env.SHOW_TRACKER_DEMO === '1') {
  if (existsSync(target) && !existsSync(marker)) throw new Error('public/demo-art exists but was not created by demo/prepare.mjs; move it away first')
  rmSync(target, { recursive: true, force: true })
  cpSync(join(here, 'art'), target, { recursive: true, filter: (source) => !source.endsWith('.md') })
  writeFileSync(marker, 'Copied from demo/art for a demo build. Removed by the next non-demo build.\n')
  const result = spawnSync(process.execPath, [join(here, 'build-snapshot.mjs')], { stdio: 'inherit' })
  process.exit(result.status ?? 1)
} else if (existsSync(marker)) {
  rmSync(target, { recursive: true, force: true })
}
