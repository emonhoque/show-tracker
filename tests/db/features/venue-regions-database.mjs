import { dbSession } from '../../helpers/database/db-session.mjs'
// V2.2 WS-J (FT-0202, MIG-094): venue regions for the Concert Passport. Nothing is backfilled or guessed, only an administrator sets them,
// a region needs a country, a country is a two-letter code, a change is audited, and the existing venue directory returns them and
// filters on "region not set" for the review. All data is synthetic. PGlite is one session: real roles are covered by `npm run test:auth`.

const id = (n) => `f2020000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad)
const BEN = id(1)
const BOSTON = id(0x100)
const PORTLAND_ME = id(0x101)
const PORTLAND_OR = id(0x102)

export async function venueRegionChecks(db, ok) {
  const { q, one, member, failure } = dbSession(db, { headers: true })
  await db.exec(`alter table auth.users add column if not exists banned_until timestamptz;
    create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade,
      created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);`)
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, email, name] of [[ADA, 'vr0@example.test', 'Ada Admin'], [BEN, 'vr1@example.test', 'Ben Member']]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, email, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])
  await member(BEN, () => one('select public.set_my_username($1)', ['ben_vr']))
  await db.query(`insert into public.venues (id, name, city, slug) values ($1, 'Synthetic Hall', 'Boston', 'synthetic-hall-vr'), ($2, 'Pine Room', 'Portland', 'pine-room-vr'), ($3, 'Rose Room', 'Portland', 'rose-room-vr')`, [BOSTON, PORTLAND_ME, PORTLAND_OR])

  ok('venue regions: an existing venue has no region and no country, and nothing is backfilled',
    (await q('select count(*)::int c from public.venues where region is not null or country is not null'))[0].c === 0)

  const asMember = await failure(() => member(BEN, () => one('select public.set_venue_region($1, $2, $3)', [BOSTON, 'MA', 'US'])))
  ok('venue regions: a member cannot set a region through the function', asMember?.code === '42501', JSON.stringify(asMember))
  const direct = await failure(() => member(BEN, () => q("update public.venues set region = 'MA', country = 'US' where id = $1", [BOSTON])))
  ok('venue regions: a member cannot write the columns directly', direct?.code === '42501', JSON.stringify(direct))
  ok('venue regions: a member can still read them (public venue facts)', (await member(BEN, () => q('select region, country from public.venues where id = $1', [BOSTON]))).length === 1)

  const set = await member(ADA, () => one('select public.set_venue_region($1, $2, $3) r', [BOSTON, ' MA ', 'us']))
  ok('venue regions: an administrator sets both, stored trimmed and the country in capitals', set.r.status === 'updated' && set.r.region === 'MA' && set.r.country === 'US', JSON.stringify(set))
  ok('venue regions: setting the same again changes nothing', (await member(ADA, () => one('select public.set_venue_region($1, $2, $3) r', [BOSTON, 'MA', 'US']))).r.status === 'unchanged')
  const noCountry = await failure(() => member(ADA, () => one('select public.set_venue_region($1, $2, $3)', [PORTLAND_ME, 'ME', ''])))
  ok('venue regions: a region without a country is refused and nothing is stored', noCountry?.code === '22023' && (await q('select region from public.venues where id = $1', [PORTLAND_ME]))[0].region === null, JSON.stringify(noCountry))
  const badCode = await failure(() => member(ADA, () => one('select public.set_venue_region($1, $2, $3)', [PORTLAND_ME, 'ME', 'USA'])))
  ok('venue regions: a country that is not a two-letter code is refused', !!badCode, JSON.stringify(badCode))
  ok('venue regions: an unknown venue answers not_found', (await member(ADA, () => one('select public.set_venue_region($1, $2, $3) r', [id(0x999), 'ME', 'US']))).r.status === 'not_found')
  ok('venue regions: a country alone is allowed (a country without states)', (await member(ADA, () => one('select public.set_venue_region($1, $2, $3) r', [PORTLAND_OR, '', 'GB']))).r.status === 'updated')
  await member(ADA, () => one('select public.set_venue_region($1, $2, $3)', [PORTLAND_OR, 'OR', 'US']))

  // The two Portlands share a city name and differ only by their region: the stored facts keep them apart.
  await member(ADA, () => one('select public.set_venue_region($1, $2, $3)', [PORTLAND_ME, 'ME', 'US']))
  const pair = await q("select region from public.venues where city = 'Portland' order by region")
  ok('venue regions: two cities with one name are told apart by their region', pair.map((row) => row.region).join() === 'ME,OR', JSON.stringify(pair))

  const directory = (p) => member(ADA, () => one('select public.admin_venue_directory($1::jsonb) r', [JSON.stringify(p)]))
  await db.query(`insert into public.venues (id, name, city, slug) values ($1, 'No Region Hall', 'Nowhere', 'no-region-hall-vr')`, [id(0x103)])
  const all = (await directory({})).r
  ok('venue regions: the venue directory returns the region and country', all.venues.find((v) => v.id === BOSTON)?.region === 'MA' && all.venues.find((v) => v.id === BOSTON)?.country === 'US', JSON.stringify(all.venues[0]))
  const missing = (await directory({ filter: 'no_region' })).r
  ok('venue regions: the "no_region" filter lists only venues missing a region or a country', missing.total === 1 && missing.venues[0].id === id(0x103), JSON.stringify(missing.venues.map((v) => v.name)))
  const refused = await failure(() => member(BEN, () => one('select public.admin_venue_directory($1::jsonb)', [JSON.stringify({ filter: 'no_region' })])))
  ok('venue regions: only an administrator reads the review', refused?.code === '42501', JSON.stringify(refused))

  await member(ADA, () => one('select public.set_venue_region($1, $2, $3)', [BOSTON, '', '']))
  ok('venue regions: clearing both returns the venue to "not set"', (await q('select region, country from public.venues where id = $1', [BOSTON]))[0].region === null)
  const audit = await q(`select count(*)::int c from private.audit_changes where entity_type = 'venue' and entity_id = $1 and (changes ? 'region' or changes ? 'country')`, [BOSTON])
  ok('venue regions: changes are written to the audit log', audit[0].c >= 1)

  // Merging venues (MIG-095): a region the destination lacks is carried over; two different regions are never overwritten.
  const mk = (n, name, city) => db.query(`insert into public.venues (id, name, city, slug) values ($1, $2, $3, $4)`, [id(n), name, city, `${name.toLowerCase().replace(/ /g, '-')}-vm`])
  await mk(0x300, 'Merge Source A', 'Salem'); await mk(0x301, 'Merge Target A', 'Salem')
  await mk(0x310, 'Merge Source B', 'Salem'); await mk(0x311, 'Merge Target B', 'Salem')
  await mk(0x320, 'Merge Source C', 'Salem'); await mk(0x321, 'Merge Target C', 'Salem')
  await mk(0x330, 'Merge Source D', 'Salem'); await mk(0x331, 'Merge Target D', 'Salem')
  const set2 = (venue, region, country) => member(ADA, () => one('select public.set_venue_region($1, $2, $3)', [venue, region, country]))
  const merge = (source, target) => member(ADA, () => one('select public.merge_venues($1, $2, 0) r', [source, target]))
  await set2(id(0x300), 'MA', 'US')
  const carried = await merge(id(0x300), id(0x301))
  const kept = (await q('select region, country from public.venues where id = $1', [id(0x301)]))[0]
  ok('venue merge: a region only the source has is carried to the destination', carried.r.status === 'merged' && kept.region === 'MA' && kept.country === 'US', JSON.stringify([carried, kept]))

  await set2(id(0x311), 'OR', 'US')
  const targetOnly = await merge(id(0x310), id(0x311))
  ok('venue merge: a region only the destination has is kept', targetOnly.r.status === 'merged' && (await q('select region from public.venues where id = $1', [id(0x311)]))[0].region === 'OR')

  await set2(id(0x320), 'MA', 'US'); await set2(id(0x321), 'OR', 'US')
  const conflict = await merge(id(0x320), id(0x321))
  ok('venue merge: two different regions are refused, nothing is overwritten or merged',
    conflict.r.status === 'region_conflict' && conflict.r.source.region === 'MA' && conflict.r.target.region === 'OR'
    && (await q('select count(*)::int c from public.venues where id in ($1, $2)', [id(0x320), id(0x321)]))[0].c === 2
    && (await q('select region from public.venues where id = $1', [id(0x321)]))[0].region === 'OR', JSON.stringify(conflict))
  await set2(id(0x321), 'MA', 'US')
  ok('venue merge: once the administrator makes the regions agree, the merge goes through', (await merge(id(0x320), id(0x321))).r.status === 'merged')

  await set2(id(0x330), '', 'GB'); await set2(id(0x331), '', 'US')
  ok('venue merge: different countries are a conflict too', (await merge(id(0x330), id(0x331))).r.status === 'region_conflict')
  ok('venue merge: a member still cannot merge', (await failure(() => member(BEN, () => one('select public.merge_venues($1, $2, 0)', [id(0x330), id(0x331)]))))?.code === '42501')
}
