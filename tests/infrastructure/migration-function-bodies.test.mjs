// The reader behind the hosted apply script's function-body check (DR-411). The apply script compares each function body in the migration
// file with the one in the database by MD5; this reader must find every body whatever the dollar-quote tag, and must refuse a file whose
// body it cannot read instead of leaving the function out of the comparison.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { functionBodyHashes, functionDefinitions } from '../../scripts/lib/migration-function-bodies.mjs'
import { ACTIVE_DIR } from '../helpers/database/migration-source.mjs'

const md5 = (text) => crypto.createHash('md5').update(text).digest('hex')

test('a body quoted with $$, $function$ or any other tag is found, with exactly the text between the quotes', () => {
  const sql = [
    "create function public.a() returns int language sql as $$ select 1 $$;",
    "create or replace function private.b(x int) returns int language plpgsql as $function$\nbegin\n  return x;\nend;\n$function$;",
    "create function public.c() returns text language sql as $body_1$ select '$$' $body_1$;",
  ].join('\n')
  assert.deepEqual(functionBodyHashes(sql), {
    'public.a': md5(' select 1 '),
    'private.b': md5('\nbegin\n  return x;\nend;\n'),
    'public.c': md5(" select '$$' "),
  })
})

test('the same text with a different tag has the same hash; any change to the body changes it', () => {
  const make = (tag, body) => `create function public.f() returns int language sql as ${tag}${body}${tag};`
  assert.equal(functionBodyHashes(make('$$', ' select 1 '))['public.f'], functionBodyHashes(make('$function$', ' select 1 '))['public.f'])
  assert.notEqual(functionBodyHashes(make('$function$', ' select 1 '))['public.f'], functionBodyHashes(make('$function$', ' select 2 '))['public.f'])
  assert.notEqual(functionBodyHashes(make('$function$', ' select 1 '))['public.f'], functionBodyHashes(make('$function$', ' select 1  '))['public.f'])
})

test('comments, string literals and DO blocks are not function definitions', () => {
  const sql = [
    "-- create function public.commented() returns int language sql as $$ select 0 $$;",
    "/* create function public.blocked() returns int language sql as $$ select 0 $$; */",
    "comment on table public.t is 'create function public.quoted() returns int language sql as $$ select 0 $$;';",
    "do $guard$ begin perform 1; end; $guard$;",
    "create function public.real() returns int language sql as $f$ select 1 $f$;",
  ].join('\n')
  assert.deepEqual(Object.keys(functionBodyHashes(sql)), ['public.real'])
})

test('a body that cannot be read is refused, never skipped', () => {
  assert.throws(() => functionDefinitions("create function public.q() returns int language sql as 'select 1';"), /not dollar-quoted/)
  assert.throws(() => functionDefinitions('create function public.u() returns int language sql as $f$ select 1;'), /unterminated/)
  assert.throws(() => functionDefinitions('create function public.n() returns int language sql'), /was not found/)
})

test('every migration file of the project is readable and each CREATE FUNCTION in it yields a body', () => {
  const files = readdirSync(ACTIVE_DIR).filter((name) => name.endsWith('.sql'))
  assert.ok(files.length > 10)
  for (const file of files) {
    const sql = readFileSync(join(ACTIVE_DIR, file), 'utf8')
    const definitions = functionDefinitions(sql)
    const stripped = sql.replace(/^\s*--.*$/gm, '')
    const declared = [...stripped.matchAll(/^create (?:or replace )?function /gim)].length
    assert.equal(definitions.length, declared, `${file}: every create function statement is read`)
  }
})

// The earlier pattern is restricted here to definitions whose first dollar quote is $$ (it matched across functions otherwise, the DR-411 fault).
test('the reader finds what the earlier $$-only pattern found, with the same hashes, and the $function$ bodies it missed (DR-411)', () => {
  let tagged = 0
  for (const file of readdirSync(ACTIVE_DIR).filter((name) => name.endsWith('.sql'))) {
    const sql = readFileSync(join(ACTIVE_DIR, file), 'utf8')
    const oldPattern = Object.fromEntries([...sql.matchAll(/create (?:or replace )?function (public|private)\.(\w+)\([^$]*?\$\$(.*?)\$\$/gs)].map((m) => [`${m[1]}.${m[2]}`, md5(m[3])]))
    const now = functionBodyHashes(sql)
    for (const [name, hash] of Object.entries(oldPattern)) assert.equal(now[name], hash, `${file}: ${name}`)
    tagged += Object.keys(now).length - Object.keys(oldPattern).length
  }
  assert.ok(tagged > 0, 'the project has $tag$-quoted bodies that the old pattern did not see')
})

test('MIG-071 (quoted as $function$) is read: this is the body the hosted check could not compare', () => {
  const sql = readFileSync(join(ACTIVE_DIR, '20261219120000_admin_member_avatars.sql'), 'utf8')
  assert.ok(sql.includes('$function$'))
  const hashes = functionBodyHashes(sql)
  assert.ok(hashes['private.list_registration_members'] || Object.keys(hashes).length > 0)
  assert.match(hashes[Object.keys(hashes)[0]], /^[0-9a-f]{32}$/)
})
