// What a member waits for: full page loads, and taps inside the application.
//
//   node scripts/perf/pages.mjs <label> [load|tap|both] [member=ordinary] [reps=3] [filter] [good|slow|recent|real|real-recent] [lanes=4]
//
// Lanes share the work: the member and the copies `stack.mjs clone` made of them (ordinary2 ...) each take scenarios until none is left.
//
// `screen` is the time until nine tenths of the text that ends up in the first screen is there: what the member looks at. `content` is the same for
// the whole of <main>, the part below the screen included. A skeleton or a spinner has no text, so it never counts. For a tap the clock starts at the press. `feedback` is the first change on the screen after the press. Run it against a production build.
import { APP, GOOD, REAL, REAL_RECENT, RECENT, SLOW, STATE, bench, browser, dump, median, p95, save, signedIn, throttle } from './lib.mjs'

const [label = 'run', what = 'both', measured = 'ordinary', repsText = '3', filter = '', profileName = 'good', lanesText = '4'] = process.argv.slice(2)
/** PERF_TOUCH_MS: how long a finger rests on a link before it lifts (a tap is timed from the lift). */
const touchMs = Number(process.env.PERF_TOUCH_MS ?? 0)
/** PERF_FRESH=1: the device holds no answers from an earlier opening (lib/kept); otherwise every run after the first finds them. */
const fresh = process.env.PERF_FRESH === '1'
const reps = Number(repsText)
const profile = { slow: SLOW, recent: RECENT, real: REAL, 'real-recent': REAL_RECENT }[profileName] ?? GOOD
const { show, past, festival, group, venue, artist } = bench
const LOADS = {
  home: '/', shows: '/shows', show: `/shows/${show.slug}`, 'past show': `/shows/${past.slug}`, artist: `/artists/${artist.slug}`, venue: `/venues/${venue.slug}`,
  group: `/series/${group.slug}`, festival: `/series/${festival.slug}/festival`, music: '/music', profile: '/profile', 'my shows': '/shows/history', badges: '/profile/badges',
  recap: '/profile/recap', goals: '/profile/goals', merch: '/profile/merch', passport: '/profile/passport', notifications: '/notifications', concert: '/companion',
  member: bench.memberPage ?? '/member/benchlarge', settings: '/profile/settings',
}
// From a page, the link to press, and whether the target was opened before in the same visit.
const TAPS = [
  ['home > shows', '/', 'nav a[href="/shows"]'], ['home > music', '/', 'nav a[href="/music"]'], ['home > profile', '/', 'nav a[href="/profile"]'],
  ['shows > home', '/shows', 'nav a[href="/"]'], ['shows > show', '/shows', 'main a[href^="/shows/"]:not([href^="/shows/history"])'],
  ['show > artist', `/shows/${show.slug}`, 'main a[href^="/artists/"]'], ['show > venue', `/shows/${show.slug}`, 'main a[href^="/venues/"]'],
  ['home > goals', '/', 'main a[href^="/profile/goals"]'], ['profile > badges', '/profile', 'main a[href="/profile/badges"]'],
  ['profile > recap', '/profile', 'main a[href^="/profile/recap"]'], ['profile > goals', '/profile', 'main a[href^="/profile/goals"]'],
  ['show > back to shows', '/shows', 'main a[href^="/shows/"]:not([href^="/shows/history"])', 'back'],
  ['shows again', '/', 'nav a[href="/shows"]', 'again'], ['home again', '/shows', 'nav a[href="/"]', 'again'],
  // The application opened on Home, another tab, and Home once more: the last tap is timed.
  ['home > shows > home', '/', 'nav a[href="/shows"]', 'return'], ['home > music > home', '/', 'nav a[href="/music"]', 'return'],
]

/** Runs in the page: samples the text of <main>, and watches paints, shifts and long tasks. */
const watch = () => {
  const w = (window.__perf = { samples: [], shift: 0, long: [], lcp: 0, fcp: 0, press: 0, feedback: 0 })
  const note = () => {
    const main = document.querySelector('main')
    const text = main ? main.textContent : ''
    const last = w.samples.at(-1)
    if (!last || last.text !== text || last.path !== location.pathname) w.samples.push({ at: performance.now(), size: text.length, text, path: location.pathname })
  }
  let queued = false
  new MutationObserver(() => {
    if (w.press && !w.feedback) w.feedback = performance.now()
    if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; note() }) }
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'data-pending', 'aria-current', 'aria-busy', 'style'] })
  const on = (type, read) => { try { new PerformanceObserver((list) => list.getEntries().forEach(read)).observe({ type, buffered: true }) } catch { /* not in this browser */ } }
  on('layout-shift', (e) => { if (!e.hadRecentInput && e.startTime >= w.press) w.shift += e.value })
  on('longtask', (e) => w.long.push({ at: e.startTime, ms: e.duration }))
  on('largest-contentful-paint', (e) => { w.lcp = e.startTime })
  on('paint', (e) => { if (e.name === 'first-contentful-paint') w.fcp = e.startTime })
  addEventListener('pointerdown', () => { w.shift = 0; w.press = performance.now(); w.feedback = 0 }, true)
}

/** Runs in the page at the end: the state, with for every sample how much of the text now in the first screen it already held. */
const collect = () => {
  const { samples, ...rest } = window.__perf
  const main = document.querySelector('main'), words = []
  if (main) for (const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT); walk.nextNode();) {
    const node = walk.currentNode, text = node.data.trim(), box = node.parentElement.getBoundingClientRect()
    if (text.length > 2 && box.width > 2 && box.height > 2 && box.top < innerHeight && box.bottom > 0) words.push(text)
  }
  return { ...rest, nodes: document.querySelectorAll('*').length, ttfb: performance.getEntriesByType('navigation')[0]?.responseStart ?? 0,
    samples: samples.map(({ at, size, text, path }) => ({ at, size, path, seen: words.length ? words.filter((word) => text.includes(word)).length / words.length : 1 })) }
}

/** Waits until nothing has been asked for and the text has not changed for a while. */
async function quiet(page, traffic, ms = 700, limit = 15000) {
  const started = Date.now()
  let last = Date.now(), seen = ''
  while (Date.now() - started < limit) {
    // The page answers only once its main thread is free: the time that took is not a quiet time.
    const asked = Date.now()
    const samples = await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(window.__perf?.samples.length ?? 0)))).catch(() => 0)
    const now = `${traffic.open}:${traffic.rows.length}:${samples}`
    if (now !== seen || traffic.open > 0 || Date.now() - asked > 120) { seen = now; last = Date.now() }
    if (Date.now() - last > ms) return
    await page.waitForTimeout(60)
  }
}

async function record(page) {
  const traffic = { open: 0, rows: [] }
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  const live = new Map()
  cdp.on('Network.requestWillBeSent', ({ requestId, request, type }) => {
    // The Preview's own toolbar sends an OPTIONS request that never ends.
    if (!request.url.startsWith(APP) || request.method === 'OPTIONS') return
    const path = request.url.slice(APP.length), h = Object.fromEntries(Object.entries(request.headers).map(([k, v]) => [k.toLowerCase(), v]))
    const kind = h['next-router-prefetch'] || h['next-router-segment-prefetch'] || h.purpose === 'prefetch' ? 'prefetch' : h.rsc ? 'rsc' : path.startsWith('/api/image-proxy') || path.startsWith('/_next/image') || type === 'Image' ? 'image'
      : path.startsWith('/api/') ? 'api' : /\.js(\?|$)/.test(path) ? 'js' : /\.css(\?|$)/.test(path) ? 'css' : type === 'Document' ? 'document' : 'other'
    // A redirect is announced again under the same id: it is still one request.
    if (!live.has(requestId)) traffic.open++
    live.set(requestId, { path, kind, method: request.method })
  })
  const end = (requestId, bytes) => { const row = live.get(requestId); if (!row) return; live.delete(requestId); traffic.open--; traffic.rows.push({ ...row, bytes }) }
  cdp.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => end(requestId, encodedDataLength))
  cdp.on('Network.loadingFailed', ({ requestId }) => end(requestId, 0))
  return traffic
}

const summary = (traffic, calls) => {
  const of = (kind) => traffic.rows.filter((r) => r.kind === kind)
  const kb = (kind) => Math.round(of(kind).reduce((sum, r) => sum + r.bytes, 0) / 1024)
  return { requests: traffic.rows.length, api: of('api').length, apiKb: kb('api'), prefetch: of('prefetch').length, prefetchKb: kb('prefetch'), rsc: of('rsc').length, rscKb: kb('rsc') + kb('document'), js: kb('js'), jsFiles: of('js').length, css: kb('css'), images: of('image').length, imageKb: kb('image'),
    supabase: calls.length, db: Math.round(calls.reduce((sum, r) => sum + r.db, 0)), apis: of('api').map((r) => `${r.method === 'GET' ? '' : r.method + ' '}${r.path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id').slice(0, 70)}`) }
}

function contentTime(state, from, path) {
  const rows = state.samples.filter((s) => s.at >= from && (path === undefined || s.path === path))
  const final = rows.at(-1)?.size ?? 0
  // The first moment from which the page keeps at least nine tenths of its final text.
  let at = null
  for (const row of rows) { if (row.size >= final * 0.9) at ??= row.at; else at = null }
  let screen = null
  for (const row of rows) { if (row.seen >= 0.9) screen ??= row.at; else screen = null }
  return { screen: screen === null ? null : screen - from, content: at === null ? null : at - from, text: final }
}

const instance = await browser()
const out = { load: {}, tap: {} }
const lanes = [measured, ...Object.keys(bench.users).filter((name) => new RegExp(`^${measured}\\d+$`).test(name))].slice(0, Number(lanesText))
const line = (name, r) => console.log(`${name.padEnd(22)}screen ${String(r.screen).padStart(5)} (p95 ${r.screenP95})  content ${String(r.content).padStart(5)}  ${r.fcp !== undefined ? `ttfb ${r.ttfb} fcp ${r.fcp} lcp ${r.lcp}` : `feedback ${r.feedback}`}  long ${r.long}  cls ${r.shift}  api ${r.api}/${r.apiKb}K  prefetch ${r.prefetch}/${r.prefetchKb}K  js ${r.js}K  img ${r.images}/${r.imageKb}K  supabase ${r.supabase} (db ${r.db})  nodes ${r.nodes}`)
const fold = (runs) => {
  const r = {}
  for (const key of Object.keys(runs[0])) r[key] = typeof runs[0][key] === 'number' || runs[0][key] === null ? (key === 'shift' ? +median(runs.map((x) => x[key])).toFixed(3) : Math.round(median(runs.map((x) => x[key])) ?? -1)) : runs.at(-1)[key]
  r.screenP95 = Math.round(p95(runs.map((x) => x.screen)) ?? -1)
  return r
}

async function load(context, member, name, path) {
  const runs = []
  for (let i = 0; i < reps; i++) {
    const page = await context.newPage()
    const traffic = await record(page)
    if (fresh) await (await context.newCDPSession(page)).send('Storage.clearDataForOrigin', { origin: APP, storageTypes: 'indexeddb' })
    await throttle(page, profile)
    await (await context.newCDPSession(page)).send('Network.clearBrowserCache')
    await dump(member)
    await page.goto(APP + path, { waitUntil: 'commit' })
    await quiet(page, traffic)
    const state = await page.evaluate(collect)
    const last = state.samples.at(-1)
    runs.push({ ...contentTime(state, 0, last?.path), ttfb: state.ttfb, fcp: state.fcp, lcp: state.lcp, shift: state.shift, long: state.long.reduce((sum, t) => sum + Math.max(0, t.ms - 50), 0), nodes: state.nodes, ...summary(traffic, await dump(member)) })
    await page.close()
  }
  line(name, (out.load[name] = fold(runs)))
}

async function tap(context, member, name, from, link, mode) {
  const runs = []
  for (let i = 0; i < reps; i++) {
    const page = await context.newPage()
    const traffic = await record(page)
    if (fresh) await (await context.newCDPSession(page)).send('Storage.clearDataForOrigin', { origin: APP, storageTypes: 'indexeddb' })
    await page.goto(APP + from, { waitUntil: 'commit' })
    await quiet(page, traffic)
    await throttle(page, profile)
    const press = async (to = link) => { const target = page.locator(to).filter({ visible: true }).first(); await target.scrollIntoViewIfNeeded({ timeout: 6000 }); await page.waitForTimeout(400); traffic.rows.length = 0; await dump(member); if (touchMs) { await target.dispatchEvent('touchstart'); await target.dispatchEvent('pointerdown'); await page.waitForTimeout(touchMs) } await target.click() }
    try {
      await press()
      let from0 = null
      if (mode) {
        await quiet(page, traffic)
        if (mode === 'again') { await page.locator(`nav a[href="${from}"]`).filter({ visible: true }).first().click(); await quiet(page, traffic); await press() }
        else if (mode === 'return') await press(`nav a[href="${from}"]`)
        else { traffic.rows.length = 0; await dump(member); from0 = await page.evaluate(() => { const at = performance.now(); window.__perf.press = at; window.__perf.feedback = 0; history.back(); return at }) }
      }
      await quiet(page, traffic)
      const state = await page.evaluate(collect)
      const at = from0 ?? state.press
      runs.push({ ...contentTime(state, at, state.samples.at(-1).path), feedback: state.feedback - at, shift: state.shift, long: state.long.filter((t) => t.at >= at).reduce((sum, t) => sum + Math.max(0, t.ms - 50), 0), nodes: state.nodes, ...summary(traffic, await dump(member)) })
    } catch (error) { console.log(name, 'failed:', String(error).split('\n')[0]) }
    await page.close()
  }
  if (runs.length) line(name, (out.tap[name] = fold(runs)))
}

/** `=show` means that one page only; `show` every page with the word in its name. */
const wanted = (name) => !filter || (filter.startsWith('=') ? name === filter.slice(1) : name.includes(filter))
const jobs = [...(what === 'tap' ? [] : Object.entries(LOADS).filter(([name]) => wanted(name)).map((args) => [load, ...args])), ...(what === 'load' ? [] : TAPS.filter(([name]) => wanted(name)).map((args) => [tap, ...args]))]
await Promise.all(lanes.map(async (member) => {
  const context = await signedIn(instance, member)
  await context.addInitScript(watch)
  for (let job = jobs.shift(); job; job = jobs.shift()) await job[0](context, member, ...job.slice(1)).catch((error) => console.log(job[1], 'failed:', String(error).split('\n')[0]))
  // A sign-in renews itself while it is used, and the old one stops working: keep the newest.
  if (STATE) await context.storageState({ path: STATE })
}))
await instance.close()
save(`pages-${label}-${measured}`, { label, member: measured, lanes: lanes.length, reps, profile, ...out })
