// What a long time in use does to the server: the same addresses again and again, and after each round what the process still holds once
// its rubbish is collected. A leak is a line that keeps climbing; a cache climbs and then stays. Needs no browser.
//
//   node scripts/perf/soak.mjs <label> [rounds=12] [members=ordinary,extreme] [lanes=4]
//
// The first rounds fill what the server keeps on purpose, so `slope` is worked out over the second half only: megabytes per 1,000 requests.
// The memory of the browser over a long session is memory.mjs.
import { pages, reads } from './addresses.mjs'
import { httpSession } from './http.mjs'
import { bench, isMain, median, p95, save } from './lib.mjs'
import { slopeOf } from './results.mjs'

async function main([label = 'run', roundsText = '12', members = 'ordinary,extreme', lanesText = '4']) {
  if (!process.env.PERF_PROBE_PORT) throw new Error('soak.mjs needs a server with the probe: node scripts/perf/checkpoint.mjs <label> --only soak')
  const settled = async () => (await fetch(`http://127.0.0.1:${process.env.PERF_PROBE_PORT}/settled`)).json()
  const sessions = await Promise.all(members.split(',').map(httpSession))
  const addresses = [...reads(bench), ...Object.values(pages(bench))]
  let requests = 0
  const points = [{ round: 0, requests, ...(await settled()) }]
  for (let round = 1; round <= Number(roundsText); round++) {
    const work = sessions.flatMap((session) => addresses.map((address) => [session, address]))
    const times = []
    let failed = 0
    await Promise.all(Array.from({ length: Number(lanesText) }, async () => { for (let job = work.shift(); job; job = work.shift()) { const answer = await job[0].get(job[1]); times.push(answer.ms); if (answer.status >= 400) failed++ } }))
    requests += times.length
    points.push({ round, requests, ms: Math.round(median(times)), p95: Math.round(p95(times)), failed, ...(await settled()) })
    const p = points.at(-1)
    console.log(`round ${String(round).padStart(2)}  ${String(requests).padStart(6)} requests  ${String(p.ms).padStart(4)} ms (p95 ${p.p95})  heap ${p.heap} MB  resident ${p.rss} MB${failed ? `  ${failed} FAILED` : ''}`)
  }
  const slope = slopeOf(points)
  console.log(`second half: ${slope} MB per 1,000 requests`)
  save(`soak-${label}`, { label, slope, points })
}
if (isMain(import.meta.url)) await main(process.argv.slice(2))
