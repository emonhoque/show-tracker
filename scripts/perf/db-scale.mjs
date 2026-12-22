// WS-P measurement kit: the database side of the Past shows search at scale, on synthetic data only.
//
// Builds the V2 database from supabase/migrations in PGlite (Postgres 17 in WASM, the same engine the database suite uses), seeds N past
// shows, M members and their RSVPs, and times what a request does as a signed-in member (role `authenticated`, row security on).
// It measures the DATABASE SIDE ONLY: no HTTP, no Vercel, no network round trip, no PostgREST (its exact count is modelled as one
// extra count query per page, as PostgREST runs it). So it is a relative and a scaling measurement, never a production figure; request
// counts and bytes are the portable results. Run: node scripts/perf/db-scale.mjs [shows ...]   (default 250 1000 5000)
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import '../../tests/helpers/app/load-app-typescript.mjs'
import { seedMembers } from '../../tests/helpers/database/synthetic-members.mjs'

const { matchesShowSearch } = await import('../../lib/show-list-filters.ts')
const { normalizeSearchText } = await import('../../lib/search.ts')

const PAGE = 500 // lib/statistics-read.ts readAll
const sizes = process.argv.slice(2).map(Number).filter(Boolean)
const SIZES = sizes.length ? sizes : [250, 1000, 5000]
const MEMBERS = 40

const STUBS = `
  create role anon nologin; create role authenticated nologin;
  create role service_role nologin bypassrls; create role supabase_auth_admin nologin;
  create schema extensions; create schema auth;
  create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, last_sign_in_at timestamptz, banned_until timestamptz, encrypted_password text,
    raw_app_meta_data jsonb default '{}'::jsonb, raw_user_meta_data jsonb default '{}'::jsonb, is_anonymous boolean default false);
  create table auth.identities (provider text not null, provider_id text not null, user_id uuid not null references auth.users (id) on delete cascade, identity_data jsonb not null, primary key (provider, provider_id));
  grant select, insert, update on auth.users, auth.identities to supabase_auth_admin;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as
    $$ select jsonb_build_object('amr', jsonb_build_array(jsonb_build_object('method', 'password'))) || coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  grant usage on schema auth, extensions, public to anon, authenticated, service_role, supabase_auth_admin;
  grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
`

const dir = new URL('../../supabase/migrations/', import.meta.url)
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
const ids = (n) => Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`)
const people = ids(MEMBERS).map((id, i) => ({ id, email: `member${i}@example.invalid`, name: `Member ${i}` }))

async function build(shows) {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
  await db.exec(STUBS)
  for (const f of files) await db.exec(readFileSync(new URL(f, dir), 'utf8'))
  await seedMembers(db, people)
  // Names include accents, mixed case and shared words so the search has real work to do. Everything is invented.
  await db.exec(`
    create temp table w(a text[], b text[], c text[]);
    insert into w values (
      array['Neon','Café','Zürich','Midnight','Bøgen','Crystal','Aurora','Hollow','Ember','Növa','Pulse','Tidal'],
      array['Garden','Warehouse','Sessions','Festival','Tour','Night','Live','Showcase'],
      array['Boston','Cambridge','Somerville','Providence','Montréal','Worcester','Portland']);
    insert into public.shows (title, date_time, venue, time_local, city, show_artists, slug)
    select (select a[1 + (g * 7) % 12] from w) || ' ' || (select b[1 + (g * 3) % 8] from w) || ' ' || g,
           now() - ((g % 3000) + 1) * interval '1 day',
           (select a[1 + (g * 5) % 12] from w) || ' Hall',
           '20:00',
           (select c[1 + (g * 11) % 7] from w),
           jsonb_build_array(jsonb_build_object('artist', (select a[1 + (g * 13) % 12] from w) || ' ' || (g % 97)),
                             jsonb_build_object('artist', (select a[1 + (g * 17) % 12] from w) || ' Trio ' || (g % 53))),
           'show-' || g
    from generate_series(1, ${shows}) g;
    insert into public.rsvps (show_id, user_id, status)
    select s.id, u.id, (array['going','maybe','not_going'])[1 + (abs(hashtext(s.id::text || u.id::text)) % 3)]
    from public.shows s cross join auth.users u
    where abs(hashtext(u.id::text || s.id::text)) % 100 < 55;
    analyze;
  `)
  return db
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const bytes = (rows) => Buffer.byteLength(JSON.stringify(rows))

async function asMember(db, userId, work) {
  return db.transaction(async (tx) => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId])
    return work(tx)
  })
}

/** What the route does today for a search or answer filter: every past show in pages of PAGE (each with its exact count), every RSVP of the member, then the match in JavaScript. */
async function currentPath(db, userId, { search, rsvp }) {
  const t0 = performance.now()
  let queries = 0, transferred = 0
  const out = await asMember(db, userId, async (tx) => {
    const rows = []
    let total = null
    do {
      const page = (await tx.query(`select id, title, venue, city, show_artists from public.shows where date_time < now() order by date_time desc, id asc offset $1 limit ${PAGE}`, [rows.length])).rows
      const count = Number((await tx.query('select count(*) n from public.shows where date_time < now()')).rows[0].n)
      queries += 2; transferred += bytes(page)
      rows.push(...page); total = count
    } while (rows.length < total)
    let answers = null
    if (rsvp !== 'all') {
      const mine = []
      let n = null
      do {
        const page = (await tx.query(`select id, show_id, status from public.rsvps where user_id = $1 order by id offset $2 limit ${PAGE}`, [userId, mine.length])).rows
        n = Number((await tx.query('select count(*) n from public.rsvps where user_id = $1', [userId])).rows[0].n)
        queries += 2; transferred += bytes(page)
        mine.push(...page)
      } while (mine.length < n)
      answers = new Map(mine.map((r) => [r.show_id, r.status]))
    }
    const q = normalizeSearchText(search)
    return rows.filter((s) => matchesShowSearch(s, q)).filter((s) => answers === null || (rsvp === 'none' ? !answers.has(s.id) : answers.get(s.id) === rsvp)).map((s) => s.id)
  })
  return { ms: performance.now() - t0, queries, transferred, ids: out }
}

/** The same page by the database function (MIG-098): one call returns the page's ids and the total. */
async function functionPath(db, userId, { search, rsvp }, offset = 0, limit = 20) {
  const t0 = performance.now()
  const rows = await asMember(db, userId, async (tx) => (await tx.query('select id, total from public.search_past_show_ids($1, $2, $3, now(), $4, $5)', [search, rsvp, 'latest', offset, limit])).rows)
  return { ms: performance.now() - t0, queries: 1, transferred: bytes(rows), ids: rows.map((r) => r.id), total: rows.length ? Number(rows[0].total) : 0 }
}

const results = {}
for (const shows of SIZES) {
  const db = await build(shows)
  const member = people[0].id
  const cases = [
    ['search "neon"', { search: 'neon', rsvp: 'all' }],
    ['search "cafe" (accent)', { search: 'cafe', rsvp: 'all' }],
    ['filter rsvp=none (history builder)', { search: '', rsvp: 'none' }],
    ['search "garden" + rsvp=going', { search: 'garden', rsvp: 'going' }],
  ]
  results[shows] = {}
  for (const [name, args] of cases) {
    const runs = [], fruns = []
    for (let i = 0; i < 3; i++) { runs.push(await currentPath(db, member, args)); fruns.push(await functionPath(db, member, args)) }
    // The function's first page and total must be exactly the first page and the total of the present method.
    const same = JSON.stringify(runs[0].ids.slice(0, 20)) === JSON.stringify(fruns[0].ids) && runs[0].ids.length === fruns[0].total
    results[shows][name] = {
      current: { medianMs: Math.round(median(runs.map((r) => r.ms))), queries: runs[0].queries, kb: Math.round(runs[0].transferred / 1024), matches: runs[0].ids.length },
      function: { medianMs: Math.round(median(fruns.map((r) => r.ms))), queries: 1, kb: Math.round(fruns[0].transferred / 1024 * 10) / 10 },
      sameFirstPageAndTotal: same,
    }
    console.log(shows, name, JSON.stringify(results[shows][name]))
  }
  await db.close()
}
writeFileSync(new URL('./last-db-scale.json', import.meta.url), JSON.stringify(results, null, 1))
