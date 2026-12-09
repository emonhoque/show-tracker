// MAINT-17 database checks (MIG-045) inside the canonical database suite. All data is synthetic.
//
//   Bulk show import: administrator-only functions, operation ownership, poster ownership, one transaction (all or
//   nothing), duplicate revalidation at execution, idempotent replay, cleanup of unreferenced posters, the audit record,
//   and that imported shows are ordinary shows (lineup, slugs, venue and group) with no member records.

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
  const failure = async (fn) => { try { await fn(); return null } catch (e) { await db.exec('rollback').catch(() => {}); return e } }
  const count = async (table) => (await one(`select count(*)::int c from ${table}`)).c

  for (const [i, id] of [ADMIN, ADMIN2, MEMBER].entries()) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [`m17-${i}@example.test`, `m17-${i}`])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, `m17-${i}@example.test`, JSON.stringify({ invite_token: `m17-${i}`, display_name: ['Ada Admin', 'Abe Admin', 'Mo Member'][i] })])
  }
  await db.query('insert into app_admins(user_id) values ($1), ($2)', [ADMIN, ADMIN2])

  const begin = (sub, id, digest, shows = 1, posters = []) =>
    member(sub, async () => (await one('select public.begin_show_import($1, $2, $3, $4) r', [id, digest, shows, posters])).r)
  const record = (sub, id, hash, url) => member(sub, () => q('select public.record_show_import_poster($1, $2, $3)', [id, hash, url]))
  const run = (sub, id, digest, batch) => member(sub, async () => (await one('select public.run_show_import($1, $2, $3) r', [id, digest, JSON.stringify(batch)])).r)
  const status = (sub, id) => member(sub, async () => (await one('select public.show_import_status($1) r', [id])).r)
  const release = (sub, id) => member(sub, async () => (await one('select public.release_show_import_posters($1) r', [id])).r)
  const posterUrl = (op, hash, ext = 'jpg') => `${STORE}/posters/import-${op}-${hash.slice(0, 16)}.${ext}`

  // Existing data the batch reuses or collides with.
  const existingArtist = await one("insert into public.artists (artist_name, spotify_id, is_active) values ('Known Act', '1234567890abcdefghijAB', false) returning id")
  const existingVenue = await one("insert into public.venues (name, city) values ('Harbor Hall', 'Boston') returning id")
  const existingShow = await one(`insert into public.shows (title, date_time, venue, city, time_local, venue_id)
    values ('Existing Night', '2027-04-10T23:30:00Z', 'Harbor Hall', 'Boston', '19:30', $1) returning id`, [existingVenue.id])

  // -- Authorization ---------------------------------------------------------------------------------------------------
  for (const [label, sub] of [['an ordinary member', MEMBER], ['a signed-in account without a profile', OUTSIDER]]) {
    const refused = []
    for (const call of [() => begin(sub, OP1, DIGEST(1)), () => run(sub, OP1, DIGEST(1), { shows: [{}] }), () => status(sub, OP1),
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

  // -- A successful import --------------------------------------------------------------------------------------------------
  const show = (importId, title, date, time, extra = {}) => ({
    import_id: importId, date,
    show: { title, date_time: new Date(`${date}T${time}:00-04:00`).toISOString(), time_local: time, venue: 'Harbor Hall', city: 'Boston', ticket_url: null, ticket_provider: null, notes: null },
    venue: 'hall', group: null, poster: null, lineup: [], separate: [], ...extra,
  })
  const batch = {
    venues: [{ key: 'hall', id: existingVenue.id }, { key: 'park', create: { name: 'Riverside Park', city: 'Cambridge', address: null } }],
    artists: [{ key: 'known', id: existingArtist.id }, { key: 'newcomer', create: { name: 'Fresh Newcomer', disambiguation: null, spotify_id: null, spotify_url: null, image_url: null } }],
    groups: [{ key: 'fest', create: { name: 'Riverside Fest 2027', type: 'festival', description: null } }],
    shows: [
      show('fest-1', 'Riverside Fest: Day 1', '2027-06-12', '12:00', {
        venue: 'park', group: 'fest', poster: P1,
        show: { title: 'Riverside Fest: Day 1', date_time: '2027-06-12T16:00:00.000Z', time_local: '12:00', venue: 'Riverside Park', city: 'Cambridge', ticket_url: 'https://www.example.org/t', ticket_provider: null, notes: null },
        lineup: [{ artist: 'known', name: 'Known Act', position: 'Headliner' }, { artist: 'newcomer', name: 'Fresh Newcomer', position: 'Support' }, { artist: null, name: 'Unlinked Opener', position: 'Local' }],
      }),
      show('fest-2', 'Riverside Fest: Day 2', '2027-06-13', '12:00', {
        venue: 'park', group: 'fest', poster: P1,
        show: { title: 'Riverside Fest: Day 2', date_time: '2027-06-13T16:00:00.000Z', time_local: '12:00', venue: 'Riverside Park', city: 'Cambridge', ticket_url: null, ticket_provider: null, notes: null },
        lineup: [{ artist: 'newcomer', name: 'Fresh Newcomer', position: 'Headliner' }],
      }),
      // Same date and venue as an existing show, different title and time: a possible duplicate the administrator marked separate.
      show('late', 'Late Set', '2027-04-10', '22:30', { separate: [existingShow.id] }),
    ],
  }
  const before = { shows: await count('public.shows'), rsvps: await count('public.rsvps'), events: await count('private.audit_events') }
  const result = await run(ADMIN, OP1, DIGEST(1), batch)
  ok('the import creates every approved show and reports the counts',
    result.status === 'completed' && result.shows.length === 3
      && Object.entries({ shows: 3, venues: 1, artists: 1, groups: 1, posters: 1 }).every(([k, v]) => result.counts[k] === v), JSON.stringify(result.counts))
  const created = await q(`select s.id, s.title, s.slug, s.venue, s.city, s.venue_id, s.series_id, s.poster_url, s.show_artists, s.ticket_url
    from public.shows s where s.id = any($1) order by s.date_time`, [result.shows.map((s) => s.id)])
  const [late, day1, day2] = created
  ok('festival days are distinct shows in one new festival group, with the new venue',
    day1.series_id && day1.series_id === day2.series_id && day1.venue_id === day2.venue_id && day1.venue === 'Riverside Park'
      && (await one('select type, name from public.show_series where id = $1', [day1.series_id])).type === 'festival')
  ok('both days share the one stored poster; the show without one has none',
    day1.poster_url === posterUrl(OP1, P1) && day2.poster_url === day1.poster_url && late.poster_url === null)
  ok('an existing venue is linked, not copied', late.venue_id === existingVenue.id && (await count('public.venues')) === 2)
  const lineup = await q('select billed_name, billing, artist_id from public.show_lineup where show_id = $1 order by slot', [day1.id])
  const newcomer = await one("select id, is_active, spotify_id from public.artists where artist_name = 'Fresh Newcomer'")
  ok('the lineup links the existing artist and the new one, keeps an unlinked name unresolved, in billing order',
    lineup.map((l) => `${l.billed_name}/${l.billing}/${l.artist_id === existingArtist.id ? 'known' : l.artist_id === newcomer.id ? 'new' : l.artist_id}`).join()
      === 'Known Act/Headliner/known,Fresh Newcomer/Support/new,Unlinked Opener/Local/null', JSON.stringify(lineup))
  ok('a new artist is an untracked identity without a Spotify profile', newcomer.is_active === false && newcomer.spotify_id === null)
  ok('slugs are assigned by the database, never by the package', created.every((s) => /^[a-z0-9-]+$/.test(s.slug)) && day1.slug === 'riverside-fest-day-1-2027-06-12', day1.slug)
  ok('no RSVP, attendance or member record is created', (await count('public.rsvps')) === before.rsvps
    && (await count('public.show_attendance_selections')) === 0 && (await count('public.user_badges')) === 0)
  const events = await q('select e.id, e.actor_kind, e.actor_id from private.audit_events e order by e.id desc limit 1')
  const changes = await q('select entity_type, operation, changes from private.audit_changes where event_id = $1 order by id', [events[0].id])
  const summary = changes.find((c) => c.entity_type === 'show_import')
  ok('the import is ONE audit event, under the administrator, with every created record and a summary row',
    (await count('private.audit_events')) === before.events + 1 && events[0].actor_kind === 'member' && events[0].actor_id === ADMIN
      && changes.filter((c) => c.entity_type === 'show').length === 3 && changes.some((c) => c.entity_type === 'venue')
      && changes.some((c) => c.entity_type === 'artist') && changes.some((c) => c.entity_type === 'group')
      && summary?.changes.shows.to === 3 && summary?.changes.posters.to === 1, JSON.stringify(changes.map((c) => c.entity_type)))
  const done = await status(ADMIN, OP1)
  ok('the operation is completed with its result', done.status === 'completed' && done.result.shows.length === 3)

  // -- Retries and replays --------------------------------------------------------------------------------------------------
  const shows = await count('public.shows')
  const replay = await run(ADMIN, OP1, DIGEST(1), batch)
  ok('running the same operation again returns the stored result and creates nothing', replay.replayed === true && (await count('public.shows')) === shows)
  const again = await begin(ADMIN, OP2, DIGEST(1), 3, [P1])
  ok('beginning the same approved batch under a new operation returns the earlier result', again.status === 'completed' && again.id === OP1)
  ok('a completed operation accepts no more posters', (await failure(() => record(ADMIN, OP1, P1, posterUrl(OP1, P1))))?.code === 'PT409')
  ok('nothing to release on a completed operation', (await release(ADMIN, OP1)).length === 0)

  // -- All or nothing; revalidation at execution ------------------------------------------------------------------------------
  await begin(ADMIN, OP3, DIGEST(3), 2, [P2])
  await record(ADMIN, OP3, P2, posterUrl(OP3, P2, 'png'))
  const venuesBefore = await count('public.venues')
  const artistsBefore = await count('public.artists')
  const confirmedDup = { venues: [{ key: 'v', create: { name: 'Brand New Room', city: 'Boston', address: null } }, { key: 'hall', id: existingVenue.id }], artists: [], groups: [],
    shows: [show('ok', 'Another Night', '2027-08-01', '20:00', { venue: 'v', poster: P2, show: { ...show('x', 'Another Night', '2027-08-01', '20:00').show, venue: 'Brand New Room' } }),
      show('dup', 'Existing Night', '2027-04-10', '19:30')] }
  const blocked = await failure(() => run(ADMIN, OP3, DIGEST(3), confirmedDup))
  ok('a confirmed duplicate (same date, venue, title and time) stops the whole import', blocked?.code === 'PT409' && /already exists/.test(blocked.message), blocked?.message)
  ok('nothing from the refused batch remains: no show and no new venue', (await count('public.shows')) === shows && (await count('public.venues')) === venuesBefore)
  const possible = { ...confirmedDup, shows: [show('p', 'Different Title', '2027-04-10', '21:00')] }
  const unconfirmed = await failure(() => run(ADMIN, OP3, DIGEST(3), possible))
  ok('a possible duplicate the administrator did not mark separate is refused at execution', unconfirmed?.code === 'PT409' && /may duplicate/.test(unconfirmed.message), unconfirmed?.message)
  const inBatch = { ...confirmedDup, shows: [show('a', 'Early Show', '2027-09-01', '18:00', { venue: 'v' }), show('b', 'Late Show', '2027-09-01', '22:00', { venue: 'v' })] }
  const pkgDup = await failure(() => run(ADMIN, OP3, DIGEST(3), inBatch))
  ok('two shows of one batch at the same venue and date need the separate mark as well', pkgDup?.code === 'PT409', pkgDup?.message)
  const forged = await failure(() => run(ADMIN, OP3, DIGEST(3), { venues: [{ key: 'hall', id: 'c0000000-0000-4000-8000-000000000000' }], artists: [], groups: [], shows: [show('f', 'Forged', '2027-10-01', '20:00')] }))
  ok('a forged venue identifier is refused', forged?.code === '23503', forged?.message)
  const strayArtist = await failure(() => run(ADMIN, OP3, DIGEST(3), { ...possible, shows: [show('s', 'Stray', '2027-10-02', '20:00', { lineup: [{ artist: 'ghost', name: 'Ghost', position: 'Headliner' }] })] }))
  ok('a lineup reference outside the batch is refused', strayArtist?.code === '22023', strayArtist?.message)
  const noPoster = await failure(() => run(ADMIN, OP3, DIGEST(3), { ...possible, shows: [show('n', 'No Upload', '2027-10-03', '20:00', { poster: hex('c') })] }))
  ok('a poster that was not stored for this operation is refused', noPoster?.code === '22023', noPoster?.message)
  const wrongDigest = await failure(() => run(ADMIN, OP3, DIGEST(4), possible))
  ok('a batch that differs from the one begun is refused', wrongDigest?.code === 'PT409', wrongDigest?.message)
  ok('none of the refused runs changed anything', (await count('public.shows')) === shows && (await count('public.venues')) === venuesBefore && (await count('public.artists')) === artistsBefore)

  const released = await release(ADMIN, OP3)
  ok("after a failure the operation's unreferenced posters are released for deletion, once", released.length === 1 && released[0] === posterUrl(OP3, P2, 'png') && (await release(ADMIN, OP3)).length === 0)
  // A poster some show uses is never released, even if the operation failed.
  await begin(ADMIN, OP4, DIGEST(5), 1, [P2])
  await record(ADMIN, OP4, P2, posterUrl(OP4, P2))
  await q('update public.shows set poster_url = $1 where id = $2', [posterUrl(OP4, P2), late.id])
  ok('a poster referenced by any show is never released', (await release(ADMIN, OP4)).length === 0)

  const marked = await run(ADMIN, OP3, DIGEST(3), { ...possible, shows: [show('p', 'Different Title', '2027-04-10', '21:00', { separate: [existingShow.id, late.id] })] })
  ok('the same possible duplicate imports once it is marked separate from both shows that night (one of them imported above)', marked.status === 'completed' && marked.counts.shows === 1)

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
