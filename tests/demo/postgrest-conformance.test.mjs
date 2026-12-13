// Demo Mode (TD-01b): every Supabase table read the application makes must translate and run in the demo. The demo answers
// PostgREST requests itself (lib/demo/postgrest.ts) against the real migrations, so a new query shape the translator does
// not support would break a demo page without breaking production. This test finds each `.from('table')…select('…')`
// in the application, translates it as a GET and runs it as a signed-in member, which catches unsupported syntax and
// unknown columns or relations. RPCs and writes are covered by tests/demo/engine.test.mjs and demo/verify.mjs.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { buildDemoDatabase } from '../../demo/database.mjs'

const { Translator } = await import('../../lib/demo/postgrest.ts')
const root = new URL('../../', import.meta.url)
const walk = (dir) => readdirSync(new URL(dir, root)).flatMap((name) => {
  const rel = join(dir, name).replaceAll('\\', '/')
  return statSync(new URL(rel, root)).isDirectory() ? walk(rel) : [rel]
}).filter((path) => /\.(ts|tsx)$/.test(path) && !path.startsWith('lib/demo/'))
const sources = [...walk('app'), ...walk('lib'), ...walk('components')].map((path) => ({ path, text: readFileSync(new URL(path, root), 'utf8') }))

/** String constants (plain or template) across the application, resolved through one another, for `${NAME}` selects. */
function stringConstants() {
  const raw = new Map()
  for (const { text } of sources) {
    for (const m of text.matchAll(/(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(['`])((?:(?!\2)[^\\]|\\.)*)\2\s*(?:as const)?\s*[\n;]/g)) {
      if (!raw.has(m[1])) raw.set(m[1], m[3])
    }
  }
  const resolve = (value, depth = 0) => depth > 5 ? null : value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all, name) => {
    const next = raw.get(name)
    return next === undefined ? all : resolve(next, depth + 1) ?? all
  })
  return { resolve }
}

function appSelects() {
  const { resolve } = stringConstants()
  const found = []
  const skipped = []
  for (const { path, text } of sources) {
    const pattern = /\.from\(\s*'([a-z_]+)'\s*\)((?:(?!\.from\()[\s\S]){0,600}?)\.select\(\s*(['`])((?:(?!\3)[^\\]|\\.)*)\3/g
    for (const m of text.matchAll(pattern)) {
      const select = resolve(m[4]).replace(/\s+/g, ' ').trim()
      if (select.includes('${')) skipped.push(`${path}: ${m[1]} ${select}`)
      else found.push({ path, table: m[1], select })
    }
  }
  return { found, skipped }
}

const MEMBER = '12300000-0000-4000-8000-000000000001'

/** Runs one translated statement with PostgREST's role and claims, always rolled back. Returns the error, if any. */
async function run(db, statement, role) {
  await db.exec('begin')
  try {
    await db.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`,
      [JSON.stringify({ sub: MEMBER, role, aal: 'aal1', amr: [{ method: 'password' }] }), MEMBER])
    await db.exec(`set local role ${role}`)
    await db.query(statement.sql, statement.params)
    return null
  } catch (error) {
    return error
  } finally {
    await db.exec('rollback')
  }
}

test('every table read in the application translates and runs against the demo database', async (t) => {
  const { found, skipped } = appSelects()
  assert.ok(found.length >= 120, `expected the application's selects to be found (found ${found.length})`)
  assert.ok(skipped.length <= 10, `too many selects could not be resolved statically:\n${skipped.join('\n')}`)
  t.diagnostic(`${found.length} application selects translated and run; ${skipped.length} built dynamically and skipped`)

  const { db, introspection } = await buildDemoDatabase({ today: '2026-12-13' })
  const translator = new Translator(introspection)
  const failures = []
  try {
    const seen = new Set()
    for (const { path, table, select } of found) {
      const key = `${table}?${select}`
      if (seen.has(key)) continue
      seen.add(key)
      let statement
      try {
        const url = new URL(`https://demo.show-tracker.invalid/rest/v1/${table}`)
        url.searchParams.set('select', select)
        url.searchParams.set('limit', '3')
        statement = translator.translate('GET', url, new Headers({ Accept: 'application/json', Prefer: 'count=exact' }), null)
      } catch (error) {
        failures.push(`${path}: ${table} select=${select} :: translate: ${error.message}`)
        continue
      }
      // As a member first; tables only the server's service-role client reads are then read as service_role.
      let error = await run(db, statement, 'authenticated')
      if (error?.code === '42501') error = await run(db, statement, 'service_role')
      if (error) failures.push(`${path}: ${table} select=${select} :: ${error.message}`)
    }
  } finally {
    await db.close()
  }
  assert.deepEqual(failures, [], failures.join('\n'))
})
