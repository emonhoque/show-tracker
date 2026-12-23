// Whether two builds answer the same: every read address, asked of both with the same member, compared value by value.
//
//   PERF_APP=<baseline> node scripts/perf/same.mjs <candidate> [members=small,ordinary,large,extreme] [filter]
//
// Then the pages that read on the server, by what they show. Object keys may be in any order; everything else must match. Clocks that move between the two requests are left out by name.
import { APP, bench, browser, signedIn } from './lib.mjs'
import { reads } from './endpoints.mjs'

const [candidate, members = 'small,ordinary,large,extreme', filter = ''] = process.argv.slice(2)
const MOVING = new Set(['readAt', 'savedAt', 'generatedAt', 'now', 'asOf'])
function difference(a, b, path = '') {
  if (a === b) return null
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return `${path}: ${JSON.stringify(a)?.slice(0, 80)} / ${JSON.stringify(b)?.slice(0, 80)}`
  if (Array.isArray(a) && a.length !== b.length) return `${path}: ${a.length} / ${b.length} entries`
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (MOVING.has(key)) continue
    const found = difference(a[key], b[key], `${path}.${key}`)
    if (found) return found
  }
  return null
}
// Pages that read on the server have no address of their own to ask: their words, pictures and links are compared instead.
const PAGES = ['/', '/profile/passport']
const shown = (html) => [...html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').matchAll(/(?:src|href|alt|aria-label)="([^"]*)"|>([^<]+)</g)]
  .map((found) => (found[1] ?? found[2]).trim()).filter((text) => text && !text.startsWith('/_next/')).sort()
const instance = await browser()
let wrong = 0, compared = 0
await Promise.all(members.split(',').map(async (member) => {
  const context = await signedIn(instance, member)
  for (const address of reads(bench)) {
    if (filter && !address.includes(filter)) continue
    // Cookies are per host, not per port, so one sign-in serves both builds.
    const [before, after] = await Promise.all([context.request.get(APP + address), context.request.get(candidate + address)])
    const found = before.status() !== after.status() ? `status ${before.status()} / ${after.status()}` : difference(await before.json(), await after.json())
    compared += 1
    if (found) { wrong += 1; console.log(`DIFFERENT ${member} ${address}: ${found}`) }
  }
  for (const page of PAGES.filter((path) => !filter || path.includes(filter))) {
    const [before, after] = await Promise.all([context.request.get(APP + page), context.request.get(candidate + page)])
    const [a, b] = [shown(await before.text()), shown(await after.text())]
    const found = before.status() !== after.status() ? `status ${before.status()} / ${after.status()}` : a.length < 20 ? `only ${a.length} things to compare` : difference(a, b)
    compared += 1
    if (found) { wrong += 1; console.log(`DIFFERENT ${member} page ${page}: ${found}`) }
  }
  await context.close()
}))
await instance.close()
console.log(`${compared} answers compared, ${wrong} different`)
process.exitCode = wrong ? 1 : 0
