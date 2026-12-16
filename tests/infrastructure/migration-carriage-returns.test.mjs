// Carriage returns must never reach a function body (DR-144). Two doors are closed: a migration file saved with CRLF
// endings, checked here on the files themselves, and a paste into the SQL editor, which only the database can see. For
// the second, every new incremental migration ends with supabase/migration-guard.sql, and this test runs that block.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { ACTIVE_DIR } from '../helpers/database/migration-source.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const lf = (text) => text.replace(/\r\n/g, '\n')
/** The guard's statements: the file without its comment header. */
const GUARD = lf(readFileSync(join(ROOT, 'supabase/migration-guard.sql'), 'utf8')).replace(/^(--.*\n)+/, '').trim()
/** The newest migration written before the guard existed. Files up to here are pinned and are never edited to add it. */
const BEFORE_THE_GUARD = '20261216100000'

const activeFiles = () => readdirSync(ACTIVE_DIR).filter((name) => name.endsWith('.sql')).sort()

test('no migration file holds a carriage return', () => {
  const withReturns = activeFiles().filter((name) => readFileSync(join(ACTIVE_DIR, name)).includes(13))
  assert.deepEqual(withReturns, [])
})

test('every incremental migration after the guard was introduced ends with it, inside its transaction', () => {
  const missing = activeFiles()
    .filter((name) => name.slice(0, 14) > BEFORE_THE_GUARD)
    .filter((name) => {
      const sql = lf(readFileSync(join(ACTIVE_DIR, name), 'utf8')).trim()
      return !sql.endsWith(`${GUARD}\n\ncommit;`)
    })
  assert.deepEqual(missing, [], 'append supabase/migration-guard.sql just before the closing commit;')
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
