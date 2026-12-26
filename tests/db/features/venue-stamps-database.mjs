// FT-0382 (MIG-117): every venue has one Passport stamp design. It is given when the venue is added, its name fits it, no design is used twice
// while there are enough, only an administrator changes it, and a taken one is swapped. All data is synthetic.
import './badge-permissions.mjs' // registers the session and admin client the routes read below
import { readFileSync } from 'node:fs'
import { dbSession } from '../../helpers/database/db-session.mjs'
import { pgliteApi } from '../../helpers/database/pglite-api.mjs'

const { STAMP_DESIGNS } = await import('../../../lib/passport-stamps.ts')
const id = (n) => `f3820000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad)
const BEN = id(1)

export async function venueStampChecks(db, ok) {
  const { q, one, member, failure } = dbSession(db, { headers: true })
  await db.exec(`alter table auth.users add column if not exists banned_until timestamptz;
    create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade,
      created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);`)
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, email, name] of [[ADA, 'vs0@example.test', 'Ada Admin'], [BEN, 'vs1@example.test', 'Ben Member']]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, email, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])
  await member(BEN, () => one('select public.set_my_username($1)', ['ben_vs']))

  const [lists] = await q('select private.stamp_designs() all_designs, private.roomy_stamp_designs() roomy')
  ok('venue stamps: the database and the application know the same designs', JSON.stringify(lists.all_designs) === JSON.stringify(STAMP_DESIGNS.map((d) => d.id)), JSON.stringify(lists.all_designs))
  ok('venue stamps: the designs for long names are some of them', lists.roomy.length >= 60 && lists.roomy.every((design) => lists.all_designs.includes(design)))

  // A member adds venues, as the application does: without naming a design.
  const [added] = await member(BEN, () => q(`insert into public.venues (name, city) values ('Stamp Hall', 'Boston') returning id, stamp_design`))
  ok('venue stamps: a venue a member adds has a design at once', lists.all_designs.includes(added.stamp_design), JSON.stringify(added))
  const direct = await failure(() => member(BEN, () => q('update public.venues set stamp_design = 3 where id = $1', [added.id])))
  ok('venue stamps: a member cannot write the column', direct?.code === '42501', JSON.stringify(direct))
  const chosen = await failure(() => member(BEN, () => q(`insert into public.venues (name, city, stamp_design) values ('Mine', 'Boston', 3)`)))
  ok('venue stamps: nor choose one while adding a venue', chosen?.code === '42501', JSON.stringify(chosen))
  const asMember = await failure(() => member(BEN, () => one('select public.set_venue_stamp($1, 3)', [added.id])))
  ok('venue stamps: nor through the function', asMember?.code === '42501', JSON.stringify(asMember))
  await member(BEN, () => q(`update public.venues set name = 'Stamp Hall Renamed' where id = $1`, [added.id]))
  ok('venue stamps: a renamed venue keeps its design', (await q('select stamp_design d from public.venues where id = $1', [added.id]))[0].d === added.stamp_design)

  await db.query('delete from public.venues')
  await db.query(`insert into public.venues (id, name, city) select ('f3820000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, case when n % 3 = 0 then 'A Rather Long Venue Name ' || n else 'Hall ' || n end, 'City ' || (n % 5) from generate_series(1, 102) n`)
  const rows = await q('select name, city, stamp_design d from public.venues')
  ok('venue stamps: 102 venues, long names among them, have 102 different designs', new Set(rows.map((row) => row.d)).size === 102)
  ok('venue stamps: a long name gets a design that holds it while one is free', rows.filter((row) => row.name.length >= 16).every((row) => lists.roomy.includes(row.d)))
  await db.query(`insert into public.venues (id, name, city) select ('f3820000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid, 'Room ' || n, 'City 1' || case when n % 2 = 0 then ', MA' else '' end from generate_series(1, 40) n`)
  const city = await q(`select stamp_design d from public.venues where city like 'City 1%'`)
  ok('venue stamps: when all are used they repeat, but not within one city', new Set(city.map((row) => row.d)).size === city.length, `${city.length}`)
  await db.query(`delete from public.venues where id >= 'f3820000-0000-4000-a000-000000000000'`)

  // Choosing.
  const [A, B] = await q(`select id, stamp_design d from public.venues order by id limit 2`)
  const design = async (venue) => (await one('select stamp_design d from public.venues where id = $1', [venue])).d
  const set = (venue, d, other = null) => member(ADA, async () => (await one('select public.set_venue_stamp($1, $2, $3) r', [venue, d, other])).r)
  ok('venue stamps: a taken design is not taken away without naming its venue', (await set(A.id, B.d)).status === 'changed' && await design(A.id) === A.d && await design(B.id) === B.d)
  const swapped = await set(A.id, B.d, B.id)
  ok('venue stamps: naming the venue swaps the two', swapped.status === 'updated' && swapped.swapped_with === B.id && await design(A.id) === B.d && await design(B.id) === A.d, JSON.stringify(swapped))
  ok('venue stamps: a swap with a venue that no longer has the design changes nothing', (await set(A.id, A.d, (await q('select id from public.venues order by id offset 5 limit 1'))[0].id)).status === 'changed' && await design(A.id) === B.d)
  ok('venue stamps: the same choice again is unchanged', (await set(A.id, B.d)).status === 'unchanged')
  const free = A.d
  await db.query('delete from public.venues where id = $1', [B.id])
  ok('venue stamps: a deleted venue frees its design', (await set(A.id, free)).status === 'updated' && await design(A.id) === free)
  for (const wrong of [1, 0, 999]) {
    const refused = await failure(() => set(A.id, wrong))
    ok(`venue stamps: ${wrong} is not a design and is refused`, refused?.code === '22023', JSON.stringify(refused))
  }
  ok('venue stamps: an unknown venue answers not_found', (await set(id(0x999), B.d)).status === 'not_found')
  const audit = await q(`select changes -> 'stamp_design' c from private.audit_changes where entity_type = 'venue' and changes ? 'stamp_design' and entity_id = $1`, [A.id])
  ok('venue stamps: every choice is in the audit log', audit.length >= 2, JSON.stringify(audit))

  // The two routes of the edit window.
  const api = pgliteApi(db, { cap: 1000 })
  const signIn = (who) => { globalThis.permissionSession = { user: who ? { id: who } : null, supabase: api.client('authenticated', who) } }
  globalThis.permissionAdmin = api.client('service_role', null)
  const { NextRequest } = await import('next/server.js')
  const list = await import('../../../app/api/venues/stamps/route.ts')
  const choose = await import('../../../app/api/venues/[id]/stamp/route.ts')
  const put = async (venue, body) => (await choose.PUT(new NextRequest('http://localhost/api/x', { method: 'PUT', body: JSON.stringify(body) }), { params: Promise.resolve({ id: venue }) }))
  const [C, D] = await q('select id, stamp_design d from public.venues order by id offset 10 limit 2')
  try {
    signIn(null)
    ok('venue stamps, routes: nobody signed in', (await list.GET()).status === 401 && (await put(C.id, { design: D.d, swap_with: D.id })).status === 401)
    signIn(BEN)
    ok('venue stamps, routes: a member is refused both', (await list.GET()).status === 403 && (await put(C.id, { design: D.d, swap_with: D.id })).status === 403)
    signIn(ADA)
    const answer = await (await list.GET()).json()
    ok('venue stamps, routes: an administrator reads which venue has which design', answer.venues.length === 101 && answer.venues.find((venue) => venue.id === C.id)?.stamp_design === C.d, JSON.stringify(answer).slice(0, 200))
    const refused = await put(C.id, { design: D.d, swap_with: null })
    ok('venue stamps, routes: a design taken in the meantime is a conflict that says so', refused.status === 409 && /Choose the stamp again/.test((await refused.json()).error))
    const saved = await put(C.id, { design: D.d, swap_with: D.id })
    ok('venue stamps, routes: a swap', saved.status === 200 && (await saved.json()).stamp_design === D.d && await design(C.id) === D.d && await design(D.id) === C.d)
    const wrong = await Promise.all([put('x', { design: 3, swap_with: null }), put(C.id, { design: 'x', swap_with: null }), put(C.id, { design: 1, swap_with: null }), put(id(0x999), { design: 3, swap_with: null })])
    ok('venue stamps, routes: wrong requests', wrong.map((response) => response.status).join() === '400,400,400,404', wrong.map((response) => response.status).join())
  } finally {
    globalThis.permissionSession = undefined
  }
}

/** The venues there are when the migration runs: `before` is a database just before it. */
export async function venueStampUpgradeChecks(before, ok) {
  await before.exec(`insert into public.venues (name, city, created_at) select case when n % 4 = 0 then 'An Older Long Venue Name ' || n else 'Old ' || n end, 'Boston', now() - n * interval '1 day' from generate_series(1, 60) n`)
  const log = async () => (await before.query('select (select count(*) from private.audit_changes)::int + (select count(*) from private.audit_events)::int c')).rows[0].c
  const others = async () => (await before.query(`select md5(string_agg((to_jsonb(v) - 'stamp_design')::text, '|' order by v.id)) h from public.venues v`)).rows[0].h
  const [entries, rows] = [await log(), await others()]
  await before.exec(readFileSync(new URL('../../../supabase/migrations/20270106000000_venue_stamp_design.sql', import.meta.url), 'utf8'))
  const { rows: [after] } = await before.query('select count(*)::int n, count(distinct stamp_design)::int d, count(*) filter (where stamp_design is null)::int missing from public.venues')
  ok('venue stamps, upgrade: every venue there was has a design, and no two the same', after.missing === 0 && after.n >= 60 && after.d === after.n, JSON.stringify(after))
  ok('venue stamps, upgrade: nothing else of a venue changed and the audit log gained nothing', await log() === entries && await others() === rows)
  const { rows: triggers } = await before.query(`select tgname from pg_trigger where tgrelid = 'public.venues'::regclass and not tgisinternal and tgenabled <> 'O'`)
  ok('venue stamps, upgrade: every trigger of the table is on again', triggers.length === 0, JSON.stringify(triggers))
}
