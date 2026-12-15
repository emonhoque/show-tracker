import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// Readable entity slugs (MIG-041) inside the canonical database suite: format, collisions, fallbacks, renames, reservation after
// deletion, determinism, audit and privileges. All data is synthetic.

const ALEX = 'a1500000-0000-4000-8000-000000000001'
const BEA = 'a1500000-0000-4000-8000-000000000002'
const OUTSIDER = 'a1500000-0000-4000-8000-0000000000ff' // signed in, no profile
const PEOPLE = [{ id: ALEX, email: 'm15-0@example.test', name: 'Alex Fifteen' }, { id: BEA, email: 'm15-1@example.test', name: 'Bea Fifteen' }]

export async function entitySlugChecks(db, ok) {
  const { q, one, as, member, server, failure } = dbSession(db)
  await seedMembers(db, PEOPLE)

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
}
