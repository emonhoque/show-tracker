// MAINT-15 database checks (MIG-041 to MIG-043) inside the canonical database suite. All data is synthetic.
//
//   Slugs: format, collisions, fallbacks, renames, reservation after deletion, determinism, audit, privileges.
//   Releases: one canonical row associated with every credited identity; the feed follows any tracked credit.
//   Achieved dates: only the date, evidence and rule of a held award change; the epoch, privileges and notifications.

const ALEX = 'a1500000-0000-4000-8000-000000000001'
const BEA = 'a1500000-0000-4000-8000-000000000002'
const OUTSIDER = 'a1500000-0000-4000-8000-0000000000ff' // signed in, no profile

export async function maint15DatabaseChecks(db, ok) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  const one = async (sql, params) => (await q(sql, params))[0]
  const as = async (role, sub, fn) => {
    await db.exec(`set role ${role}`)
    await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)",
      [sub ?? '', sub ? JSON.stringify({ sub, role }) : '{}'])
    try { return await fn() } finally {
      await db.exec('reset role')
      await db.query("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)")
    }
  }
  const member = (sub, fn) => as('authenticated', sub, fn)
  const server = (fn) => as('service_role', null, fn)
  const failure = async (fn) => { try { await fn(); return null } catch (e) { await db.exec('rollback').catch(() => {}); return e } }

  for (const [i, id] of [ALEX, BEA].entries()) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [`m15-${i}@example.test`, `m15-${i}`])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, `m15-${i}@example.test`, JSON.stringify({ invite_token: `m15-${i}`, display_name: ['Alex Fifteen', 'Bea Fifteen'][i] })])
  }

  // -- Slugs ---------------------------------------------------------------------------------------------------------
  const artist = async (name, disambiguation = null, created = '2026-01-01T00:00:00Z') => (await one(
    'insert into public.artists (artist_name, disambiguation, created_at, is_active) values ($1, $2, $3, false) returning id, slug', [name, disambiguation, created]))
  const first = await artist('Night Harbor')
  const second = await artist('Night Harbor', 'Portland band')
  const third = await artist('Night Harbor')
  ok('same-name artists receive distinct slugs: the name, then the disambiguation, then a number',
    [first.slug, second.slug, third.slug].join() === 'night-harbor,night-harbor-portland-band,night-harbor-2', [first.slug, second.slug, third.slug].join())
  const accents = await artist('Björk & Sigur Rós’ Friends')
  const cyrillic = await artist('Кино')
  const uuidLike = await artist('3f9a1c2e-1111-4111-8111-111111111111')
  const long = await artist('The '.repeat(10) + 'Extraordinarily Long Name Of A Band That Keeps Going On And On Forever')
  ok('accents fold, ampersands read "and", apostrophes join their word',
    accents.slug === 'bjork-and-sigur-ros-friends', accents.slug)
  ok('a name with no Latin letters falls back to the type and a short id; a UUID-shaped name is prefixed, never a UUID',
    cyrillic.slug === `artist-${cyrillic.id.slice(0, 8)}` && uuidLike.slug === 'artist-3f9a1c2e-1111-4111-8111-111111111111', `${cyrillic.slug} ${uuidLike.slug}`)
  ok('a long name is cut at a word boundary within 60 characters', long.slug.length <= 60 && !long.slug.endsWith('-') && long.slug.startsWith('the-the-'), long.slug)

  const venue = await one("insert into public.venues (name, city) values ('The Sinclair', 'Cambridge') returning id, slug")
  const venue2 = await one("insert into public.venues (name, city) values ('The Sinclair', 'Boston') returning id, slug")
  ok('venues add the city on a collision', venue.slug === 'the-sinclair' && venue2.slug === 'the-sinclair-boston', `${venue.slug} ${venue2.slug}`)
  const show = await one("insert into public.shows (title, date_time, venue, time_local) values ('Night Harbor with Second Light', '2026-09-10T00:30:00Z', 'The Sinclair', '20:30') returning id, slug")
  const show2 = await one("insert into public.shows (title, date_time, venue, time_local) values ('Night Harbor with Second Light', '2026-09-09T23:00:00Z', 'Elsewhere', '19:00') returning id, slug")
  ok('a show slug is its title and Eastern date (00:30 UTC on 10 September is 9 September in Boston); a same-day repeat is numbered',
    show.slug === 'night-harbor-with-second-light-2026-09-09' && show2.slug === 'night-harbor-with-second-light-2026-09-09-2', `${show.slug} ${show2.slug}`)
  const group = await one("insert into public.show_series (name) values ('Harbor Fest 2026') returning id, slug")
  ok('an event group slug is its name', group.slug === 'harbor-fest-2026', group.slug)

  const resolve = (type, slug, sub = ALEX) => member(sub, async () => (await one('select public.resolve_entity_slug($1, $2) id', [type, slug])).id)
  await member(ALEX, () => q("update public.artists set artist_name = 'Night Harbour' where id = $1", [first.id]))
  const renamed = await one('select slug from public.artists where id = $1', [first.id])
  ok('a member rename issues a new slug and the old one still resolves to the same artist',
    renamed.slug === 'night-harbour' && await resolve('artist', 'night-harbor') === first.id && await resolve('artist', 'night-harbour') === first.id)
  const fourth = await artist('Night Harbor')
  ok('an earlier slug is never reassigned: a new artist with the old name is numbered', fourth.slug === 'night-harbor-3', fourth.slug)
  await member(ALEX, () => q("update public.artists set artist_name = 'Night Harbor' where id = $1", [first.id]))
  ok('renaming back reuses the entity\'s own earlier slug', (await one('select slug from public.artists where id = $1', [first.id])).slug === 'night-harbor')
  await q("update public.shows set date_time = '2026-10-01T00:00:00Z' where id = $1", [show.id])
  ok('a date change gives a show a new slug and keeps the old one', (await one('select slug from public.shows where id = $1', [show.id])).slug === 'night-harbor-with-second-light-2026-09-30' &&
    await resolve('show', 'night-harbor-with-second-light-2026-09-09') === show.id)
  await q("update public.shows set notes = 'Doors at seven' where id = $1", [show.id])
  ok('an edit that leaves the name and date alone keeps the slug', (await one('select slug from public.shows where id = $1', [show.id])).slug === 'night-harbor-with-second-light-2026-09-30')
  await q('delete from public.show_series where id = $1', [group.id])
  const group2 = await one("insert into public.show_series (name) values ('Harbor Fest 2026') returning slug")
  ok('a deleted entity keeps its slug reserved: the old link still names the deleted group, a new one is numbered',
    group2.slug === 'harbor-fest-2026-2' && await resolve('group', 'harbor-fest-2026') === group.id, group2.slug)
  ok('an unknown slug and a slug of another type resolve to nothing', await resolve('artist', 'no-such-artist') === null && await resolve('venue', 'night-harbor') === null)

  const forced = await one("insert into public.artists (artist_name, slug, is_active) values ('Forced Slug', 'chosen-by-writer', false) returning slug")
  ok('a supplied slug is replaced by the assigned one', forced.slug === 'forced-slug', forced.slug)
  const memberSlugWrite = await failure(() => member(ALEX, () => q("update public.artists set slug = 'hijack' where id = $1", [second.id])))
  const memberHistoryRead = await failure(() => member(ALEX, () => q('select * from public.entity_slugs')))
  const memberHistoryWrite = await failure(() => member(ALEX, () => q("insert into public.entity_slugs (entity_type, slug, entity_id) values ('artist', 'x', $1)", [second.id])))
  const serverHistoryRead = await failure(() => server(() => q('select * from public.entity_slugs')))
  ok('members cannot write a slug or read or write the history; the server role holds nothing on the history either',
    [memberSlugWrite, memberHistoryRead, memberHistoryWrite, serverHistoryRead].every((e) => e?.code === '42501'),
    [memberSlugWrite, memberHistoryRead, memberHistoryWrite, serverHistoryRead].map((e) => e?.code).join())
  const anonResolve = await failure(() => as('anon', null, () => q("select public.resolve_entity_slug('artist', 'night-harbor')")))
  ok('signed-out callers cannot resolve a slug, and a signed-in account without a profile resolves nothing',
    anonResolve?.code === '42501' && await resolve('artist', 'night-harbor', OUTSIDER) === null)
  ok('members read slugs with the entities they can already read',
    (await member(ALEX, () => q('select slug from public.venues where id = $1', [venue.id])))[0]?.slug === 'the-sinclair')

  const auditBefore = (await one('select count(*)::int c from private.audit_changes')).c
  await member(ALEX, () => q("update public.venues set name = 'The Sinclair Music Hall' where id = $1", [venue.id]))
  const audit = await q("select changes from private.audit_changes where entity_id = $1 order by id", [venue.id])
  ok('a rename is audited as a name change only; the slug is never an audited field',
    (await one('select count(*)::int c from private.audit_changes')).c === auditBefore + 1 &&
    audit.every((row) => !('slug' in row.changes)) && 'name' in audit.at(-1).changes, JSON.stringify(audit))

  // Determinism: the same rows inserted in a different physical order receive the same slugs (creation time, then id).
  const ids = ['a15d0000-0000-4000-8000-000000000001', 'a15d0000-0000-4000-8000-000000000002', 'a15d0000-0000-4000-8000-000000000003']
  await db.exec('begin')
  // Recreate the pre-backfill state inside this rolled-back transaction: rows without a slug.
  await db.exec("alter table public.artists alter column slug drop not null")
  await db.exec("alter table public.artists disable trigger zz_entity_slug")
  for (const id of [...ids].reverse()) await q("insert into public.artists (id, artist_name, created_at, is_active, slug) values ($1, 'Echo Unit', '2025-01-01T00:00:00Z', false, null)", [id])
  await db.exec("alter table public.artists enable trigger zz_entity_slug")
  for (const r of await q("select id from public.artists where artist_name = 'Echo Unit' order by created_at nulls first, id")) {
    await q('update public.artists set slug = null where id = $1', [r.id])
  }
  const echo = await q("select id, slug from public.artists where artist_name = 'Echo Unit' order by id")
  await db.exec('rollback')
  ok('the backfill order is creation time, then id, whatever order the rows were written in',
    echo.map((r) => r.slug).join() === 'echo-unit,echo-unit-2,echo-unit-3', echo.map((r) => r.slug).join())

  // -- Releases ------------------------------------------------------------------------------------------------------
  const spA = 'AaAaAaAaAaAaAaAaAaAa01'
  const spB = 'BbBbBbBbBbBbBbBbBbBb02'
  const trackedA = await one("insert into public.artists (artist_name, spotify_id, is_active) values ('Credit A', $1, true) returning id", [spA])
  const quietB = await one("insert into public.artists (artist_name, spotify_id, is_active) values ('Credit B', $1, false) returning id", [spB])
  const credits = (...list) => JSON.stringify(list.map(([id, name]) => ({ id, name })))
  await q(`insert into public.releases (artist_id, spotify_id, name, release_date, artists) values
    ($1, 'rel-collab', 'Collab', current_date - 3, $3),
    ($2, 'rel-b-solo', 'B Solo', current_date - 2, $4),
    ($2, 'rel-b-feat-a', 'B feat. A', current_date - 1, $5),
    ($2, 'rel-old', 'Old', current_date - 400, $5)`,
  [trackedA.id, quietB.id, credits([spA, 'Credit A'], [spB, 'Credit B'], ['ZzZzZzZzZzZzZzZzZzZz99', 'Uncredited']),
    credits([spB, 'Credit B']), credits([spB, 'Credit B'], [spA, 'Credit A'])])
  const feed = await member(ALEX, async () => (await q("select spotify_id from public.release_feed(current_date - 30) order by release_date desc, id")).map((r) => r.spotify_id))
  ok('the feed lists a release once when any credited artist is tracked, including one recorded by an untracked artist',
    feed.join() === 'rel-b-feat-a,rel-collab', feed.join())
  const pageOf = (id) => member(ALEX, async () => (await q('select spotify_id from public.artist_releases($1, current_date - 30) order by release_date desc, id', [id]))
    .map((r) => r.spotify_id))
  ok('a collaboration appears on every credited artist\'s page, matched only by exact Spotify id',
    (await pageOf(trackedA.id)).join() === 'rel-b-feat-a,rel-collab' && (await pageOf(quietB.id)).join() === 'rel-b-feat-a,rel-b-solo,rel-collab')
  const anonFeed = await failure(() => as('anon', null, () => q('select * from public.release_feed(current_date)')))
  const outsiderFeed = await as('authenticated', OUTSIDER, () => q('select * from public.release_feed(current_date - 30)'))
  ok('signed-out callers cannot read the feed; an account without a profile reads nothing (RLS)', anonFeed?.code === '42501' && outsiderFeed.length === 0)
  ok('the release functions run as the caller and the credits index exists',
    (await q("select count(*)::int c from pg_proc where proname in ('release_feed', 'artist_releases') and prosecdef")).at(0).c === 0 &&
    (await q("select 1 from pg_indexes where indexname = 'releases_artists_credits_idx'")).length === 1)

  // -- Achieved-date corrections -------------------------------------------------------------------------------------
  const epoch = () => server(async () => (await one('select public.read_badge_input_epoch() e')).e)
  await q(`insert into public.user_badges (user_id, badge_key, scope_year, unlocked_at, metadata) values
    ($1, 'shows_5', null, '2026-03-01T00:00:00Z', '{"v":1,"achievedOn":"2026-02-20","evidence":{"shows":[]},"rule":"shows_5@1","origin":"rsvp"}'),
    ($1, 'yearly_warrior', 2024, '2025-01-02T00:00:00Z', null),
    ($2, 'shows_5', null, '2026-03-01T00:00:00Z', '{"v":1,"achievedOn":"2026-02-20","evidence":{},"rule":"shows_5@1","origin":"rsvp"}')`, [ALEX, BEA])
  const rows = async (user) => q('select badge_key, scope_year, unlocked_at, metadata from public.user_badges where user_id = $1 order by badge_key', [user])
  const correct = (user, list, at) => server(async () => (await one('select public.correct_badge_dates($1, $2, $3) e', [user, at, JSON.stringify(list)])).e)
  const beaBefore = JSON.stringify(await rows(BEA))
  const stale = await epoch()
  await q('update public.venues set city = city where false')
  ok('a stale epoch writes nothing and returns null', await correct(ALEX, [{ badge_key: 'shows_5', scope_year: null, achievedOn: '2025-12-01', evidence: { shows: [] }, rule: 'shows_5@1' }], stale) === null &&
    (await rows(ALEX))[0].metadata.achievedOn === '2026-02-20')
  const before = await rows(ALEX)
  const next = await correct(ALEX, [
    { badge_key: 'shows_5', scope_year: null, achievedOn: '2025-12-01', evidence: { shows: ['a1500000-0000-4000-8000-0000000000aa'] }, rule: 'shows_5@1' },
    { badge_key: 'yearly_warrior', scope_year: 2024, achievedOn: '2024-11-30', evidence: { shows: [] }, rule: 'yearly_warrior@1' },
    { badge_key: 'not_held', scope_year: null, achievedOn: '2024-01-01', evidence: {}, rule: 'not_held@1' },
  ], await epoch())
  const after = await rows(ALEX)
  ok('a correction changes only the achieved date, evidence and rule; key, scope, recorded date and origin stay',
    after.length === before.length && after[0].badge_key === 'shows_5' && after[0].metadata.achievedOn === '2025-12-01' &&
    after[0].metadata.origin === 'rsvp' && after[0].unlocked_at.getTime() === before[0].unlocked_at.getTime() &&
    after[1].metadata.achievedOn === '2024-11-30' && after[1].unlocked_at.getTime() === before[1].unlocked_at.getTime())
  ok('an award recorded without version 1 metadata gains it as backfill, so it is never announced', after[1].metadata.v === 1 && after[1].metadata.origin === 'backfill')
  ok('a correction for an edition the member does not hold creates nothing; another member is untouched',
    after.every((r) => r.badge_key !== 'not_held') && JSON.stringify(await rows(BEA)) === beaBefore)
  ok('the call returns the epoch after its own write, which the award writer then accepts', typeof next === 'string' && next === await epoch())
  ok('a repeated identical correction changes nothing (idempotent)', await correct(ALEX, [
    { badge_key: 'shows_5', scope_year: null, achievedOn: '2025-12-01', evidence: { shows: ['a1500000-0000-4000-8000-0000000000aa'] }, rule: 'shows_5@1' },
  ], await epoch()) !== null && JSON.stringify(await rows(ALEX)) === JSON.stringify(after))
  // A withdrawal (current records no longer support the stored date) clears only the date and evidence of a dated
  // version 1 award; it never adds version 1 metadata, never touches the recorded date or origin, and is idempotent.
  await q(`insert into public.user_badges (user_id, badge_key, scope_year, unlocked_at, metadata) values
    ($1, 'first_merch', null, '2026-03-01T00:00:00Z', null)`, [ALEX])
  const beforeWithdrawal = await rows(ALEX)
  await correct(ALEX, [
    { badge_key: 'yearly_warrior', scope_year: 2024, achievedOn: null, evidence: {}, rule: 'yearly_warrior@1', withdraw: true },
    { badge_key: 'first_merch', scope_year: null, achievedOn: null, evidence: {}, rule: 'first_merch@1', withdraw: true },
  ], await epoch())
  const withdrawn = await rows(ALEX)
  const warrior = (list) => list.find((r) => r.badge_key === 'yearly_warrior')
  ok('a withdrawal clears the achieved date and evidence, keeping version, origin, key, scope and recorded date',
    warrior(withdrawn).metadata.achievedOn === null && JSON.stringify(warrior(withdrawn).metadata.evidence) === '{}' &&
    warrior(withdrawn).metadata.v === 1 && warrior(withdrawn).metadata.origin === 'backfill' && warrior(withdrawn).scope_year === 2024 &&
    warrior(withdrawn).unlocked_at.getTime() === warrior(beforeWithdrawal).unlocked_at.getTime(), JSON.stringify(warrior(withdrawn)))
  ok('a withdrawal never gives an undated legacy award version 1 metadata, and leaves every other award as it was',
    withdrawn.find((r) => r.badge_key === 'first_merch').metadata === null &&
    JSON.stringify(withdrawn.filter((r) => r.badge_key !== 'yearly_warrior')) === JSON.stringify(beforeWithdrawal.filter((r) => r.badge_key !== 'yearly_warrior')))
  await correct(ALEX, [{ badge_key: 'yearly_warrior', scope_year: 2024, achievedOn: null, evidence: { shows: [] }, rule: 'yearly_warrior@1', withdraw: true }], await epoch())
  ok('withdrawing an already undated award changes nothing', JSON.stringify(await rows(ALEX)) === JSON.stringify(withdrawn))
  await correct(ALEX, [{ badge_key: 'yearly_warrior', scope_year: 2024, achievedOn: '2024-11-30', evidence: {}, rule: 'yearly_warrior@1' }], await epoch())
  ok('records that support a date again restore it through an ordinary correction', warrior(await rows(ALEX)).metadata.achievedOn === '2024-11-30')
  await q("delete from public.user_badges where user_id = $1 and badge_key = 'first_merch'", [ALEX])

  const refusals = await Promise.all([
    [{ badge_key: 'shows_5', scope_year: null, achievedOn: null, evidence: {}, rule: 'r' }],
    [{ badge_key: 'shows_5', scope_year: null, achievedOn: '2025-12-01', evidence: {}, rule: 'r', withdraw: true }],
    [{ badge_key: 'shows_5', scope_year: null, evidence: {}, rule: 'r', withdraw: true }],
    [{ badge_key: 'shows_5', scope_year: null, achievedOn: null, evidence: {}, rule: 'r', withdraw: 'yes' }],
    [{ badge_key: 'shows_5', scope_year: null, achievedOn: '2025-13-01', evidence: {}, rule: 'r' }],
    [{ badge_key: 'shows_5', scope_year: null, evidence: {}, rule: 'r' }],
    'not a list',
  ].map(async (list) => (await failure(async () => correct(ALEX, list, await epoch())))?.code))
  ok('an unknown, malformed or missing date is refused (22023) unless the entry is an explicit withdrawal with a null date',
    refusals.every((c) => c === '22023'), refusals.join())
  const outsider = await failure(async () => correct(OUTSIDER, [], await epoch()))
  const memberCall = await failure(() => member(ALEX, () => q("select public.correct_badge_dates($1, '1', '[]')", [ALEX])))
  ok('only the server role may correct, and only for a member', outsider?.code === '42501' && memberCall?.code === '42501')
  const delivered = await member(ALEX, async () => (await one('select public.claim_badge_notifications() c')).c)
  ok('dating history announces nothing new: only the award that was always version 1 and unseen is delivered',
    delivered.items.map((i) => i.badge_key).join() === 'shows_5', JSON.stringify(delivered.items))
}
