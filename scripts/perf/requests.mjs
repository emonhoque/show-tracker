// Which requests does the application send, and when, on opening a page and after each tap?
//
//   node scripts/perf/requests.mjs <from> [link selector ...]          PERF_MEMBER=ordinary4 names the member
//
// One line for each request that is not a static file: milliseconds since the start, method, address, whether the router asked for a page (rsc),
// for a tab's frame alone (FRAME) or for a link ahead of time (its prefetch mark). Errors of the page are printed as well.
// In Git Bash set MSYS_NO_PATHCONV=1, or `/` becomes a folder of this computer.
import { APP, browser, signedIn } from './lib.mjs'

const [from, ...links] = process.argv.slice(2)
if (!from?.startsWith('/')) throw new Error('Usage: requests.mjs <path> [link selector ...]')
const instance = await browser()
const page = await (await signedIn(instance, process.env.PERF_MEMBER ?? 'ordinary4')).newPage()
const start = Date.now()
page.on('request', (request) => {
  const headers = request.headers()
  if (/_next|image|\.js|\.css|woff/.test(request.url())) return
  console.log(String(Date.now() - start).padStart(6), request.method(), request.url().replace(APP, '').slice(0, 110),
    headers.rsc ? 'rsc' : '', headers['x-show-tracker-frame'] ? 'FRAME' : '', headers['next-router-prefetch'] ?? '')
})
page.on('console', (message) => { if (message.type() === 'error') console.log('console', message.text().slice(0, 300)) })
page.on('pageerror', (error) => console.log('page error', String(error.stack).slice(0, 600)))
await page.goto(APP + from)
await page.waitForTimeout(4000) // what follows a page in idle time comes as well
for (const link of links) {
  console.log('--- press', link)
  await page.locator(link).filter({ visible: true }).first().click()
  await page.waitForTimeout(2500)
}
await instance.close?.()
process.exit(0)
