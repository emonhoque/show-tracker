// What each API request costs: Supabase calls, how many of them run one after another, the database's own time, the size of the answer and the wait.
//
//   node scripts/perf/endpoints.mjs <label> [members=ordinary,extreme] [reps=5] [filter]
//
// Requests go one at a time to a production build, with the session of the member. `rounds` is the portable figure: times the round trip of the
// hosted database, it is the least a member can wait.
import { APP, bench, browser, depth, dump, isMain, median, p95, save, signedIn } from './lib.mjs'

/** Every address a member's pages read. */
export function reads({ show, past, festivalDay, festival, group, venue, artist }) {
  const day = new Date(Date.now() + 864e5).toISOString().slice(0, 7)
  const year = new Date().getFullYear()
  return [
  '/api/profile', '/api/profile/preferences', '/api/profile/overview', '/api/profile/expense-visibility', '/api/shows/upcoming', '/api/shows/past',
  '/api/shows/past?search=night', `/api/shows/month?month=${day}`, `/api/shows/${show.id}`, `/api/shows/${past.id}`, `/api/shows/${show.id}/costs`, `/api/shows/${show.id}/presales`,
  `/api/shows/${festivalDay.id}/companion`, '/api/companion', `/api/series/${group.id}`, `/api/series/${festival.id}`, `/api/series/${festival.id}/festival`, `/api/series/${group.id}/costs`,
  `/api/artists/${artist.id}`, `/api/artists/${artist.id}/spotify`, `/api/venues/${venue.id}`, `/api/venues/${venue.id}?view=page`, '/api/releases', '/api/notifications', '/api/badges', '/api/goals', '/api/bucket-list', '/api/merch', '/api/merch/stats',
  '/api/my-shows', '/api/my-shows?year=all', '/api/costs/shows', '/api/costs/shows?year=all&include=summary', '/api/costs/summary', '/api/costs/summary?year=all', `/api/recap?year=${year}`, '/api/recap?year=all', '/api/offline/snapshot', '/api/calendar/subscription', '/api/search?q=synthetic', `/api/rsvps/${show.id}`,
]
}

async function main([label = 'run', members = 'ordinary,extreme', repsText = '5', filter = '']) {
const { past, festival } = bench
const GET = reads(bench)
const out = {}
const instance = await browser()
// The members side by side: the proxy keeps their calls apart.
await Promise.all(members.split(',').map(async (member) => {
  const context = await signedIn(instance, member)
  out[member] = {}
  for (const path of GET) {
    if (filter && !path.includes(filter)) continue
    const runs = []
    for (let i = 0; i <= Number(repsText); i++) {
      await dump(member)
      const started = performance.now()
      const answer = await context.request.get(APP + path)
      const body = await answer.body()
      const ms = performance.now() - started
      const rows = await dump(member)
      if (i > 0) runs.push({ ms, status: answer.status(), kb: body.length / 1024, calls: rows.length, rounds: depth(rows), db: rows.reduce((sum, r) => sum + r.db, 0), slowest: Math.max(0, ...rows.map((r) => r.db)), read: rows.reduce((sum, r) => sum + r.bytes, 0) / 1024, kinds: rows.map((r) => r.kind) })
    }
    const of = (key) => median(runs.map((r) => r[key]))
    const name = path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, ':id')
    const key = path.includes(past.id) ? '/api/shows/:past' : path.includes(festival.id) ? name.replace(':id', ':festival') : name
    out[member][key] = { status: runs[0].status, ms: Math.round(of('ms')), p95: Math.round(p95(runs.map((r) => r.ms))), rounds: of('rounds'), calls: of('calls'), db: Math.round(of('db')), slowest: Math.round(of('slowest')), kb: +of('kb').toFixed(1), readKb: Math.round(of('read')), kinds: runs.at(-1).kinds }
    const r = out[member][key]
    console.log(`${member.padEnd(9)}${key.padEnd(42)}${String(r.status).padEnd(5)}${String(r.ms).padStart(5)} ms (p95 ${r.p95})  rounds ${r.rounds}  calls ${String(r.calls).padStart(2)}  db ${String(r.db).padStart(4)} (max ${r.slowest})  ${r.kb} KB, read ${r.readKb} KB`)
  }
  await context.close()
}))
await instance.close()
save(`endpoints-${label}`, { label, reps: Number(repsText), out })
}
if (isMain(import.meta.url)) await main(process.argv.slice(2))
