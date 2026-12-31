// The sign-in suite's privilege guard (LR-50, LR-50b) on the in-process database: a new object left with Supabase's broad default
// privileges, or one that lacks its entry in tests/local-auth/acl-guard.mjs, fails here in seconds instead of after a whole run on a
// real stack. LR-50 stays: it judges the stack that Supabase itself builds.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { ACL_SQL, aclViolations } from '../local-auth/acl-guard.mjs'
import { installDir } from '../helpers/database/migration-source.mjs'
import { STUBS } from '../helpers/database/supabase-stubs.mjs'

test('the privileges of a new installation are exactly the allowlist, on a database with Supabase\'s broad default privileges', async () => {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
  await db.exec(STUBS)
  await db.exec(['tables', 'sequences', 'functions'].map((kind) => `alter default privileges in schema public grant all on ${kind} to anon, authenticated, service_role;`).join('\n'))
  const dir = installDir()
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) await db.exec(readFileSync(join(dir, file), 'utf8'))
  const violations = async (setup = '') => {
    const results = await db.exec(`begin;\n${setup};\n${ACL_SQL};\nrollback;`)
    const row = results.map((result) => result.rows[0]).find(Boolean)
    const value = Object.values(row)[0]
    return aclViolations(typeof value === 'string' ? JSON.parse(value) : value)
  }
  assert.deepEqual(await violations(), [])
  // The guard is not blind here: a table that keeps its default privileges and has no row level security is found.
  const found = await violations('create table public.zz_guard (id int)')
  for (const category of ['unexpected-privilege', 'anon-relation-access', 'rls-disabled']) assert.ok(found.some((text) => text.startsWith(`[${category}]`)), category)
  await db.close()
})
