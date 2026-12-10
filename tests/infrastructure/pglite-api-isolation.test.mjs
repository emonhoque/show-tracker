// B-86 regression: the application-query adapter must never leak its request role or transaction onto direct
// queries made on the same PGlite connection (the cause of the intermittent "permission denied for table show_lineup").
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { PGlite } from '@electric-sql/pglite'
import { pgliteApi } from '../helpers/database/pglite-api.mjs'

// Deterministic reproduction: issue a direct query on the shared connection at the exact moment the adapter has just
// switched role (the point a late queued request reached in the observed B-86 failure).
function probeAfterRoleChange(db) {
  const probes = []
  const hook = (target) => {
    const exec = target.exec.bind(target)
    target.exec = async (sql, ...rest) => {
      const result = await exec(sql, ...rest)
      if (/^\s*set local role/i.test(sql)) probes.push(db.query('select current_user as u'))
      return result
    }
    return target
  }
  hook(db)
  const transaction = db.transaction.bind(db)
  db.transaction = (fn, ...rest) => transaction((tx) => fn(hook(tx)), ...rest)
  return probes
}

async function fixture(t) {
  const db = new PGlite()
  t.after(() => db.close()) // an open PGlite keeps the test process alive for about ten seconds after the last test
  await db.exec(`
    create role restricted nologin;
    create table public.items (id int primary key, name text);
    insert into public.items values (1, 'a'), (2, 'b');
    grant usage on schema public to restricted;
    grant select on public.items to restricted;
  `)
  return db
}

test('B-86: a direct query issued right after the adapter changes role still runs as the connection owner', async (t) => {
  const db = await fixture(t)
  const probes = probeAfterRoleChange(db)
  const api = pgliteApi(db)
  const result = await api.client('restricted', null).from('items').select('id')
  await api.idle()
  assert.equal(result.error, null)
  assert.equal(probes.length, 1)
  assert.equal((await probes[0]).rows[0].u, 'postgres')
})

test('B-86: a direct query issued while a request is in flight never runs as the request role', async (t) => {
  const db = await fixture(t)
  const api = pgliteApi(db)
  const seen = new Set()
  const requests = []
  for (let i = 0; i < 25; i++) requests.push(api.client('restricted', null).from('items').select('id'))
  // Interleave direct queries with the queued requests, at every point of their lifecycle.
  for (let i = 0; i < 60; i++) {
    seen.add((await db.query('select current_user as u')).rows[0].u)
    await sleep(0)
  }
  const results = await Promise.all(requests)
  await api.idle()
  assert.deepEqual([...seen], ['postgres'], 'direct queries always see the connection owner')
  assert.ok(results.every((r) => r.error === null && r.data.length === 2))
  assert.equal((await db.query('select current_user as u, (select count(*)::int from pg_stat_activity) as a')).rows[0].u, 'postgres')
})

test('B-86: a direct statement is never absorbed into, or rolled back with, a request transaction', async (t) => {
  const db = await fixture(t)
  const api = pgliteApi(db)
  // A request that fails inside PostgreSQL (permission denied) rolls back its own transaction only.
  const denied = api.client('restricted', null).from('items').insert({ id: 3, name: 'c' })
  const direct = []
  for (let i = 0; i < 20; i++) {
    direct.push(db.query('insert into public.items values ($1, $2)', [100 + i, 'direct']))
    await sleep(0)
  }
  const result = await denied
  await Promise.all(direct)
  await api.idle()
  assert.equal(result.error.code, '42501')
  assert.equal((await db.query("select count(*)::int n from public.items where name = 'direct'")).rows[0].n, 20)
  assert.equal((await db.query('select count(*)::int n from public.items where id = 3')).rows[0].n, 0)
})

test('B-86: after the adapter is idle the connection is back to the owner and outside any transaction', async (t) => {
  const db = await fixture(t)
  const api = pgliteApi(db)
  api.client('restricted', null).from('items').select('id').then(() => {})
  await api.idle()
  const state = (await db.query("select current_user as u, txid_current_if_assigned() is null as no_xid")).rows[0]
  assert.equal(state.u, 'postgres')
  await db.exec('create table public.after_idle(id int)') // would fail inside an aborted or role-restricted transaction
})
