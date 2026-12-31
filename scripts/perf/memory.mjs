// What a long visit does to the browser: one page that is never reloaded goes round the tabs and a few details, and after each round the memory
// it still holds once its rubbish is collected. Emulated: a desktop Chromium with the screen of a phone. It says nothing about the limits of an iPhone.
//
//   node scripts/perf/memory.mjs <label> [rounds=20] [member=ordinary]
//
// Needs Chromium (PERF_PLAYWRIGHT, CHROMIUM_PATH), like pages.mjs.
import { APP, bench, browser, save, signedIn } from './lib.mjs'
import { slopeOf } from './results.mjs'

const [label = 'run', roundsText = '20', member = 'ordinary'] = process.argv.slice(2)
const ROUTE = ['nav a[href="/shows"]', 'main a[href^="/shows/"]:not([href^="/shows/history"])', 'nav a[href="/music"]', 'nav a[href="/profile"]', 'main a[href="/profile/badges"]', 'nav a[href="/"]']
const instance = await browser()
const context = await signedIn(instance, member)
const page = await context.newPage()
const cdp = await context.newCDPSession(page)
await cdp.send('Performance.enable')
await page.goto(`${APP}/`, { waitUntil: 'networkidle' })
const held = async () => {
  await cdp.send('HeapProfiler.collectGarbage')
  const { metrics } = await cdp.send('Performance.getMetrics')
  const of = (name) => metrics.find((metric) => metric.name === name)?.value ?? null
  return { heap: Math.round(of('JSHeapUsedSize') / 104857.6) / 10, nodes: of('Nodes'), listeners: of('JSEventListeners'), documents: of('Documents') }
}
let requests = 0
const points = [{ round: 0, requests, ...(await held()) }]
for (let round = 1; round <= Number(roundsText); round++) {
  for (const link of ROUTE) {
    await page.locator(link).filter({ visible: true }).first().click()
    await page.waitForLoadState('networkidle')
    requests++
  }
  points.push({ round, requests, ...(await held()) })
  const p = points.at(-1)
  console.log(`round ${String(round).padStart(2)}  ${p.requests} taps  heap ${p.heap} MB  ${p.nodes} nodes  ${p.listeners} listeners`)
}
const slope = slopeOf(points)
console.log(`second half: ${slope} MB per 1,000 taps`)
save(`memory-${label}`, { label, member, shows: bench.counts?.attended?.[member] ?? null, slope, points })
await instance.close()
