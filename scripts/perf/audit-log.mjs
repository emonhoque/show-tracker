// How the administrative audit log (FT-0241) behaves as it grows: size, the speed of its page and each filter, and the weight of one page.
//
//   node scripts/perf/audit-log.mjs [events ...]           default 10000 50000 200000; needs `stack.mjs start` and `seed`
//   PERF_AUDIT_TRY=<file.sql> node scripts/perf/audit-log.mjs 200000    the same after running a proposal, to compare
//
// Everything happens inside ONE transaction that is always rolled back: the invented events are never committed, and no trigger runs for them.
// The log's own function is timed, called as a signed-in administrator, so its check and the reading of the page are included; HTTP is not.
// The mix is invented, not measured: mostly small edits, now and then an AI import (60 shows with lineups), a file import (300 venues) and a
// festival timetable (40 sets). `large` of the bench is the administrator. The figures compare states of one computer; they are no hosted figures.
import fs from 'node:fs'
import path from 'node:path'
import { DIR, psql } from './stack.mjs'

const sizes = process.argv.slice(2).map(Number).filter(Boolean)
const admin = JSON.parse(fs.readFileSync(path.join(DIR, 'bench.json'), 'utf8')).users.large
const proposal = process.env.PERF_AUDIT_TRY ? fs.readFileSync(process.env.PERF_AUDIT_TRY, 'utf8') : ''
const DAYS = 3650
const actor = (n) => `('d0000000-0000-4000-8000-' || lpad((${n})::text, 12, '0'))::uuid`
const entity = (n) => `('e0000000-0000-4000-8000-' || lpad((${n})::text, 12, '0'))::uuid`

const fill = (events) => `
  set local session_replication_role = replica;
  create temp table made on commit drop as
    select g, case when g % 1000 = 7 then 'file' when g % 400 = 3 then 'import' when g % 60 = 5 then 'timetable' when g % 25 = 1 then 'picture' else 'edit' end as kind
      from generate_series(1, ${events}) g;
  with e as (
    insert into private.audit_events (occurred_at, actor_kind, actor_id, actor_name, actor_username, actor_is_admin)
    select now() - interval '${DAYS} days' + g * interval '${DAYS} days' / ${events}, case when kind = 'picture' then 'system' else 'member' end,
           case when kind = 'picture' then null when g = ${Math.floor(events / 10)} then ${actor(999)} else ${actor('1 + (g * 7919) % 60')} end,
           case when kind = 'picture' then null else 'Bench Member ' || (g * 7919) % 60 end, case when kind = 'picture' then null else 'bench_' || (g * 7919) % 60 end, kind in ('file', 'import')
      from made order by g returning id)
  select set_config('bench.base', (select min(id) - 1 from e)::text, true);
  -- One change for a small edit, and a lineup beside a third of them.
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
    select current_setting('bench.base')::bigint + g, case when kind = 'picture' then 'artist' else (array['show','show','show','venue','artist','group'])[1 + g % 6] end,
           ${entity('g % 20000')}, (array['Café Aurora','Neon Garden','Midnight Hall','Tidal Night'])[1 + g % 4] || ' ' || g % 5000, '2027-05-0' || 1 + g % 9,
           (array['updated','updated','updated','created','updated','deleted'])[1 + (g / 7) % 6],
           jsonb_build_object('title', jsonb_build_object('from', 'Bench title ' || g, 'to', 'Bench title ' || g + 1), 'venue', jsonb_build_object('from', 'Old Hall', 'to', 'New Hall ' || g % 90))
      from made where kind in ('edit', 'picture');
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
    select current_setting('bench.base')::bigint + g, 'lineup', ${entity('g % 20000')}, 'Neon Garden ' || g % 5000, '2027-05-01', 'updated', l.lineup
      from made, lateral (select jsonb_build_object('from', jsonb_agg(s), 'to', jsonb_agg(s)) lineup from (select jsonb_build_object('id', md5(g::text || n), 'name', 'Artist ' || n, 'billing', 'support', 'artist_id', md5(n::text || g), 'artist', 'Artist ' || n) s from generate_series(1, 4) n) x) l
     where kind = 'edit' and g % 3 = 0;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
    select current_setting('bench.base')::bigint + g, 'timetable', ${entity('g % 20000')}, 'Bench Festival ' || g % 50, '2027-07-10', 'updated',
           (select jsonb_build_object('counts', jsonb_build_object('added', 40, 'changed', 0, 'removed', 0), 'added', jsonb_agg(jsonb_build_object('kind', 'set', 'label', 'Artist ' || n || ' ' || md5(n::text || g), 'stage', 'Stage ' || n % 4, 'starts_at', '2027-07-10T18:00:00Z', 'ends_at', '2027-07-10T19:00:00Z'))) from generate_series(1, 40) n)
      from made where kind = 'timetable';
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
    select current_setting('bench.base')::bigint + g, t.type, ${entity('100000 + g * 100 + n')}, 'Imported ' || n || ' of ' || g, '2027-08-01', 'created',
           jsonb_build_object('title', jsonb_build_object('to', 'Imported ' || n), 'venue', jsonb_build_object('to', 'Hall ' || n), 'city', jsonb_build_object('to', 'Boston, MA'), 'date_time', jsonb_build_object('to', '2027-08-01T00:00:00+00:00'))
      from made, generate_series(1, 60) n, (values ('show'), ('lineup')) t(type) where kind = 'import';
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
    select current_setting('bench.base')::bigint + g, 'show_import', ${entity('90000000 + g')}, 'AI import', null, 'created', '{"shows": {"to": 60}, "venues": {"to": 0}}' from made where kind = 'import';
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
    select current_setting('bench.base')::bigint + g, 'venue', ${entity('80000000 + n')}, 'Hall ' || n, 'Boston, MA', 'updated',
           jsonb_build_object('address', jsonb_build_object('from', n || ' Old Street', 'to', n || ' New Street'), 'latitude', jsonb_build_object('from', 42.1, 'to', 42.2))
      from made, generate_series(1, 300) n where kind = 'file';
  set local session_replication_role = origin;
  analyze private.audit_events; analyze private.audit_changes;
`

/** Each question an administrator can ask, as the page sends it. */
const questions = (events) => ({
  'newest page': {},
  'a page in the middle': { before_at: `now() - interval '${DAYS / 2} days'`, before_id: '1' },
  'the oldest page': { before_at: `now() - interval '${DAYS - 40} days'`, before_id: '1' },
  'one person': { actor: actor(5) },
  'a person with one old change': { actor: actor(999) },
  'hide one person': { exclude_actors: `[${actor(5)}]` },
  'record: shows': { record: 'show' },
  'record: invitations (none)': { record: 'invitation' },
  'record: AI imports (Integrations)': { record: 'show_import' },
  'action: deleted': { action: 'deleted' },
  'action: imports (none)': { action: 'import' },
  'one record': { entity: entity(42) },
  'search, often found': { search: 'aurora' },
  'search, one old record': { search: `Bench Festival ${events % 7}` },
  'search, never found': { search: 'zzzz nothing' },
  'one day, long ago': { from: `now() - interval '3000 days'`, to: `now() - interval '2999 days'` },
})
const sql = (filter) => `jsonb_build_object(${Object.entries(filter).map(([key, value]) => `'${key}', ${key === 'exclude_actors' ? `jsonb_build_array(${value.slice(1, -1)})` : /\(|interval/.test(value) ? `(${value})::text` : `'${value}'`}`).join(', ')})`

export function measure(events) {
  const asked = Object.entries(questions(events))
  // What an earlier run rolled back still takes room in the files, and would be counted as size and read past.
  psql('vacuum full private.audit_events; vacuum full private.audit_changes;')
  const out = psql(`begin;
    ${fill(events)}
    ${proposal}
    create temp table took (label text, call int, ms numeric, bytes int, rows int) on commit drop;
    grant all on took to authenticated;
    select 'S', (select count(*) from private.audit_events), (select count(*) from private.audit_changes), pg_total_relation_size('private.audit_events'), pg_total_relation_size('private.audit_changes'),
           pg_indexes_size('private.audit_events') + pg_indexes_size('private.audit_changes');
    select set_config('request.jwt.claims', json_build_object('sub', '${admin}', 'role', 'authenticated', 'is_anonymous', false, 'amr', json_build_array(json_build_object('method', 'password')))::text, true), set_config('request.jwt.claim.sub', '${admin}', true);
    set local role authenticated;
    set local statement_timeout = '120s';
    do $$ declare t timestamptz; r jsonb; begin
      ${asked.map(([label, filter]) => `for n in 1..3 loop t := clock_timestamp(); r := public.admin_audit_log(${sql(filter)}); insert into took values ('${label}', n, extract(epoch from clock_timestamp() - t) * 1000, length(r::text), jsonb_array_length(r -> 'events')); end loop;`).join('\n')}
      for n in 1..3 loop t := clock_timestamp(); r := public.admin_audit_actors(); insert into took values ('list of people', n, extract(epoch from clock_timestamp() - t) * 1000, length(r::text), jsonb_array_length(r)); end loop;
    end $$;
    select 'T', label, percentile_cont(0.5) within group (order by ms)::numeric(10, 1), max(bytes), max(rows) from took group by label order by min(ctid);
    rollback;`, ['-F', '\t']).split('\n')
  const [, stored, changes, eventBytes, changeBytes, indexBytes] = out.find((line) => line.startsWith('S\t')).split('\t').map(Number)
  return { events: stored, changes, megabytes: (eventBytes + changeBytes) / 1e6, indexes: indexBytes / 1e6, perEvent: (eventBytes + changeBytes) / stored,
    times: Object.fromEntries(out.filter((line) => line.startsWith('T\t')).map((line) => { const [, label, ms, bytes, rows] = line.split('\t'); return [label, { ms: Number(ms), kb: Number(bytes) / 1000, rows: Number(rows) }] })) }
}

const results = (sizes.length ? sizes : [10000, 50000, 200000]).map(measure)
const row = (cells) => console.log(`| ${cells.join(' | ')} |`)
row(['', ...results.map((r) => `${r.events.toLocaleString('en')} events`)]); row(['---', ...results.map(() => '---:')])
row(['Changes in them', ...results.map((r) => r.changes.toLocaleString('en'))])
row(['Size with indexes, MB', ...results.map((r) => r.megabytes.toFixed(1))])
row(['of it indexes, MB', ...results.map((r) => r.indexes.toFixed(1))])
row(['Bytes for each event', ...results.map((r) => Math.round(r.perEvent))])
for (const label of Object.keys(results[0].times)) row([`${label}, ms (KB)`, ...results.map((r) => `${r.times[label].ms} (${Math.round(r.times[label].kb)})`)])
