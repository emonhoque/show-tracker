// Real-engine reproduction of database-session loss during the historical import (Bundle 3, the importer session-safety decision).
//
// The in-process suite (tests/import/v1-import-session-safety.test.mjs) proves the lifecycle logic on PGlite with a driver that dies on
// cue. This script repeats the interruption points on an actual PostgreSQL 17 backend, inside a local throwaway Supabase container:
// the backend is really ended with pg_terminate_backend while the importer's psql session is mid-transaction.
//
// It needs the protected V1 snapshot (private data, outside Git) and a local stack whose container is on the importer's allowlist.
// It prints statuses and counts only, never a row of historical data.
//
// Usage: node tests/local-auth/import-session-loss.mjs --snapshot <dir> --container supabase_db_st-p9-integration --target-id <id>
//
// The one thing that is not a real network failure is scenario F ("COMMIT applied, acknowledgement dropped"): the server really commits
// and the client then discards the answer and closes the session, because a reliable way to drop one reply from a local pipe does not
// exist. Everything the importer decides from afterwards (the audit event written inside the transaction, the ended backend) is real.
import { execFileSync } from 'node:child_process'
import { buildPlan, runLoad, verifyCommitted } from '../../scripts/lib/v1-import/index.mjs'
import { dockerExecutor } from '../../scripts/lib/v1-import/executors.mjs'

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i === -1 ? null : process.argv[i + 1] }
const snapshotDir = arg('snapshot'), container = arg('container'), targetId = arg('target-id')
if (!snapshotDir || !container || !targetId) { console.error('usage: --snapshot <dir> --container <name> --target-id <id>'); process.exit(2) }

const ENV = ['env', '-u', 'PGSERVICE', '-u', 'PGSERVICEFILE']
const psqlAdmin = (sql, { user = 'supabase_admin' } = {}) => execFileSync('docker', ['exec', '-i', container, ...ENV, 'psql', '-h', '/var/run/postgresql', '-U', user, '-d', 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8' }).trim()

const RESET = `
set session_replication_role = replica;
truncate public.shows, public.venues, public.artists, public.releases, public.secret_badge_definitions, public.discord_user_mapping, public.discord_artist_follows,
  public.discord_annual_posts, public.presale_reminders, public.presale_reminder_subscribers, public.presale_guild_settings, public.legacy_identities, public.invitations, public.user_badges cascade;
truncate private.audit_events, private.badge_archive, private.legacy_reconciliations cascade;
delete from auth.users;
alter database postgres set show_tracker.import_target = '${targetId}';
`
const PROBE_ON = `
create table if not exists private.zz_probe (n int);
grant all on private.zz_probe to postgres;
create or replace function private.zz_probe_sleep() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from private.zz_probe) then insert into private.zz_probe values (1); perform pg_sleep(5); end if;
  return null;
end $$;
grant execute on function private.zz_probe_sleep() to postgres;
drop trigger if exists zz_probe_commit on private.audit_events;
create constraint trigger zz_probe_commit after insert on private.audit_events deferrable initially deferred for each row execute function private.zz_probe_sleep();
truncate private.zz_probe;
`
const PROBE_OFF = `drop trigger if exists zz_probe_commit on private.audit_events; drop function if exists private.zz_probe_sleep(); drop table if exists private.zz_probe;`

const counts = () => JSON.parse(psqlAdmin(`select json_build_object('shows',(select count(*) from public.shows),'artists',(select count(*) from public.artists),'legacy',(select count(*) from public.legacy_identities),'badges',(select count(*) from public.user_badges),'audit',(select count(*) from private.audit_events),'liveBackends',(select count(*) from pg_stat_activity where datname='postgres' and state = 'idle in transaction' and pid <> pg_backend_pid()))`))
const pristine = (c) => c.shows === 0 && c.artists === 0 && c.legacy === 0 && c.badges === 0 && c.audit === 0 && c.liveBackends === 0
const endBackend = async (session) => {
  const pid = (await session.query('select pg_backend_pid() as pid'))[0].pid
  psqlAdmin(`select pg_terminate_backend(${Number(pid)})`)
  for (let i = 0; i < 50 && session.alive(); i++) await new Promise((r) => setTimeout(r, 100))
  return pid
}

/** A session wrapper that applies one fault. `rule(call)` returns null or an action; call = { n, session, kind, text, afterBody, afterCommit, sinceBody }. */
function faulty(rule) {
  const state = { afterBody: false, afterCommit: false, sinceBody: 0, sinceCommit: 0, log: [] }
  const wrap = (session, number) => {
    const act = async (kind, text, delegate) => {
      if (state.afterBody) state.sinceBody++
      if (state.afterCommit) state.sinceCommit++
      const action = rule({ n: number, kind, text, ...state })
      if (action === 'end-before') { state.log.push(`ended backend before ${kind} (session ${number})`); await endBackend(session) }
      if (action === 'end-during') { state.log.push(`ending backend 1.5 s into ${kind} (session ${number})`); const pid = (await session.query('select pg_backend_pid() as pid'))[0].pid; setTimeout(() => { try { psqlAdmin(`select pg_terminate_backend(${Number(pid)})`) } catch { /* gone */ } }, 1500) }
      const result = await delegate()
      if (/^-- Show Tracker V1 import body/.test(text ?? '')) state.afterBody = true
      if (text === 'commit;') state.afterCommit = true
      if (action === 'drop-ack') { state.log.push('server confirmed COMMIT; acknowledgement dropped at the client'); session.close(); await new Promise((r) => setTimeout(r, 500)); throw new Error('acknowledgement dropped') }
      return result
    }
    return { alive: () => session.alive(), close: () => session.close(), run: (script) => act('run', script, () => session.run(script)), query: (sql) => act('query', sql, () => session.query(sql)) }
  }
  return { wrap, state }
}

const built = buildPlan({ snapshotDir })
const results = []
const record = (name, ok, detail) => { results.push({ name, ok }); console.log(ok ? 'PASS' : 'FAIL', name, '::', detail) }

async function scenario(name, rule, expect, { probe = false, beforeVerify = null } = {}) {
  psqlAdmin(RESET)
  if (probe) psqlAdmin(PROBE_ON)
  const { wrap, state } = faulty(rule)
  const ex = dockerExecutor(container, { wrapSession: wrap })
  let r = null, error = null
  try { r = await runLoad(built, ex, { mode: 'commit', expectTargetId: targetId, settle: { attempts: 40, waitMs: 250 }, ...(beforeVerify ? { beforeVerify } : {}) }) } catch (e) { error = e }
  await ex.close()
  if (probe) psqlAdmin(PROBE_OFF)
  const c = counts()
  const status = r?.status ?? `threw ${error?.name}: ${String(error?.message ?? '').slice(0, 300)} ${JSON.stringify(error?.problems ?? null).slice(0, 400)}`
  const ok = !!r && expect(r, c) === true
  record(name, ok, `status ${status}; committed ${r?.committed}; retryAllowed ${r?.retryAllowed}; stage ${r?.interruption?.stage ?? r?.stage ?? '-'}; target shows ${c.shows}, audit ${c.audit}, open transactions ${c.liveBackends}; faults: ${state.log.join(' | ') || 'none'}`)
  return { r, c, state }
}

const rolledBack = (r, c) => r.status === 'interrupted-rolled-back' && r.committed === false && r.retryAllowed === true && pristine(c)
const body = (call) => /^-- Show Tracker V1 import body/.test(call.text ?? '')

// A. before insertion (the body is about to be sent)
await scenario('A  backend ended after BEGIN and the guard, before the first insertion', (c) => (c.n === 1 && body(c) ? 'end-before' : null), rolledBack)
// B. after insertion, before verification: the body is in, the hook ends the backend, and the next statement finds it gone
await scenario('B  backend ended after the whole body was inserted, before verification started', () => null,
  (r, c) => rolledBack(r, c) && r.interruption.stage === 'loaded',
  { beforeVerify: async (e) => { psqlAdmin(`select pg_terminate_backend(${Number(e.transactionInfo().pid)})`); await new Promise((res) => setTimeout(res, 800)); await e.query('select 1') } })
// C. during mandatory verification
await scenario('C  backend ended during the mandatory verification queries', (c) => (c.n === 1 && c.afterBody && c.sinceBody === 4 ? 'end-before' : null), (r, c) => rolledBack(r, c) && r.interruption.stage === 'verification')
// D. before COMMIT reached the server
await scenario('D  backend ended just before COMMIT was sent', (c) => (c.n === 1 && c.text === 'commit;' ? 'end-before' : null), rolledBack)
// E. while awaiting COMMIT confirmation, the transaction not applied (a deferred trigger keeps COMMIT busy for 5 s; the backend is ended 1.5 s in)
await scenario('E  backend ended while COMMIT was being processed (rolled back by the server, established on a new session)', (c) => (c.n === 1 && c.text === 'commit;' ? 'end-during' : null), (r, c) => rolledBack(r, c) && r.interruption.stage === 'commit' && r.interruption.session === 'lost-awaiting-commit', { probe: true })
// F. while awaiting COMMIT confirmation, the transaction applied but the acknowledgement lost
const f = await scenario('F  COMMIT applied by the server but its acknowledgement was lost', (c) => (c.n === 1 && c.text === 'commit;' ? 'drop-ack' : null),
  (r, c) => r.committed === true && r.retryAllowed === false && r.commitConfirmation === 'recovered-after-connection-loss' && r.status === 'committed-verified' && c.shows > 0)
// G. during the independent post-commit verification (the load is committed; only the check cannot complete)
const g = await scenario('G  backend ended during the independent post-commit verification', (c) => (c.afterCommit && c.sinceCommit === 3 ? 'end-before' : null),
  (r, c) => r.status === 'COMMITTED-POST-COMMIT-VERIFICATION-ERROR' && r.committed === true && r.retryAllowed === false && c.shows > 0)

// After G the data is committed: the independent check on a fresh session passes, and a rerun is refused (no automatic retry).
{
  const ex = dockerExecutor(container)
  let post = null, rerun = null
  try { post = await verifyCommitted(built, ex, { expectTargetId: targetId, identity: true }) } catch (e) { post = { ok: false, error: e?.name } }
  try { rerun = await runLoad(built, ex, { mode: 'commit', expectTargetId: targetId }); rerun = { status: rerun.status } } catch (e) { rerun = { refused: e?.name, stage: e?.stage ?? null } }
  await ex.close()
  record('H  after G: an independent check on a new session finds the committed import intact, and a rerun is refused', post?.ok === true && !!rerun?.refused, `post-commit check ok ${post?.ok}; rerun ${JSON.stringify(rerun)}`)
}

psqlAdmin(RESET)
psqlAdmin(PROBE_OFF)
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`)
process.exit(failed.length ? 1 : 0)
