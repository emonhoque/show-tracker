// ON PAUSE UNTIL V2.3: do not run this before then. Pictures that show an older screen are expected.
// Explore Show Tracker captures (WS-L, FT-0329). LOCAL ONLY: not part of CI, never run by a build or a deployment.
//
// Makes the Dark Mode pictures the guides show, from the Demo build's fictional data (the Demo has no real member, show or venue), at
// 390 CSS px wide, as compressed WebP under public/explore/, and records each picture's size in content/explore/figure-sizes.json.
//
//   1. Build and start the Demo:   SHOW_TRACKER_DEMO=1 ... next build, then next start -p 3231   (see docs README, "capture kit")
//   2. All pictures:               node scripts/explore-capture.mjs http://localhost:3231
//      One guide's, or named ones: node scripts/explore-capture.mjs http://localhost:3231 account-sign-in shows-search
//
// Playwright is not a dependency of the application. EXPLORE_PLAYWRIGHT is the file URL of a playwright-core index.mjs.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { SHOTS } from './explore-capture-shots.mjs'

const playwrightUrl = process.env.EXPLORE_PLAYWRIGHT ?? 'file:///D:/Development/Tools/show-tracker-browser/node_modules/playwright-core/index.mjs'
const { chromium } = await import(playwrightUrl)
const base = (process.argv[2] ?? 'http://localhost:3231').replace(/\/$/, '')
const only = process.argv.slice(3)
const outDir = path.resolve('public/explore')
const sizesFile = path.resolve('content/explore/figure-sizes.json')
const WIDTH = 390

const wanted = SHOTS.filter((shot) => only.length === 0 || only.includes(shot.id) || only.includes(shot.guide))
if (wanted.length === 0) { console.error('No picture matches', only.join(', ')); process.exit(1) }
await mkdir(outDir, { recursive: true })
const sizes = existsSync(sizesFile) ? JSON.parse(await readFile(sizesFile, 'utf8')) : {}

const failed = []
const browser = await chromium.launch()
try {
  for (const shot of wanted) {
    // A fresh browser context per picture: no state carries from one to the next (the Demo keeps its own temporary state per browser).
    const context = await browser.newContext({ viewport: { width: WIDTH, height: shot.height ?? 760 }, deviceScaleFactor: 2, colorScheme: 'dark', serviceWorkers: 'block', reducedMotion: 'reduce' })
    const page = await context.newPage()
    if (shot.time) await page.clock.install({ time: new Date(shot.time) })
    if (shot.mock) await shot.mock(page)
    await page.goto(`${base}/auth/login`)
    await page.getByRole('button', { name: shot.admin ? /Continue as an administrator/ : /Continue as a member/ }).first().click()
    await page.waitForURL((url) => !url.pathname.startsWith('/auth'), { timeout: 90000 })
    const go = async (route) => {
      await page.goto(`${base}${route}`)
      await page.waitForLoadState('networkidle').catch(() => {})
      await page.waitForTimeout(1800)
      const skip = page.getByRole('button', { name: 'Skip' })
      if (await skip.count()) { await skip.click().catch(() => {}); await page.waitForTimeout(400) }
    }
    let target
    try { target = await shot.run({ page, go, base }) } catch (error) { console.error(`FAILED ${shot.id}: ${String(error.message).split('\n').slice(0, 3).join(' | ')}`); failed.push(shot.id); await context.close(); continue }
    const png = target?.clip ? await page.screenshot({ animations: 'disabled', clip: target.clip })
      : target ? await target.screenshot({ animations: 'disabled', caret: 'initial' }) : await page.screenshot({ animations: 'disabled' })
    const image = sharp(png).webp({ quality: 74, effort: 6 })
    const file = path.join(outDir, `${shot.id}.webp`)
    const info = await image.toFile(file)
    sizes[shot.id] = { width: Math.round(info.width / 2), height: Math.round(info.height / 2) }
    console.log(`${shot.id}.webp  ${Math.round(info.size / 1024)} KB  ${sizes[shot.id].width}x${sizes[shot.id].height}`)
    await context.close()
  }
} finally {
  await browser.close()
}
if (failed.length) console.error(`Not made: ${failed.join(', ')}`)
const ordered = Object.fromEntries(Object.entries(sizes).sort(([a], [b]) => a.localeCompare(b)))
await writeFile(sizesFile, `${JSON.stringify(ordered, null, 2)}\n`)
