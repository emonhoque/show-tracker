// Where the processor time of one tap goes: the browser's own phases (script, style, layout, paint) and the heaviest functions.
//
//   node scripts/perf/cpu.mjs <from> <link selector> [member=ordinary]
//
// Build with `productionBrowserSourceMaps` off as usual: functions are named by the bundle, with a slice of their source.
import { APP, GOOD, browser, signedIn, throttle } from './lib.mjs'

const [from, link, member = 'ordinary'] = process.argv.slice(2)
const instance = await browser()
const context = await signedIn(instance, member)
const page = await context.newPage()
await page.goto(APP + from, { waitUntil: 'networkidle' })
const cdp = await context.newCDPSession(page)
await throttle(page, GOOD)
const target = page.locator(link).filter({ visible: true }).first()
await target.scrollIntoViewIfNeeded(); await page.waitForTimeout(500)
const events = []
cdp.on('Tracing.dataCollected', ({ value }) => events.push(...value))
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 400 })
await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline', transferMode: 'ReportEvents' })
await cdp.send('Profiler.start')
await target.click()
await page.waitForTimeout(4000)
const { profile } = await cdp.send('Profiler.stop')
const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve)); await cdp.send('Tracing.end'); await done

const phases = {}
for (const event of events) if (event.ph === 'X' && /^(FunctionCall|EvaluateScript|UpdateLayoutTree|Layout|PrePaint|Paint|Layerize|Commit|ParseHTML|HitTest|MajorGC|MinorGC|V8\.GC.*|RunMicrotasks|TimerFire|FireAnimationFrame|Decode Image|RasterTask|CompositeLayers|IntersectionObserverController::computeIntersections)$/.test(event.name)) {
  const phase = phases[event.name] ??= { ms: 0, count: 0, max: 0 }
  phase.ms += event.dur / 1000
  phase.count++
  phase.max = Math.max(phase.max, event.dur / 1000)
}
console.log(Object.entries(phases).sort((a, b) => b[1].ms - a[1].ms).map(([name, { ms, count, max }]) => `${name} ${Math.round(ms)}ms ×${count} (max ${Math.round(max)})`).join('\n'))

const nodes = new Map(profile.nodes.map((node) => [node.id, { ...node, self: 0 }]))
profile.samples.forEach((id, index) => { nodes.get(id).self += profile.timeDeltas[index] / 1000 })
const parent = new Map(); for (const node of nodes.values()) for (const child of node.children ?? []) parent.set(child, node.id)
const key = ({ callFrame: f }) => `${f.functionName || '(anonymous)'} ${f.url.split('/').pop()}:${f.lineNumber}:${f.columnNumber}`
const own = {}, total = {}
for (const node of nodes.values()) {
  if (!node.self) continue
  own[key(node)] = (own[key(node)] ?? 0) + node.self
  const seen = new Set()
  for (let at = node.id; at !== undefined; at = parent.get(at)) { const name = key(nodes.get(at)); if (!seen.has(name)) { seen.add(name); total[name] = (total[name] ?? 0) + node.self } }
}
const sources = new Map()
const source = async (name) => {
  const [, file, line, column] = /^.* (\S*):(-?\d+):(-?\d+)$/.exec(name) ?? []
  if (!file) return ''
  const url = profile.nodes.find((node) => node.callFrame.url.endsWith(file))?.callFrame.url
  if (!url?.startsWith('http')) return ''
  if (!sources.has(url)) sources.set(url, (await (await fetch(url)).text()).split('\n'))
  return (sources.get(url)[line] ?? '').slice(+column, +column + 110).replaceAll('\n', ' ')
}
for (const [title, table] of [['OWN', own], ['TOTAL', total]]) {
  console.log(`\n${title}`)
  for (const [name, ms] of Object.entries(table).sort((a, b) => b[1] - a[1]).slice(0, title === 'OWN' ? 30 : 60)) console.log(`${String(Math.round(ms)).padStart(5)}  ${name}  ${await source(name)}`)
}
await instance.close()
