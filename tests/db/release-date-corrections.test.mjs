// An old release whose date Spotify corrects to these days is not announced as new, whoever writes the correction (20270206000000): a member's
// "Check for new releases" (the application's own code), the Music Bot's guarded update, and the Spotify refresh. A release that is new and only
// had a wrong date at first is announced all the same. In-process PostgreSQL with every migration, synthetic data only.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import test, { after, before } from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { dbSession } from '../helpers/database/db-session.mjs'
import { memberRest } from '../helpers/database/member-rest.mjs'
import { installDir } from '../helpers/database/migration-source.mjs'
import { STUBS } from '../helpers/database/supabase-stubs.mjs'
import { seedMembers } from '../helpers/database/synthetic-members.mjs'

registerHooks({ resolve: (specifier, context, next) => (specifier === 'server-only' ? { shortCircuit: true, url: 'data:text/javascript,' } : next(specifier, context)) })
const { storeArtistReleases } = await import('../../lib/release-refresh.ts')
const FILE = '20270206000000_release_date_corrections.sql'
const ADA = 'ce000000-0000-4000-8000-000000000001'
const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
const { q, one, member, server } = dbSession(db)
const sql = (name) => readFileSync(join(installDir(), name), 'utf8')
const SPOTIFY_ARTIST = 'A'.repeat(22)
let artist, app, count = 0, days

/** A release as Spotify describes it. */
const album = (id, release_date) => ({
  id, name: `Release ${id.slice(-3)}`, album_type: 'album', release_date, total_tracks: 10,
  external_urls: { spotify: `https://open.spotify.com/album/${id}` }, images: [{ url: 'https://i.scdn.co/image/x' }], artists: [{ id: SPOTIFY_ARTIST, name: 'Synthetic Act' }],
})
/** Stores a release that Show Tracker has known since `known` days ago, with a first date. */
async function stored(date, known) {
  const id = String(++count).padStart(22, '0')
  assert.equal((await storeArtistReleases(app, artist, [album(id, date)])).error, null)
  await db.query("update public.releases set created_at = now() - make_interval(days => $2) where spotify_id = $1", [id, known])
  return id
}
/** The three that write a corrected date. */
const WRITERS = {
  'a manual refresh': async (id, date) => assert.deepEqual(await storeArtistReleases(app, artist, [album(id, date)]), { inserted: 0, error: null }),
  // As src/modules/music/queries.ts of the bot does it: only what changed, and only if it is still what was read.
  'the Music Bot': async (id, date) => {
    const was = (await one('select release_date::text d from public.releases where spotify_id = $1', [id])).d
    const { data, error } = await app.from('releases').update({ release_date: date }).eq('spotify_id', id).filter('release_date', 'eq', was).select('id')
    assert.deepEqual([error, data.length], [null, 1])
  },
  'the Spotify refresh': async (id, date) => {
    const { id: release } = await one('select id from public.releases where spotify_id = $1', [id])
    const { error } = await app.rpc('record_spotify_release_refresh', { p_release_id: release, p_spotify_id: id, p_name: 'Corrected', p_release_type: 'album', p_release_date: date, p_total_tracks: 10,
      p_image: null, p_spotify_url: `https://open.spotify.com/album/${id}`, p_artists: [{ id: SPOTIFY_ARTIST, name: 'Synthetic Act' }], p_outcome: 'ok', p_error_code: null })
    assert.equal(error, null)
  },
}
const claimed = async () => (await server(() => q('select release_spotify_id id from public.claim_release_announcements(50)'))).map((row) => row.id)

before(async () => {
  await db.exec(STUBS)
  for (const file of readdirSync(installDir()).filter((name) => name.endsWith('.sql')).sort()) await db.exec(sql(file))
  await seedMembers(db, [{ id: ADA, email: 'ada@example.test', name: 'Ada' }], [ADA])
  const day = async (ago) => (await one("select ((now() at time zone 'America/New_York')::date - $1::int)::text d", [ago])).d
  days = { today: await day(0), yesterday: await day(1), twoAgo: await day(2), threeAgo: await day(3), tomorrow: await day(-1) }
  artist = (await one("insert into public.artists (artist_name, spotify_id, spotify_url, is_active) values ('Synthetic Act', $1, $2, true) returning id", [SPOTIFY_ARTIST, `https://open.spotify.com/artist/${SPOTIFY_ARTIST}`])).id
  await member(ADA, () => q("select public.admin_set_discord_server('111111111111111111', 'America/New_York')"))
  await member(ADA, () => q("select public.admin_set_discord_destination('releases', '523456789012345678', null, null, null)"))
  // The days before today count as well, as on a server that has announced for a while.
  await db.exec("update private.discord_destinations set announce_from = announce_from - 30 where kind = 'releases'")
  app = await memberRest(db, null, 'service_role')
})
after(() => db.close())

test('an old release whose date is corrected to these days stays quiet, whoever corrects it', async () => {
  for (const [who, correct] of Object.entries(WRITERS)) {
    for (const date of [days.today, days.yesterday, days.twoAgo]) {
      const id = await stored('2019-05-01', 30)
      await correct(id, date)
      assert.equal((await one('select release_date::text d from public.releases where spotify_id = $1', [id])).d, date, `${who} writes the date`)
      assert.deepEqual(await claimed(), [], `${who}, to ${date}`)
      // Reading the release again changes nothing about it.
      await WRITERS['a manual refresh'](id, date)
      assert.deepEqual(await claimed(), [], `${who}, read again`)
    }
  }
})

test('a release that is new, and had a wrong date at first, is announced', async () => {
  for (const who of ['a manual refresh', 'the Music Bot']) {
    for (const [known, date] of [[0, days.today], [1, days.today], [0, days.yesterday], [2, days.twoAgo]]) {
      // Spotify first named only the year, so the first of January was stored; a date of last year stands for it on any day of the year.
      const id = await stored('2020', known)
      assert.deepEqual(await claimed(), [])
      await WRITERS[who](id, date)
      assert.deepEqual(await claimed(), [id], `${who}: known for ${known} days, out on ${date}`)
    }
  }
})

test('a correction within these days, and a release found with a date of these days, are announced as before', async () => {
  const moved = await stored(days.twoAgo, 2), found = await stored(days.today, 0)
  await WRITERS['the Music Bot'](moved, days.yesterday)
  assert.deepEqual((await claimed()).sort(), [moved, found].sort())
  await WRITERS['a manual refresh'](moved, days.today)
  assert.deepEqual(await claimed(), [], 'once only')
})

test('a correction to a day still to come ends the silence; the release is announced on that day', async () => {
  const id = await stored('2019-05-01', 30)
  const quiet = async () => (await one('select c.suppress_announcement s from private.spotify_refresh_release_checks c join public.releases r on r.id = c.release_id where r.spotify_id = $1', [id])).s
  await WRITERS['a manual refresh'](id, days.yesterday)
  assert.equal(await quiet(), true)
  await WRITERS['the Music Bot'](id, days.tomorrow)
  assert.equal(await quiet(), false)
  assert.deepEqual(await claimed(), [])
})

test('the silence is no check of the release: the refresh still reads it in its turn', async () => {
  const id = await stored('2019-05-01', 30)
  await db.query('delete from private.spotify_refresh_release_checks c using public.releases r where r.id = c.release_id and r.spotify_id = $1', [id])
  await WRITERS['the Music Bot'](id, days.today)
  const row = await one('select c.checked_at, c.status, c.suppress_announcement s from private.spotify_refresh_release_checks c join public.releases r on r.id = c.release_id where r.spotify_id = $1', [id])
  assert.deepEqual(row, { checked_at: null, status: 'ok', s: true })
})

test('nobody can call the function, and the migration leaves nothing behind when it fails', async () => {
  const [{ fn }] = await q("select oid::regprocedure::text fn from pg_proc where proname = 'release_date_corrected'")
  for (const role of ['anon', 'authenticated', 'service_role']) assert.equal((await one('select has_function_privilege($1, $2, $3) may', [role, fn, 'execute'])).may, false, role)
  await db.exec('drop trigger release_date_corrected on public.releases; drop function private.release_date_corrected()')
  const left = () => one("select (select count(*) from pg_proc where proname = 'release_date_corrected')::int f, (select count(*) from pg_trigger where tgname = 'release_date_corrected')::int t")
  await assert.rejects(db.exec(sql(FILE).replace(/\ncommit;\s*$/, '\nselect 1 / 0;\ncommit;\n')))
  await db.exec('rollback')
  assert.deepEqual(await left(), { f: 0, t: 0 })
  // Without it, as it was: the old release is taken for a new one.
  const before = await stored('2019-05-01', 30)
  await WRITERS['the Music Bot'](before, days.today)
  assert.deepEqual(await claimed(), [before])
  await db.exec(sql(FILE))
  assert.deepEqual(await left(), { f: 1, t: 1 })
})
