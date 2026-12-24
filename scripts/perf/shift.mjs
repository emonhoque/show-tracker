// What a tap shows and when: how much of the final screen each moment had, every layout shift with what moved, and long tasks.
//
//   node scripts/perf/shift.mjs <from> [link selector; '' loads the page itself] [member=ordinary]
import { APP, GOOD, browser, signedIn, throttle } from './lib.mjs'

const [from, link = '', member = 'ordinary'] = process.argv.slice(2)
const instance = await browser()
const context = await signedIn(instance, member)
await context.addInitScript(() => {
  const w = (window.__w = { rows: [], press: 0 })
  const name = (node) => (node instanceof Element ? `${node.tagName.toLowerCase()}.${String(node.className?.baseVal ?? node.className).split(' ').slice(0, 2).join('.')}` : node?.nodeName)
  addEventListener('pointerdown', () => { w.press = performance.now() }, true)
  new PerformanceObserver((list) => list.getEntries().forEach((e) => w.rows.push([e.startTime, `shift ${e.value.toFixed(3)}${e.hadRecentInput ? ' (input)' : ''} ${e.sources.map((s) => `${name(s.node)} ${Math.round(s.previousRect.y)}→${Math.round(s.currentRect.y)} h${Math.round(s.previousRect.height)}→${Math.round(s.currentRect.height)}`).join(' | ')}`]))).observe({ type: 'layout-shift', buffered: true })
  new PerformanceObserver((list) => list.getEntries().forEach((e) => w.rows.push([e.startTime, `long ${Math.round(e.duration)}ms`]))).observe({ type: 'longtask', buffered: true })
  let last = '', queued = false
  new MutationObserver(() => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      const text = document.querySelector('main')?.textContent ?? ''
      if (text !== last) w.rows.push([performance.now(), `text ${location.pathname} ${text.length}  first change: ${JSON.stringify(text.slice([...text].findIndex((c, i) => c !== last[i])).slice(0, 60))}`])
      last = text
    })
  }).observe(document, { childList: true, subtree: true, characterData: true })
})
const page = await context.newPage()
if (!link) await throttle(page, GOOD)
await page.goto(APP + from, { waitUntil: 'networkidle' })
if (link) {
  await throttle(page, GOOD)
  const target = page.locator(link).filter({ visible: true }).first()
  await target.scrollIntoViewIfNeeded(); await page.waitForTimeout(500)
  await target.click()
}
await page.waitForTimeout(3500)
const { rows, press } = await page.evaluate(() => window.__w)
for (const [at, text] of rows.filter(([at]) => at >= press - 5).sort((a, b) => a[0] - b[0])) console.log(String(Math.round(at - press)).padStart(5), text)
await instance.close()
