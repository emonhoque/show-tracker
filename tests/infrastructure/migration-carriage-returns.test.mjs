// Carriage returns must never reach a function body (DR-144). Two doors are closed: a migration file saved with CRLF
// endings, checked here on the files themselves, and a paste into the SQL editor, which only the database can see. For
// the second, every new incremental migration ends with supabase/migration-guard.sql, and this test runs that block.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { incrementalNames, migrationNames, migrationText } from '../helpers/database/migration-source.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const lf = (text) => text.replace(/\r\n/g, '\n')
/** The guard's statements: the file without its comment header. */
const GUARD = lf(readFileSync(join(ROOT, 'supabase/migration-guard.sql'), 'utf8')).replace(/^(--.*\n)+/, '').trim()
/** The newest migration written before the guard existed. Files up to here are pinned and are never edited to add it. */
const BEFORE_THE_GUARD = '20261216100000'
/**
 * Migrations applied to V2 Production without the guard, and therefore never edited to add it (the applied bytes are pinned, the same
 * rule as above). Each must create or replace no function: the guard only looks at function bodies, so for these it has nothing to check.
 * Never add a file here before it is applied; a new migration ends with the guard.
 */
const APPLIED_WITHOUT_THE_GUARD = ['20261225110000_reminder_timing_default.sql'] // MIG-084: a column default and one UPDATE

test('no migration file holds a carriage return', () => {
  const withReturns = migrationNames().filter((name) => migrationText(name).includes('\r'))
  assert.deepEqual(withReturns, [])
  assert.ok(migrationNames().length >= 61, 'the files of every revision and every incremental, folded or not')
})

test('every incremental migration after the guard was introduced ends with it, inside its transaction', () => {
  assert.ok(incrementalNames().length >= 55, 'the folded migrations are still covered')
  const missing = incrementalNames()
    .filter((name) => name.slice(0, 14) > BEFORE_THE_GUARD)
    .filter((name) => !APPLIED_WITHOUT_THE_GUARD.includes(name))
    .filter((name) => {
      const sql = lf(migrationText(name)).trim()
      return !sql.endsWith(`${GUARD}\n\ncommit;`)
    })
  assert.deepEqual(missing, [], 'append supabase/migration-guard.sql just before the closing commit;')
})

test('a migration applied without the guard writes no function', () => {
  for (const name of APPLIED_WITHOUT_THE_GUARD) {
    const sql = lf(migrationText(name)).replace(/^\s*--.*$/gm, '')
    assert.doesNotMatch(sql, /create\s+(or\s+replace\s+)?(function|procedure)|alter\s+function/i, `${name} writes a function, so it needs the guard`)
  }
})

const migration = (name, newline) =>
  [`create function public.${name}() returns text language plpgsql as $$`, 'begin', "  return 'x';", 'end;', '$$;'].join(newline)

test('the guard refuses the whole transaction when a function it wrote holds carriage returns', async () => {
  const db = new PGlite()
  const exists = async (name) => (await db.query('select to_regproc($1) is not null as found', [`public.${name}`])).rows[0].found
  const apply = (body) => db.exec(`begin;\n${body}\n${GUARD}\ncommit;`)
  try {
    // A function with carriage returns from an earlier transaction, as V2 Prod holds from MIG-061.
    await db.exec(migration('earlier', '\r\n'))

    await apply(migration('clean', '\n'))
    assert.equal(await exists('clean'), true, 'an earlier function does not block a clean migration')

    await assert.rejects(apply(migration('pasted', '\r\n')), /carriage returns in function bodies.*pasted\(\)/s)
    await db.exec('rollback')
    assert.equal(await exists('pasted'), false, 'nothing was applied')

    // Replacing a function is a write too.
    await assert.rejects(apply(migration('clean', '\r\n').replace('create function', 'create or replace function')), /carriage returns/)
    await db.exec('rollback')
    const body = (await db.query("select prosrc from pg_proc where proname = 'clean'")).rows[0].prosrc
    assert.equal(body.includes('\r'), false, 'the clean body is still in place')

    // The guard's own text may arrive with carriage returns (the same paste) and still works.
    await assert.rejects(db.exec(`begin;\r\n${migration('pasted', '\r\n')}\r\n${GUARD.replace(/\n/g, '\r\n')}\r\ncommit;`), /carriage returns/)
    await db.exec('rollback')
  } finally {
    await db.close()
  }
})
