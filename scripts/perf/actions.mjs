// What a change costs after it is made, and whether the installed app still opens without a connection.
//
//   node scripts/perf/actions.mjs <label> [member=ordinary] [reps=3]
//
// answer   the member answers Maybe, then Going, on a show page: the time until the button shows it, the requests and the kilobytes that follow
// return   then goes back to the list it came from: the time until the list is there, and what is read again behind it
// offline  the service worker is left to store its shell, the connection is cut and a page is opened (with the app's own offline page)
import { APP, GOOD, PLAYWRIGHT, browser, dump, median, save, signedIn, throttle } from './lib.mjs'

const [label = 'run', member = 'ordinary', repsText = '3'] = process.argv.slice(2)
const instance = await browser()
const context = await signedIn(instance, member)
const out = { answer: [], return: [], offline: [] }

/** The API answers the page receives, until none has come for 600 ms. */
function traffic(page) {
  const rows = []
  page.on('response', async (response) => {
    const url = new URL(response.url())
    if (url.origin !== APP || (!url.pathname.startsWith('/api/') && !url.searchParams.has('_rsc'))) return
    const row = { path: url.pathname, bytes: 0, at: Date.now() }
    rows.push(row)
    row.bytes = (await response.body().catch(() => Buffer.alloc(0))).length
  })
  const quiet = async () => { const from = Date.now(); while (Date.now() - from < 8000) { await page.waitForTimeout(100); if (Date.now() - Math.max(from, rows.at(-1)?.at ?? 0) > 600) return } }
  return { rows, quiet }
}
const cost = async (rows) => ({ requests: rows.length, kb: Math.round(rows.reduce((sum, row) => sum + row.bytes, 0) / 1024), calls: (await dump(member)).length })

for (let i = 0; i < Number(repsText); i++) {
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const { rows, quiet } = traffic(page)
  await page.goto(`${APP}/shows`)
  await page.locator('main .show-row').first().waitFor()
  await quiet()
  await page.locator('main .show-row a[href^="/shows/"]').first().click()
  await page.getByRole('button', { name: 'Maybe', exact: true }).first().waitFor()
  await quiet()
  await throttle(page, GOOD)
  for (const answer of ['Maybe', 'Going']) {
    rows.length = 0
    await dump(member)
    const button = page.getByRole('button', { name: answer, exact: true }).first()
    const from = Date.now()
    await button.click()
    await page.waitForFunction((element) => element.getAttribute('aria-pressed') === 'true', await button.elementHandle(), { polling: 'raf' })
    const ms = Date.now() - from
    await quiet()
    out.answer.push({ ms, ...await cost(rows) })
  }
  rows.length = 0
  const from = Date.now()
  await page.evaluate(() => history.back())
  await page.locator('main .show-row').first().waitFor()
  const ms = Date.now() - from
  await quiet()
  out.return.push({ ms, ...await cost(rows) })
  await page.close()
}
await instance.close()

// The worker is off on local addresses (components/ServiceWorkerRegistration.tsx), so the offline page is opened under a made-up name. A
// session cookie is refused there without HTTPS: this shows that the page and its scripts are stored and run, not a member's saved shows.
const NAME = 'http://bench.test:' + new URL(APP).port
const { chromium } = await import(PLAYWRIGHT)
const named = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--host-resolver-rules=MAP bench.test 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=${NAME}`] })
const visitor = await named.newContext({ viewport: { width: 390, height: 844 } })
const page = await visitor.newPage()
const problems = []
page.on('pageerror', (error) => problems.push(error.message.slice(0, 120)))
await page.goto(`${NAME}/auth/login`)
await page.evaluate(() => Promise.race([navigator.serviceWorker.ready, new Promise((resolve) => setTimeout(resolve, 8000))]).then(() => null))
await page.waitForFunction(async () => (await Promise.all((await caches.keys()).filter((key) => key.includes('shell')).map(async (key) => (await caches.open(key)).match('/__offline-shell-ready')))).some(Boolean), null, { timeout: 15000, polling: 300 }).catch(() => problems.push('no shell stored'))
await visitor.setOffline(true)
for (const path of ['/', '/shows']) {
  const from = Date.now()
  await page.goto(NAME + path, { timeout: 8000 }).catch(() => {})
  const ms = Date.now() - from
  await page.waitForTimeout(1500)
  out.offline.push({ path, ms, problems: [...problems], says: (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 90) })
}
await named.close()

for (const name of ['answer', 'return']) {
  const of = (key) => median(out[name].map((run) => run[key]))
  console.log(`${name.padEnd(8)} ${String(of('ms')).padStart(5)} ms  requests ${of('requests')}  ${of('kb')} KB  Supabase calls ${of('calls')}`)
}
for (const run of out.offline) console.log(`offline  ${run.path.padEnd(7)} ${run.ms} ms  "${run.says}"  ${run.problems.join("; ")}`)
save(`actions-${label}-${member}`, out)
