// Only the correctness of the ways, on the PostgreSQL that comes with the application's own packages (PGlite). It needs no installed server and measures nothing.
//
//   node scripts/perf/feature-usage/correct.mjs [scale]        (1 without a number)
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { SCENARIOS, access, scenario, surprise } from './check.mjs'
import { SCHEMA } from './sources.mjs'

const scale = Number(process.argv[2] ?? 1)
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
const pglite = new PGlite({ extensions: { pgcrypto, unaccent, uuid_ossp } })
const migrations = new URL('../../../supabase/migrations/', import.meta.url)
for (const sql of [read('stubs.sql'), ...readdirSync(migrations).filter((file) => file.endsWith('.sql')).sort().map((file) => readFileSync(new URL(file, migrations), 'utf8')), read('seed.sql').replaceAll('__N__', scale), SCHEMA,
  "do $do$ begin perform bench.rebuild(); perform bench.use('totals', 'split', 'members'); end $do$;"]) await pglite.exec(sql)
const db = { json: async (sql) => (await pglite.exec(sql)).flatMap(({ rows }) => rows.map((row) => Object.values(row)[0])) }

const problems = []
for (const each of SCENARIOS) {
  const { wrong } = await scenario(db, each), found = surprise(each, wrong)
  problems.push(...found)
  console.log(found.length ? 'FAIL' : 'ok  ', each.name, each.why ? `(${each.drifts ? 'known to drift' : 'may drift'}: ${(each.drifts ?? each.mayDrift).join(', ')}; ${each.why})` : '')
}
const { got, names } = await access(db)
for (const [who, options] of Object.entries(got)) { if (options) problems.push(`${who} can read ${options}`); console.log(options ? 'FAIL' : 'ok  ', `${who} is refused`) }
if (names) problems.push('an answer names somebody')
console.log(names ? 'FAIL' : 'ok  ', 'no answer holds a name, an address or an identifier')
console.log((await pglite.query('select version()')).rows[0].version.split(' on ')[0], `${scale}x`)
if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1 }
await pglite.close()
