// WS-P measurement kit: how many database calls and API requests a page costs, and how long it takes, in a Demo Mode production build.
//
// Usage: WSP_LOG=<file> node scripts/perf/demo-requests.mjs <label> <base-url> <log-file> [reps]
// The server under test is started with the same WSP_LOG file; a TEMPORARY, UNCOMMITTED counter in lib/demo/supabase-fetch.ts appends
// one line per Supabase Auth or REST call the application makes (the Demo's in-process stand-in for the network). This script marks
// the file, loads each page as the Demo's synthetic member, waits for the network to be quiet, and counts the lines added.
// Counts are portable (one call is one round trip in production); times are the local Demo's and say nothing about Vercel or Supabase.
// Browser: Chromium through the local Playwright install (CHROMIUM_PATH optional). Synthetic data only.
import fs from 'node:fs'
const { chromium } = await import('file:///D:/Development/Tools/show-tracker-browser/node_modules/playwright-core/index.mjs')
const [label, base, log, repsText = '3'] = process.argv.slice(2)
const reps = Number(repsText)
const PAGES = {
  home: '/', shows_upcoming: '/shows', my_shows: '/profile', music: '/music', badges: '/profile/badges', goals: '/profile/goals',
  recap: '/profile/recap', companion: '/companion', show_page: '/shows/glass-pilots-2026-12-25', notifications: '/notifications',
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null }
const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [])
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
{
  const page = await context.newPage()
  await page.goto(`${base}/auth/login`)
  await page.getByRole('button', { name: /Continue as a member/ }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/auth'), { timeout: 90000 })
  await page.close()
}
const out = {}
for (const [name, route] of Object.entries(PAGES)) {
  const runs = []
  for (let i = 0; i < reps + 1; i++) {
    const page = await context.newPage()
    const api = {}; let inflight = 0; let last = Date.now()
    page.on('request', (r) => { inflight++; last = Date.now(); const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) api[u.pathname] = (api[u.pathname] ?? 0) + 1 })
    page.on('requestfinished', () => { inflight--; last = Date.now() })
    page.on('requestfailed', () => { inflight--; last = Date.now() })
    const before = lines().length
    const t0 = Date.now()
    await page.goto(`${base}${route}`, { waitUntil: 'load', timeout: 90000 }).catch(() => {})
    while (Date.now() - t0 < 30000 && !(inflight <= 0 && Date.now() - last > 1000)) await page.waitForTimeout(100)
    const wall = Date.now() - t0 - 1000
    const added = lines().slice(before)
    const status = await page.evaluate(() => document.title).catch(() => '')
    if (i > 0) {
      const byKind = { auth: 0, rest: 0, rpc: 0 }
      const tables = {}
      for (const l of added) {
        const [, , path] = l.split(' ')
        if (path.includes('/auth/v1/')) byKind.auth++
        else if (path.includes('/rpc/')) { byKind.rpc++; tables[path.split('/rpc/')[1].split('?')[0]] = (tables[path.split('/rpc/')[1].split('?')[0]] ?? 0) + 1 }
        else { byKind.rest++; const t = path.split('/rest/v1/')[1]?.split('?')[0]; tables[t] = (tables[t] ?? 0) + 1 }
      }
      runs.push({ wall, ...byKind, total: added.length, apiRequests: Object.values(api).reduce((a, b) => a + b, 0), api, tables, title: status })
    }
    await page.close()
  }
  const pick = (k) => median(runs.map((r) => r[k]))
  out[name] = { route, wallMs: pick('wall'), total: pick('total'), auth: pick('auth'), rest: pick('rest'), rpc: pick('rpc'), apiRequests: pick('apiRequests'), tables: runs[0]?.tables, api: runs[0]?.api, title: runs[0]?.title }
  console.log(label, name, `wall ${out[name].wallMs} ms, db calls ${out[name].total} (auth ${out[name].auth}, rest ${out[name].rest}, rpc ${out[name].rpc}), api requests ${out[name].apiRequests}`)
}
fs.writeFileSync(new URL(`./last-demo-requests-${label}.json`, import.meta.url), JSON.stringify(out, null, 1))
await browser.close()
