// Runs before every `npm run build` (package.json prebuild). Builds the Demo Mode snapshot only when the build is a demo
// build (SHOW_TRACKER_DEMO=1); for every other build it does nothing. The Vercel project's build command stays
// `npm run build` (vercel.json), so a demo deployment needs no command of its own.
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.env.SHOW_TRACKER_DEMO === '1') {
  const script = join(dirname(fileURLToPath(import.meta.url)), 'build-snapshot.mjs')
  const result = spawnSync(process.execPath, [script], { stdio: 'inherit' })
  process.exit(result.status ?? 1)
}
