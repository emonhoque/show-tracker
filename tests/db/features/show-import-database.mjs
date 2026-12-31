import { dbSession } from '../../helpers/database/db-session.mjs'
// MAINT-17 database checks (MIG-045): the operation an import runs as, its posters, and the duplicate rule. All data is synthetic.
// The import itself is in show-package-database.mjs.

const ADMIN = 'a1700000-0000-4000-8000-0000000000ad'
const ADMIN2 = 'a1700000-0000-4000-8000-0000000000ae'
const MEMBER = 'a1700000-0000-4000-8000-000000000001'
const OUTSIDER = 'a1700000-0000-4000-8000-0000000000ff' // signed in, no profile
const OP1 = 'b1700000-0000-4000-8000-000000000001'
const OP2 = 'b1700000-0000-4000-8000-000000000002'
const OP3 = 'b1700000-0000-4000-8000-000000000003'
const OP4 = 'b1700000-0000-4000-8000-000000000004'
const STORE = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com'
const hex = (c) => c.repeat(64)
const DIGEST = (n) => String(n).padStart(64, '0')

export async function showImportDatabaseChecks(db, ok) {
  const { q, one, as, member, failure } = dbSession(db)

  for (const [i, id] of [ADMIN, ADMIN2, MEMBER].entries()) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [`m17-${i}@example.test`, `m17-${i}`])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, `m17-${i}@example.test`, JSON.stringify({ invite_token: `m17-${i}`, display_name: ['Ada Admin', 'Abe Admin', 'Mo Member'][i] })])
  }
  await db.query('insert into app_admins(user_id) values ($1), ($2)', [ADMIN, ADMIN2])

  const begin = (sub, id, digest, shows = 1, posters = []) =>
    member(sub, async () => (await one('select public.begin_show_import($1, $2, $3, $4) r', [id, digest, shows, posters])).r)
  const record = (sub, id, hash, url) => member(sub, () => q('select public.record_show_import_poster($1, $2, $3)', [id, hash, url]))
  const status = (sub, id) => member(sub, async () => (await one('select public.show_import_status($1) r', [id])).r)
  const release = (sub, id) => member(sub, async () => (await one('select public.release_show_import_posters($1) r', [id])).r)
  const posterUrl = (op, hash, ext = 'jpg') => `${STORE}/posters/import-${op}-${hash.slice(0, 16)}.${ext}`

  // Existing data the batch reuses or collides with.
  const existingVenue = await one("insert into public.venues (name, city) values ('Harbor Hall', 'Boston') returning id")
  const existingShow = await one(`insert into public.shows (title, date_time, venue, city, time_local, venue_id)
    values ('Existing Night', '2027-04-10T23:30:00Z', 'Harbor Hall', 'Boston', '19:30', $1) returning id`, [existingVenue.id])

  // -- Authorization ---------------------------------------------------------------------------------------------------
  for (const [label, sub] of [['an ordinary member', MEMBER], ['a signed-in account without a profile', OUTSIDER]]) {
    const refused = []
    for (const call of [() => begin(sub, OP1, DIGEST(1)), () => member(sub, () => q("select public.run_show_package($1, $2, '{}')", [OP1, DIGEST(1)])), () => status(sub, OP1),
      () => release(sub, OP1), () => record(sub, OP1, hex('a'), posterUrl(OP1, hex('a')))]) refused.push(await failure(call))
    ok(`${label} is refused by every import function (42501)`, refused.every((e) => e?.code === '42501'), refused.map((e) => e?.code).join())
  }
  const anon = await failure(() => as('anon', null, () => q('select public.begin_show_import($1, $2, 1, $3)', [OP1, DIGEST(1), []])))
  ok('anonymous callers have no execute privilege', /permission denied/.test(anon?.message ?? ''), anon?.message)
  const tableRead = await failure(() => member(ADMIN, () => q('select * from private.show_imports')))
  ok('no API role can read the operation table, administrators included', /permission denied/.test(tableRead?.message ?? ''), tableRead?.message)

  // -- Operation lifecycle --------------------------------------------------------------------------------------------------
  const P1 = hex('a')
  const P2 = hex('b')
  const started = await begin(ADMIN, OP1, DIGEST(1), 3, [P1])
  ok('an administrator begins an operation, pending with no posters', started.status === 'pending' && JSON.stringify(started.posters) === '{}', JSON.stringify(started))
  const otherAdmin = await failure(() => begin(ADMIN2, OP1, DIGEST(1), 3, [P1]))
  ok('another administrator cannot take over the operation', otherAdmin?.code === '42501', otherAdmin?.message)
  ok("another administrator cannot read it either", (await failure(() => status(ADMIN2, OP1)))?.code === 'P0002')
  const unexpected = await failure(() => record(ADMIN, OP1, P2, posterUrl(OP1, P2)))
  ok('a poster that is not part of the batch is refused', unexpected?.code === '22023', unexpected?.message)
  const foreignUrl = []
  for (const url of [posterUrl(OP2, P1), `https://evil.public.blob.vercel-storage.com/posters/import-${OP1}-${P1.slice(0, 16)}.jpg`, `${STORE}/posters/1700000000-abc.jpg`]) {
    foreignUrl.push(await failure(() => record(ADMIN, OP1, P1, url)))
  }
  ok("an address outside this operation's poster names is refused (another operation, another store, an ordinary poster)",
    foreignUrl.every((e) => e?.code === '22023'), foreignUrl.map((e) => e?.code).join())
  ok('a stored poster is recorded on the pending operation', (await failure(() => record(ADMIN, OP1, P1, posterUrl(OP1, P1)))) === null)

  // -- Release ----------------------------------------------------------------------------------------------------------------
  await begin(ADMIN, OP3, DIGEST(3), 1, [P2])
  await record(ADMIN, OP3, P2, posterUrl(OP3, P2, 'png'))
  const released = await release(ADMIN, OP3)
  ok("the operation's unreferenced posters are released for deletion, once", released.length === 1 && released[0] === posterUrl(OP3, P2, 'png') && (await release(ADMIN, OP3)).length === 0)
  // A poster some show uses is never released.
  await begin(ADMIN, OP4, DIGEST(5), 1, [P2])
  await record(ADMIN, OP4, P2, posterUrl(OP4, P2))
  await q('update public.shows set poster_url = $1 where id = $2', [posterUrl(OP4, P2), existingShow.id])
  ok('a poster referenced by any show is never released', (await release(ADMIN, OP4)).length === 0)

  // -- The duplicate rule ----------------------------------------------------------------------------------------------------
  const kind = async (a, b) => (await one('select private.import_duplicate_kind($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) k', [...a, ...b])).k
  const V = existingVenue.id
  ok('same venue, title and time is confirmed; spacing and ASCII case are ignored',
    await kind(['Night  Out', '20:00', V, 'Harbor Hall', 'Boston', []], ['night out', '20:00', V, 'x', 'y', []]) === 'confirmed')
  ok('an early and a late show (same title and venue, different time) are only possible duplicates',
    await kind(['Night Out', '18:00', null, 'Harbor Hall', 'Boston', []], ['Night Out', '21:00', null, 'harbor hall', 'boston', []]) === 'possible')
  ok('a shared artist at another venue is a possible duplicate', await kind(['A', '20:00', null, 'X', 'Boston', ['n:act']], ['B', '20:00', null, 'Y', 'Boston', ['n:act']]) === 'possible')
  ok('different venue, title and artists is no duplicate', await kind(['A', '20:00', null, 'X', 'Boston', ['n:a']], ['B', '20:00', null, 'Y', 'Boston', ['n:b']]) === null)
}
