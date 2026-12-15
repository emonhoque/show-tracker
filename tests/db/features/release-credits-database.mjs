import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// Release credits (MIG-043) inside the canonical database suite: one canonical row associated with every credited identity; the
// feed follows any tracked credit. All data is synthetic.

const ALEX = 'a1500000-0000-4000-8000-000000000001'
const BEA = 'a1500000-0000-4000-8000-000000000002'
const OUTSIDER = 'a1500000-0000-4000-8000-0000000000ff' // signed in, no profile
const PEOPLE = [{ id: ALEX, email: 'm15-0@example.test', name: 'Alex Fifteen' }, { id: BEA, email: 'm15-1@example.test', name: 'Bea Fifteen' }]

export async function releaseCreditChecks(db, ok) {
  const { q, one, as, member, failure } = dbSession(db)
  await seedMembers(db, PEOPLE)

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
}
