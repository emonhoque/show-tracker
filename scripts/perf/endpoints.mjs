// What each API request and each page costs the server and the database: Supabase calls, how many of them run one after another, how many
// repeat an earlier one, the database's own time, processor time, the size of the answer and the wait. Needs no browser.
//
//   node scripts/perf/endpoints.mjs <label> [members=ordinary,extreme] [reps=5] [filter] [all|api|page]
//
// Requests go one at a time to a production build, with the session of the member. `rounds` is the portable figure: times the round trip of the
// hosted database, it is the least a member can wait. `first` is the first request for the address since the measurement began (what the server
// has not compiled or kept yet); the medians are of the repetitions after it. `cpu` needs the probe (checkpoint.mjs starts the server with it).
// Pages are measured as documents: what the browser does with them afterwards is pages.mjs.
import { nameOf, pages, reads } from './addresses.mjs'
import { httpSession } from './http.mjs'
import { bench, depth, dump, isMain, median, p95, repeats, save } from './lib.mjs'
import { psql } from './stack.mjs'

const PROBE = process.env.PERF_PROBE_PORT ? `http://127.0.0.1:${process.env.PERF_PROBE_PORT}` : null
const cpu = async () => (PROBE ? (await (await fetch(`${PROBE}/usage`)).json()).cpu : 0)

/** The statements the database spent its time on since the last reset, without their values. */
const statements = () => JSON.parse(psql(`select coalesce(json_agg(x), '[]') from (select left(regexp_replace(query, '\\s+', ' ', 'g'), 700) as query, calls, round(total_exec_time::numeric, 1) as total, round(mean_exec_time::numeric, 2) as mean,
  round(max_exec_time::numeric, 1) as max, rows, shared_blks_hit + shared_blks_read as blocks from extensions.pg_stat_statements where query !~* 'pg_stat_statements|^(begin|commit|set|select set_config)' order by total_exec_time desc limit 40) x`))

async function main([label = 'run', members = 'ordinary,extreme', repsText = '5', filter = '', kind = 'all']) {
  const addresses = [
    ...(kind === 'page' ? [] : reads(bench).map((address) => [nameOf(address, bench), address])),
    ...(kind === 'api' ? [] : Object.entries(pages(bench)).map(([name, address]) => [`page ${name}`, address])),
  ].filter(([name, address]) => !filter || name.includes(filter) || address.includes(filter))
  const out = {}
  psql('select extensions.pg_stat_statements_reset()')
  // One member after the other: the processor time of the server belongs to one request at a time.
  for (const member of members.split(',')) {
    const session = await httpSession(member)
    out[member] = {}
    for (const [name, address] of addresses) {
      const runs = []
      for (let i = 0; i <= Number(repsText); i++) {
        await dump(member)
        const before = await cpu()
        const answer = await session.get(address)
        const used = (await cpu()) - before
        const rows = await dump(member)
        runs.push({ ms: answer.ms, ttfb: answer.first, status: answer.status, kb: answer.bytes / 1024, wire: answer.wire / 1024, cpu: used, calls: rows.length, rounds: depth(rows), again: repeats(rows.map((r) => `${r.kind}?${r.query}`)),
          db: rows.reduce((sum, r) => sum + r.db, 0), slowest: Math.max(0, ...rows.map((r) => r.db)), read: rows.reduce((sum, r) => sum + r.bytes, 0) / 1024, kinds: rows.map((r) => r.kind) })
      }
      const [first, ...rest] = runs
      const of = (key) => median(rest.map((r) => r[key]))
      const r = (out[member][name] = { status: rest[0].status, ms: Math.round(of('ms')), p95: Math.round(p95(rest.map((x) => x.ms))), ttfb: Math.round(of('ttfb')), first: Math.round(first.ms), rounds: of('rounds'), calls: of('calls'), again: of('again'), firstCalls: first.calls,
        db: Math.round(of('db')), slowest: Math.round(of('slowest')), cpu: PROBE ? Math.round(of('cpu')) : null, kb: +of('kb').toFixed(1), wireKb: +of('wire').toFixed(1), readKb: Math.round(of('read')), kinds: rest.at(-1).kinds })
      if (r.status >= 400) console.log(`${member} ${name}: status ${r.status}, not a measurement`)
      console.log(`${member.padEnd(9)}${name.padEnd(46)}${String(r.status).padEnd(5)}${String(r.ms).padStart(5)} ms (p95 ${r.p95}, first ${r.first})  rounds ${r.rounds}  calls ${String(r.calls).padStart(2)} (${r.again} again)  db ${String(r.db).padStart(4)} (max ${r.slowest})  cpu ${r.cpu ?? '-'}  ${r.kb} KB (${r.wireKb} sent), read ${r.readKb} KB`)
    }
  }
  save(`endpoints-${label}`, { label, reps: Number(repsText), out, statements: statements() })
}
if (isMain(import.meta.url)) await main(process.argv.slice(2))
