// One tap or load in detail: every request with its timing, the browser's errors, and the Supabase calls behind it.
//
//   node scripts/perf/trace.mjs <from> [link selector] [member=ordinary]
import { APP, GOOD, browser, dump, signedIn, throttle } from './lib.mjs'

const [from = '/', link = '', member = 'ordinary'] = process.argv.slice(2)
const instance = await browser()
const context = await signedIn(instance, member)
const page = await context.newPage()
let zero = Date.now()
const at = () => String(Date.now() - zero).padStart(5)
page.on('console', (message) => { if (message.type() === 'error') console.log(at(), 'console', message.text().slice(0, 400)) })
page.on('pageerror', (error) => console.log(at(), 'error', String(error.stack).slice(0, 900)))
const seen = (request) => { const h = request.headers(); return `${request.method()} ${h['next-router-prefetch'] ? 'prefetch ' : h.rsc ? 'rsc ' : ''}${request.url().replace(APP, '').slice(0, 110)}` }
const quietly = (text) => !/_next\/static|\/api\/image|_next\/image/.test(text)
let on = !link
page.on('request', (request) => { const text = seen(request); if (on && quietly(text)) console.log(at(), '->', text) })
page.on('requestfinished', async (request) => { const text = seen(request); if (on && quietly(text)) console.log(at(), '<-', text, (await request.response())?.status(), Math.round((await request.sizes()).responseBodySize / 1024) + 'K') })
page.on('requestfailed', (request) => { if (on) console.log(at(), 'xx', seen(request), request.failure()?.errorText) })
if (!link) { await throttle(page, GOOD); await dump(member) }
zero = Date.now()
await page.goto(APP + from, { waitUntil: 'networkidle' })
if (link) {
  await throttle(page, GOOD)
  const target = page.locator(link).filter({ visible: true }).first()
  await target.scrollIntoViewIfNeeded(); await page.waitForTimeout(400); await dump(member)
  zero = Date.now(); on = true
  await target.click()
  await page.waitForTimeout(3500)
}
const calls = await dump(member)
const first = Math.min(...calls.map((call) => call.at))
for (const call of calls) console.log('  db', Math.round(call.at - first), '+', Math.round(call.end - call.at), 'db', Math.round(call.db), JSON.stringify(call).replace(/"(at|end|db)":[\d.]+,?/g, '').slice(0, 170))
console.log('at', page.url().replace(APP, ''), 'text', (await page.locator('main').innerText()).length)
await instance.close()
