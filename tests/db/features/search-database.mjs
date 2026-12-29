// Phase 8A.1 global search (MIG-036) on PostgreSQL, inside the canonical database suite: matching, ranking, bounds,
// returned fields and who may search. All data is synthetic.
import '../../helpers/app/load-app-typescript.mjs'

const { searchGroups } = await import('../../../lib/global-search.ts')

const member = (n) => `f0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const artist = (n) => `f1000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const show = (n) => `f2000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const venue = (n) => `f3000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const SERIES = 'f4000000-0000-4000-8000-000000000001'
const MIA = member(1)
const OUTSIDER = member(9) // signed in, no profile

export async function searchDatabaseChecks(db, ok) {
  await db.exec(`
    set session_replication_role = replica;
    insert into auth.users (id, email) values ('${MIA}', 'mia@example.com'), ('${member(2)}', 'noah@example.com'),
      ('${member(3)}', 'pending@example.com'), ('${OUTSIDER}', 'outsider@example.com');
    insert into public.profiles (id, display_name) values ('${MIA}', 'Mia Fôrster'), ('${member(2)}', 'Noah'), ('${member(3)}', 'Pending Person');
    insert into public.member_usernames (username, user_id, claim_number) values ('mia_f', '${MIA}', 1), ('noah', '${member(2)}', 1);
    update public.profiles p set username = u.username from public.member_usernames u where u.user_id = p.id;
    set session_replication_role = origin;

    insert into public.venues (id, name, city) values ('${venue(1)}', 'Café Étoile', 'Montréal'), ('${venue(2)}', 'Sabai Lounge', 'Boston');
    insert into public.show_series (id, name) values ('${SERIES}', 'Éclair Tour');
    insert into public.artists (id, artist_name, spotify_id, is_active) values
      ('${artist(1)}', 'Tiësto', 'spTiestoAAAAAAAAAAAAAA', false), ('${artist(2)}', 'MØ', null, false), ('${artist(3)}', 'SABAI', null, false),
      ('${artist(4)}', 'Sabai Sunrise', null, false), ('${artist(5)}', 'Nova', 'spNovaAAAAAAAAAAAAAAAA', false), ('${artist(6)}', 'Nova', null, false);
    insert into public.shows (id, title, date_time, time_local, venue, city, venue_id, series_id, notes) values
      ('${show(1)}', 'Tiësto: Prismatic', now() + interval '40 days', '20:00', 'Café Étoile', 'Montréal', '${venue(1)}', '${SERIES}', 'hiddennote'),
      ('${show(2)}', 'Warehouse Night', now() - interval '40 days', '20:00', 'Big Room', 'Boston', null, null, null),
      ('${show(3)}', 'SABAI', now() + interval '10 days', '20:00', 'Big Room', 'Boston', null, null, null),
      ('${show(4)}', 'Late Set', now() + interval '5 days', '20:00', 'Sabai Lounge', 'Boston', '${venue(2)}', null, null);
    insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id) values
      ('${show(1)}', 0, 'Tiësto', 'Headliner', '${artist(1)}'), ('${show(2)}', 0, 'SABAI', 'Headliner', '${artist(3)}'),
      ('${show(2)}', 1, 'Unlisted Guest', 'Support', null);
    -- Seven shows to bound: days from now, so the listed order is known.
    insert into public.shows (id, title, date_time, time_local, venue, city)
      select ('f2000000-0000-4000-8000-' || lpad((100 + n)::text, 12, '0'))::uuid, 'Bulk ' || n,
             now() + make_interval(days => d), '20:00', 'Hall', 'Boston'
      from unnest(array[-30, -2, 20, 3, -9, 50, 12]) with ordinality t(d, n);
    -- An imported name that no account has claimed.
    insert into public.rsvps (show_id, name, status) values ('${show(2)}', 'Zed Legacy', 'going');
  `)

  const as = async (role, sub, fn) => {
    await db.exec(`set role ${role}`)
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [sub ?? ''])
    try { return await fn() } finally {
      await db.exec('reset role')
      await db.query("select set_config('request.jwt.claim.sub', '', false)")
    }
  }
  const call = async (query) => (await db.query('select public.global_search($1) r', [query])).rows[0].r
  const search = (query, sub = MIA) => as('authenticated', sub, () => call(query))
  const names = (rows) => rows.map((row) => row.title ?? row.name)
  const empty = (result) => Object.keys(result).length === 5 && Object.values(result).every((rows) => rows.length === 0)

  const plain = await search('tiesto')
  ok('search ignores accents and case, and returns the stored spelling', names(plain.artists).join() === 'Tiësto' && names(plain.shows).join() === 'Tiësto: Prismatic', JSON.stringify(plain))
  ok('accented, upper-case and decomposed input find the same records', [await search('TIËSTO'), await search('Tiësto')].every((r) => JSON.stringify(r) === JSON.stringify(plain)))
  ok('letters without a decomposition match their plain form', names((await search('mo')).artists).includes('MØ'))
  const city = await search('cafe etoile montreal')
  ok('words may be spread over a venue name and its city', names(city.venues).join() === 'Café Étoile' && names(city.shows).join() === 'Tiësto: Prismatic', JSON.stringify(city))
  ok('a series is found by name', names((await search('eclair')).series).join() === 'Éclair Tour')

  const sabai = await search('sabai')
  ok('shows rank a title match, then a billed artist, then a venue', names(sabai.shows).join() === 'SABAI,Warehouse Night,Late Set', names(sabai.shows).join())
  ok('an exact artist name outranks a longer one', names(sabai.artists).join() === 'SABAI,Sabai Sunrise', names(sabai.artists).join())
  ok('a billed name without an artist identity finds its show and creates no artist result', names((await search('unlisted')).shows).join() === 'Warehouse Night' && (await search('unlisted')).artists.length === 0)
  ok('the group holding the best match leads', searchGroups(await search('sabai lounge'))[0].type === 'venues')

  const nova = searchGroups(await search('nova'))[0]
  ok('artists sharing a name are both listed and told apart', nova.results.length === 2 && new Set(nova.results.map((r) => r.context)).size === 2 && new Set(nova.results.map((r) => r.href)).size === 2, JSON.stringify(nova))

  const bulk = await search('bulk')
  const bounded = searchGroups(bulk)[0]
  ok('each group is bounded, listing upcoming shows soonest first and then past shows newest first', bulk.shows.length === 6 && bounded.more && bounded.results.map((r) => r.name).join() === 'Bulk 4,Bulk 7,Bulk 3,Bulk 6,Bulk 2', names(bulk.shows).join())

  ok('a query shorter than two characters, or blank, finds nothing', empty(await search('s')) && empty(await search('   ')) && empty(await search('')))
  ok('wildcard characters are ordinary text', empty(await search('%%')) && empty(await search('__')))
  ok('an over-long query is cut, not refused', empty(await search('x'.repeat(5000))))
  ok('show notes are not searched', empty(await search('hiddennote')))

  ok('members are found by display name or username', names((await search('forster')).members).join() === 'Mia Fôrster' && names((await search('mia_f')).members).join() === 'Mia Fôrster')
  ok('an account without a username and an unclaimed imported name are not results', empty(await search('pending person')) && empty(await search('zed legacy')))

  const fields = {}
  for (const query of ['sabai', 'eclair', 'noah']) {
    for (const [group, rows] of Object.entries(await search(query))) if (rows[0]) fields[group] = Object.keys(rows[0]).sort().join()
  }
  ok('results carry display fields only', JSON.stringify(Object.entries(fields).sort()) === JSON.stringify([
    ['artists', 'cancelled_count,disambiguation,id,image_url,name,on_spotify,postponed_count,rank,show_count,slug'],
    ['members', 'id,image_url,name,rank,username'],
    ['series', 'cancelled_count,id,image_url,name,postponed_count,rank,show_count,slug'],
    ['shows', 'city,date_time,id,lifecycle_status,poster_url,rank,slug,title,venue'],
    ['venues', 'cancelled_count,city,id,image_url,name,postponed_count,rank,show_count,slug'],
  ]), JSON.stringify(fields))

  // What the result of an artist, venue or group says agrees with its page: the shows, and apart from them those that are off.
  await db.exec(`insert into public.shows (id, title, date_time, time_local, venue, city, venue_id, series_id, lifecycle_status, lifecycle_changed_at) values
    ('${show(8)}', 'Off One', now() - interval '3 days', '20:00', 'Café Étoile', 'Montréal', '${venue(1)}', '${SERIES}', 'cancelled', now()),
    ('${show(9)}', 'Off Two', now() - interval '3 days', '20:00', 'Café Étoile', 'Montréal', '${venue(1)}', '${SERIES}', 'postponed', now());
    insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id) values ('${show(8)}', 0, 'Tiësto', 'Headliner', '${artist(1)}'), ('${show(9)}', 0, 'Tiësto', 'Headliner', '${artist(1)}');`)
  const counted = searchGroups(await search('tiesto')).concat(searchGroups(await search('etoile')), searchGroups(await search('eclair')))
  const line = (type) => counted.filter((group) => group.type === type).flatMap((group) => group.results.map((r) => r.context)).at(0)
  ok('a cancelled or postponed show is none of the shows a result counts, and is named', ['artists', 'venues', 'series'].every((type) => line(type).endsWith('1 show, 1 cancelled, 1 postponed')), JSON.stringify(['artists', 'venues', 'series'].map(line)))
  ok('and is found itself, with its status in place of the date', searchGroups(await search('off one'))[0].results[0].context.startsWith('Cancelled · '))
  await db.exec(`delete from public.shows where id in ('${show(8)}', '${show(9)}')`)

  ok('a signed-in account without a profile finds nothing', empty(await search('sabai', OUTSIDER)) && empty(await search('noah', OUTSIDER)))
  const denied = (role) => as(role, null, () => call('sabai').then(() => false, (error) => error.code === '42501'))
  ok('anonymous and service roles cannot run the search', await denied('anon') && await denied('service_role'))
  const functions = (await db.query(`select prosecdef from pg_proc where proname in ('global_search', 'search_key', 'search_rank')`)).rows
  ok('the three search functions run with the caller\'s rights', functions.length === 3 && functions.every((f) => !f.prosecdef))
  ok('artist identity keys still tell accented and unaccented names apart', (await db.query(
    "select private.artist_name_key('Tiësto') <> private.artist_name_key('Tiesto') as apart")).rows[0].apart === true)
}
