// MAINT-17B database checks (MIG-046) inside the canonical database suite. All data is synthetic.
//
//   Mixed Bulk Import: administrator-only functions, one operation and one transaction for creates and updates, the
//   stored approved plan, append-only upcoming lineups enforced by the database, ticket/poster-only changes for past
//   shows, stale-target refusal, identity collisions, retries and lost responses, shared poster objects, one audit
//   event, and the checked Edit Show save in both orders.

const ADMIN = 'a1701000-0000-4000-8000-0000000000ad'
const MEMBER = 'a1701000-0000-4000-8000-000000000001'
const MEMBER2 = 'a1701000-0000-4000-8000-000000000002'
const OUTSIDER = 'a1701000-0000-4000-8000-0000000000ff'
const OP = (n) => `b1701000-0000-4000-8000-${String(n).padStart(12, '0')}`
const STORE = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com'
const hex = (c) => c.repeat(64)

export async function showImportEnrichmentChecks(db, ok) {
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

  for (const [i, id] of [ADMIN, MEMBER, MEMBER2].entries()) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [`m17b-${i}@example.test`, `m17b-${i}`])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, `m17b-${i}@example.test`, JSON.stringify({ invite_token: `m17b-${i}`, display_name: ['Ada Admin', 'Mo Member', 'Mia Member'][i] })])
  }
  await db.query('insert into app_admins(user_id) values ($1)', [ADMIN])

  const beginMixed = (sub, id, batch, posters = []) =>
    member(sub, async () => (await one('select public.begin_mixed_show_import($1, $2, $3) r', [id, JSON.stringify(batch), posters])).r)
  const runMixed = (sub, id) => member(sub, async () => (await one('select public.run_show_import($1, null, null) r', [id])).r)
  const status = (sub, id) => member(sub, async () => (await one('select public.show_import_status($1) r', [id])).r)
  const record = (sub, id, hash, url) => member(sub, () => q('select public.record_show_import_poster($1, $2, $3)', [id, hash, url]))
  const release = (sub, id) => member(sub, async () => (await one('select public.release_show_import_posters($1) r', [id])).r)
  const posterUrl = (op, hash, ext = 'jpg') => `${STORE}/posters/import-${op}-${hash}.${ext}`
  const save = (sub, id, show, lineup, revision) => member(sub, async () =>
    (await one('select * from public.save_show($1, $2, $3, $4)', [id, JSON.stringify(show), lineup ? JSON.stringify(lineup) : null, revision ?? null])))
  const saveChecked = (sub, id, show, expected, lineup = null, revision = null) => member(sub, async () =>
    (await one('select * from public.save_show_checked($1, $2, $3, $4, $5)', [id, JSON.stringify(show), lineup ? JSON.stringify(lineup) : null, revision, JSON.stringify(expected)])))

  // -- Synthetic data -------------------------------------------------------------------------------------------------------
  const venue = await one("insert into public.venues (name, city) values ('Pier Hall', 'Boston') returning id")
  const known = await one("insert into public.artists (artist_name, spotify_id, is_active) values ('Known Headliner', '1234567890abcdefghijAB', false) returning id")
  const second = await one("insert into public.artists (artist_name, is_active) values ('Second Act', false) returning id")
  const sameName = await one("insert into public.artists (artist_name, disambiguation, is_active) values ('Opener Two', 'Another city', false) returning id")
  const upcoming = await save(ADMIN, null, { title: 'Upcoming Bill', date_time: '2027-05-20T23:00:00Z', time_local: '19:00', venue: 'Pier Hall', city: 'Boston', venue_id: venue.id,
    ticket_url: 'https://www.example.org/old', ticket_provider: null, poster_url: `${STORE}/posters/1700000000-owner.jpg` },
  [{ name: 'Known Headliner', position: 'Headliner', artist_id: known.id }, { name: 'Opener Two', position: 'Support' }])
  const past = await save(ADMIN, null, { title: 'Past Night', date_time: '2025-03-01T23:00:00Z', time_local: '19:00', venue: 'Pier Hall', city: 'Boston', venue_id: venue.id },
    [{ name: 'Known Headliner', position: 'Headliner', artist_id: known.id }])
  const spare = await save(ADMIN, null, { title: 'Spare Night', date_time: '2027-07-01T23:00:00Z', time_local: '19:00', venue: 'Pier Hall', city: 'Boston', venue_id: venue.id }, [])
  // Records of members that an import must never touch.
  await q("insert into public.rsvps (show_id, user_id, name, status) values ($1, $2, 'Mo', 'going'), ($3, $2, 'Mo', 'going')", [upcoming.id, MEMBER, past.id])
  await q("insert into public.show_costs (show_id, user_id, category, amount_minor, note) select $1, $2, c, 4200, 'ticket' from unnest(enum_range(null::public.cost_category)) c limit 1", [past.id, MEMBER])
  await q('insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, 0)', [MEMBER, past.id])
  const memberData = async () => JSON.stringify(await Promise.all(['rsvps', 'show_costs', 'show_attendance_selections', 'show_attendance_entries', 'user_badges']
    .map(async (t) => (await q(`select to_jsonb(t)::text j from public.${t} t order by 1`)).map((r) => r.j))))
  const memberBefore = await memberData()
  const current = (id) => one('select * from public.shows where id = $1', [id])
  const lineupOf = (id) => q('select id, slot, billed_name, billing, artist_id, added_revision from public.show_lineup where show_id = $1 order by slot', [id])
  const matchOf = (s) => ({ title: s.title, time_local: s.time_local, venue: s.venue, city: s.city, venue_id: s.venue_id, date_time: new Date(s.date_time).toISOString(), series_id: s.series_id })
  const emptyBatch = { venues: [], artists: [], groups: [], shows: [] }
  const update = (s, extra = {}) => ({ import_id: `u-${s.id.slice(0, 6)}`, id: s.id, date: new Date(s.date_time).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), match: matchOf(s), revision: s.lineup_revision,
    expected: {}, patch: {}, poster: null, lineup: [], ...extra })
  const audit = async () => ({ events: await count('private.audit_events'), changes: await count('private.audit_changes') })

  // -- Authorization --------------------------------------------------------------------------------------------------------
  const planOf = (s, extra) => ({ ...emptyBatch, updates: [update(s, extra)] })
  for (const [label, sub] of [['an ordinary member', MEMBER], ['a signed-in account without a profile', OUTSIDER]]) {
    const direct = [await failure(() => beginMixed(sub, OP(1), planOf(upcoming, { patch: { ticket_url: 'https://www.example.org/x' }, expected: { ticket_url: null, ticket_provider: null } }))),
      await failure(() => runMixed(sub, OP(1))),
      await failure(() => member(sub, () => q("select private.append_show_import_lineup($1, '[]', 0)", [upcoming.id])))]
    ok(`${label} is refused by every mixed import function (42501)`, direct.every((e) => e?.code === '42501'), direct.map((e) => e?.code).join())
  }
  ok('anonymous callers cannot call any MIG-046 function',
    (await Promise.all([
      failure(() => as('anon', null, () => q('select public.begin_mixed_show_import($1, $2, $3)', [OP(1), '{}', []]))),
      failure(() => as('anon', null, () => q('select public.save_show_checked($1, $2, null, null, $3)', [upcoming.id, '{}', '{}']))),
      failure(() => as('anon', null, () => q('select private.lock_checked_show_write()'))),
    ])).every((e) => /permission denied/.test(e?.message ?? '')))
  const strangerAppend = await failure(() => member(MEMBER, () => q('select private.append_show_import_lineup($1, $2, 0)', [upcoming.id, '[]'])))
  ok('a member cannot append lineup entries through the private writer directly', strangerAppend?.code === '42501', strangerAppend?.message)

  // -- Plan validation -------------------------------------------------------------------------------------------------------
  const invalid = []
  for (const batch of [
    { ...emptyBatch, updates: [] },
    { ...planOf(upcoming), updates: [update(upcoming), update(upcoming)] },
    planOf(upcoming, { patch: { title: 'Renamed' } }),
    planOf(upcoming, { patch: { ticket_url: 'https://www.example.org/x' } }),
    planOf(upcoming, { poster: hex('a') }),
    planOf(upcoming, { lineup: Array.from({ length: 51 }, (_, i) => ({ artist: null, name: `A${i}`, position: 'Support' })) }),
    { ...planOf(upcoming), shows: 'nope' },
  ]) invalid.push(await failure(() => beginMixed(ADMIN, OP(2), batch)))
  ok('a malformed plan is refused before anything is stored (22023)', invalid.every((e) => e?.code === '22023'), invalid.map((e) => e?.code).join())
  ok('no operation was stored for the refused plans', (await one('select count(*)::int c from private.show_imports where id = $1', [OP(2)])).c === 0)

  // -- A successful mixed run -------------------------------------------------------------------------------------------------
  const P1 = hex('a')
  const lineupBefore = await lineupOf(upcoming.id)
  const pastLineupBefore = JSON.stringify(await lineupOf(past.id))
  const billingBefore = (await current(upcoming.id)).show_artists
  const batch = {
    venues: [{ key: 'room', create: { name: 'New Room', city: 'Cambridge', address: null } }],
    artists: [{ key: 'second', id: second.id }, { key: 'fresh', create: { name: 'Fresh Face', disambiguation: null, spotify_id: null, spotify_url: null, image_url: null } }],
    groups: [],
    shows: [{ import_id: 'new-1', date: '2027-09-09', show: { title: 'Created Alongside', date_time: '2027-09-10T00:00:00.000Z', time_local: '20:00', venue: 'New Room', city: 'Cambridge', ticket_url: null, ticket_provider: null, notes: null },
      venue: 'room', group: null, poster: null, lineup: [{ artist: 'fresh', name: 'Fresh Face', position: 'Headliner' }], separate: [] }],
    updates: [update(upcoming, {
      expected: { ticket_url: upcoming.ticket_url, ticket_provider: null, poster_url: upcoming.poster_url },
      patch: { ticket_url: 'https://www.ticketmaster.com/event/1', ticket_provider: 'ticketmaster' }, poster: P1,
      lineup: [{ artist: 'second', name: 'Second Act', position: 'Support' }, { artist: 'fresh', name: 'Fresh Face', position: 'Local' }],
    }), update(past, { expected: { ticket_url: null, ticket_provider: null, poster_url: null }, patch: { ticket_url: 'https://www.dice.fm/event/p', ticket_provider: 'dice' } })],
  }
  const begun = await beginMixed(ADMIN, OP(3), batch, [P1])
  ok('an administrator begins a mixed operation, pending, with its approved plan stored privately', begun.status === 'pending' && begun.id === OP(3), JSON.stringify(begun))
  ok('another administrator-less caller cannot read or run the operation', (await failure(() => runMixed(MEMBER, OP(3))))?.code === '42501' && (await failure(() => status(MEMBER, OP(3))))?.code === '42501')
  ok('the plan is not readable through any API role', /permission denied/.test((await failure(() => member(ADMIN, () => q('select approved_plan from private.show_imports'))))?.message ?? ''))
  const notUploaded = await failure(() => runMixed(ADMIN, OP(3)))
  ok('running before the poster is stored is refused and changes nothing', notUploaded?.code === '22023' && (await lineupOf(upcoming.id)).length === 2 && await count('public.shows') === 3)
  const wrongName = await failure(() => record(ADMIN, OP(3), P1, `${STORE}/posters/import-${OP(3)}-${P1.slice(0, 16)}.jpg`))
  ok('a mixed operation accepts only the full-hash poster path', wrongName?.code === '22022' || wrongName?.code === '22023', wrongName?.message)
  await record(ADMIN, OP(3), P1, posterUrl(OP(3), P1))
  ok('a mixed operation never releases poster objects, even after a refusal', (await release(ADMIN, OP(3))).length === 0)

  // Failure of the LAST action rolls back the creates and the earlier updates.
  const staleLineup = { ...batch, updates: [batch.updates[0], { ...batch.updates[1], revision: 99 }] }
  await db.exec('rollback').catch(() => {})
  const refusedOp = OP(4)
  await beginMixed(ADMIN, refusedOp, { ...staleLineup, updates: [batch.updates[0], { ...batch.updates[1], match: { ...batch.updates[1].match, title: 'Changed Elsewhere' } }] }, [P1])
  await record(ADMIN, refusedOp, P1, posterUrl(refusedOp, P1))
  const tallies = async () => JSON.stringify({ shows: await count('public.shows'), venues: await count('public.venues'), artists: await count('public.artists'),
    lineup: await count('public.show_lineup'), audit: await audit(), upcoming: await current(upcoming.id), past: await current(past.id) })
  const beforeRefusal = await tallies()
  const lateFailure = await failure(() => runMixed(ADMIN, refusedOp))
  ok('a stale second update aborts the whole batch: no create, venue, artist, lineup, poster, ticket or audit row is left',
    lateFailure?.code === 'PT409' && /changed/.test(lateFailure.message) && await tallies() === beforeRefusal, lateFailure?.message)
  ok('the aborted operation stays pending and releases nothing', (await status(ADMIN, refusedOp)).status === 'pending' && (await release(ADMIN, refusedOp)).length === 0)

  const beforeAudit = await audit()
  const result = await runMixed(ADMIN, OP(3))
  const afterRow = await current(upcoming.id)
  ok('the mixed import completes with created and updated counts', result.status === 'completed' && result.counts.shows === 1 && result.counts.updated === 2
    && result.counts.venues === 1 && result.counts.artists === 1 && result.counts.posters === 1, JSON.stringify(result.counts))
  ok('every touched row is reported, creates as new and updates as updated', result.shows.length === 3 && result.shows.filter((s) => s.updated).length === 2)
  const lineupAfter = await lineupOf(upcoming.id)
  ok('existing lineup rows keep their id, slot, billed name, billing and link; additions append after them',
    JSON.stringify(lineupAfter.slice(0, 2)) === JSON.stringify(lineupBefore) && lineupAfter.map((l) => l.billed_name).join() === 'Known Headliner,Opener Two,Second Act,Fresh Face'
      && lineupAfter[2].artist_id === second.id && lineupAfter[3].billing === 'Local', JSON.stringify(lineupAfter))
  ok('the legacy billing JSON keeps the original elements byte for byte and appends matching ones with their entry ids',
    JSON.stringify(afterRow.show_artists.slice(0, 2)) === JSON.stringify(billingBefore) && afterRow.show_artists.length === 4
      && afterRow.show_artists[2].entry_id === lineupAfter[2].id && afterRow.show_artists[3].artist === 'Fresh Face')
  ok('one lineup revision step covers every addition', afterRow.lineup_revision === upcoming.lineup_revision + 1 && lineupAfter.slice(2).every((l) => l.added_revision === afterRow.lineup_revision))
  ok('the show keeps its identity and unrelated fields', afterRow.id === upcoming.id && afterRow.slug === upcoming.slug && afterRow.title === upcoming.title
    && new Date(afterRow.date_time).getTime() === new Date(upcoming.date_time).getTime() && afterRow.venue_id === venue.id)
  ok('ticket link, provider and the poster were replaced on the approved fields only',
    afterRow.ticket_url === 'https://www.ticketmaster.com/event/1' && afterRow.ticket_provider === 'ticketmaster' && afterRow.poster_url === posterUrl(OP(3), P1))
  const fresh = await one("select id, is_active, spotify_id from public.artists where artist_name = 'Fresh Face'")
  ok('an explicitly approved new artist is an untracked identity, shared by the created show and the addition',
    fresh.is_active === false && fresh.spotify_id === null && lineupAfter[3].artist_id === fresh.id
    && (await one("select artist_id from public.show_lineup where billed_name = 'Fresh Face' and show_id <> $1", [upcoming.id])).artist_id === fresh.id)
  const pastAfter = await current(past.id)
  ok('a past show receives ticket information and nothing else', pastAfter.ticket_url === 'https://www.dice.fm/event/p' && pastAfter.ticket_provider === 'dice'
    && pastAfter.lineup_revision === past.lineup_revision && JSON.stringify(await lineupOf(past.id)) === pastLineupBefore)
  ok('RSVPs, expenses, attendance selections and awards are untouched', await memberData() === memberBefore)
  const events = await q('select e.id, e.actor_kind, e.actor_id from private.audit_events e order by e.id desc limit 1')
  const changes = await q('select entity_type, operation, entity_id, changes from private.audit_changes where event_id = $1 order by id', [events[0].id])
  const summary = changes.find((c) => c.entity_type === 'show_import')
  ok('the whole run is ONE audit event under the administrator, with a summary row carrying the updated count',
    (await count('private.audit_events')) === beforeAudit.events + 1 && events[0].actor_kind === 'member' && events[0].actor_id === ADMIN
      && summary?.changes.shows.to === 1 && summary?.changes.updated.to === 2, JSON.stringify(changes.map((c) => `${c.entity_type}:${c.operation}`)))
  ok('the audit records the real changes: two updated shows, one lineup extended from two entries to four, a created show with its lineup',
    changes.filter((c) => c.entity_type === 'show' && c.operation === 'updated').length === 2 && changes.filter((c) => c.entity_type === 'show' && c.operation === 'created').length === 1
      && changes.filter((c) => c.entity_type === 'lineup' && c.operation === 'updated').length === 1 && changes.filter((c) => c.entity_type === 'lineup' && c.operation === 'created').length === 1, JSON.stringify(changes.map((c) => `${c.entity_type}:${c.operation}`)))
  ok('the completed operation no longer holds its plan', (await one('select approved_plan from private.show_imports where id = $1', [OP(3)])).approved_plan === null)

  // -- Retries and lost responses -----------------------------------------------------------------------------------------------
  const settled = await audit()
  const replay = await runMixed(ADMIN, OP(3))
  ok('running the same operation again returns the stored result and writes nothing', replay.replayed === true && JSON.stringify(await audit()) === JSON.stringify(settled) && (await lineupOf(upcoming.id)).length === 4)
  const again = await beginMixed(ADMIN, OP(5), batch, [P1])
  ok('approving the identical plan under a new operation (lost response) returns the earlier result', again.status === 'completed' && again.id === OP(3))
  ok('status of the new operation reports the earlier completion', (await status(ADMIN, OP(5))).status === 'completed' && (await runMixed(ADMIN, OP(5))).replayed === true)

  // -- A fresh re-import of the same facts changes nothing ----------------------------------------------------------------------------
  const reUpcoming = await current(upcoming.id)
  const reimport = {
    ...emptyBatch,
    artists: [{ key: 'second', id: second.id }],
    updates: [update(reUpcoming, {
      expected: { ticket_url: reUpcoming.ticket_url, ticket_provider: reUpcoming.ticket_provider, poster_url: reUpcoming.poster_url },
      patch: { ticket_url: reUpcoming.ticket_url, ticket_provider: reUpcoming.ticket_provider }, poster: P1,
    })],
  }
  await beginMixed(ADMIN, OP(6), reimport, [P1])
  await record(ADMIN, OP(6), P1, posterUrl(OP(6), P1))
  const noop = await runMixed(ADMIN, OP(6))
  ok('unchanged ticket values and the already-imported poster are a no-op: nothing updated, no audit change, no poster counted',
    noop.status === 'completed' && noop.counts.updated === 0 && noop.counts.posters === 0 && JSON.stringify(await audit()) === JSON.stringify(settled)
      && (await current(upcoming.id)).poster_url === posterUrl(OP(3), P1))
  ok('the unused uploaded object is not released by a mixed operation (it is deleted only by an administrator cleanup)', (await release(ADMIN, OP(6))).length === 0)

  // -- Historical and upcoming lineup rules enforced by the database ------------------------------------------------------------------
  const historical = { ...emptyBatch, artists: [{ key: 'second', id: second.id }],
    updates: [update(past, { revision: pastAfter.lineup_revision, lineup: [{ artist: 'second', name: 'Second Act', position: 'Support' }] })] }
  await beginMixed(ADMIN, OP(7), historical)
  const historicalRefused = await failure(() => runMixed(ADMIN, OP(7)))
  ok('adding artists to a show that has started is refused by the database', historicalRefused?.code === 'PT409' && /has started/.test(historicalRefused.message)
    && (await lineupOf(past.id)).length === 1, historicalRefused?.message)
  const direct = await failure(() => member(ADMIN, () => q('select private.append_show_import_lineup($1, $2, $3)', [past.id, JSON.stringify([{ name: 'Sneaky', position: 'Support', artist_id: null }]), pastAfter.lineup_revision])))
  ok('and so is calling the writer directly, administrators included', direct?.code === 'PT409' && /has started/.test(direct.message))
  // A show that starts between review and apply.
  const edging = await save(ADMIN, null, { title: 'Starting Soon', date_time: new Date(Date.now() + 3000).toISOString(), time_local: '19:00', venue: 'Pier Hall', city: 'Boston', venue_id: venue.id }, [])
  await beginMixed(ADMIN, OP(8), { ...emptyBatch, updates: [update(edging, { lineup: [{ artist: null, name: 'Latecomer', position: 'Support' }] })] })
  await new Promise((resolve) => setTimeout(resolve, 3200))
  const crossed = await failure(() => runMixed(ADMIN, OP(8)))
  ok('a show that crosses its start time during review is refused at apply', crossed?.code === 'PT409' && /has started/.test(crossed.message), crossed?.message)

  // -- Staleness and identity ------------------------------------------------------------------------------------------------------
  const spareNow = await current(spare.id)
  const appendFor = (s, lineup, artists = []) => ({ ...emptyBatch, artists, updates: [update(s, { revision: s.lineup_revision, lineup })] })
  const attempt = async (n, plan, posters = []) => { await beginMixed(ADMIN, OP(n), plan, posters); return failure(() => runMixed(ADMIN, OP(n))) }
  await save(ADMIN, spare.id, {}, [{ name: 'Local Opener', position: 'Local' }], 0)
  const spareLineup = await current(spare.id)
  const staleRevision = await attempt(9, appendFor(spareNow, [{ artist: null, name: 'Latecomer', position: 'Support' }]))
  ok('a lineup edited after review (revision moved on) refuses the append', staleRevision?.code === 'PT409' && /lineup/.test(staleRevision.message), staleRevision?.message)
  const duplicateLink = await attempt(10, appendFor(upcoming && reUpcoming, [{ artist: 'known', name: 'Known Headliner', position: 'Support' }], [{ key: 'known', id: known.id }]))
  ok('an artist already on the lineup by identity is refused, never duplicated', duplicateLink?.code === 'PT409', duplicateLink?.message)
  const nameCollision = await attempt(11, appendFor(reUpcoming, [{ artist: null, name: 'opener  TWO', position: 'Support' }]))
  ok('a billed name that collides with an unlinked entry is refused (B-91), spacing and case ignored', nameCollision?.code === 'PT409' && /conflicting billed name|already bills/.test(nameCollision.message), nameCollision?.message)
  const nameCollisionLinked = await attempt(12, appendFor(reUpcoming, [{ artist: 'twin', name: 'Opener Two', position: 'Support', distinct: true }], [{ key: 'twin', id: sameName.id }]))
  ok('even an explicitly distinct identity cannot share a name with an unlinked entry', nameCollisionLinked?.code === 'PT409', nameCollisionLinked?.message)
  const linkedA = await save(ADMIN, spare.id, {}, [{ name: 'Local Opener', position: 'Local' }, { name: 'Opener Two', position: 'Support', artist_id: second.id }], spareLineup.lineup_revision)
  const distinctOk = await attempt(13, appendFor(linkedA, [{ artist: 'twin', name: 'Opener Two', position: 'Support', distinct: true }], [{ key: 'twin', id: sameName.id }]))
  ok('a different linked identity with the same billed name is allowed only when the package marks it distinct', distinctOk === null && (await lineupOf(spare.id)).length === 3)
  const undistinct = await attempt(14, appendFor(await current(spare.id), [{ artist: 'second2', name: 'Opener Two', position: 'Local' }], [{ key: 'second2', id: known.id }]))
  ok('without the distinct mark the same billed name is refused again', undistinct?.code === 'PT409', undistinct?.message)
  const forgedArtist = await attempt(15, appendFor(await current(spare.id), [{ artist: 'ghost', name: 'Ghost', position: 'Support' }], [{ key: 'ghost', id: 'c0000000-0000-4000-8000-000000000000' }]))
  ok('a forged artist identifier is refused', forgedArtist?.code === '23503', forgedArtist?.message)
  const outsideRef = await attempt(16, appendFor(await current(spare.id), [{ artist: 'unlisted', name: 'Unlisted', position: 'Support' }]))
  ok('a lineup reference outside the plan is refused', outsideRef?.code === '22023', outsideRef?.message)
  const badBilling = await attempt(17, appendFor(await current(spare.id), [{ artist: null, name: 'Odd', position: 'Opener' }]))
  ok('only Headliner, Support and Local billing is accepted', badBilling?.code === '22023', badBilling?.message)
  // A saved lineup the append cannot keep intact.
  await q("update public.shows set show_artists = '[{\"artist\":\"Stray\",\"position\":\"Support\"}]'::jsonb where id = $1", [spare.id])
  const inconsistent = await attempt(18, appendFor(await current(spare.id), [{ artist: null, name: 'New One', position: 'Support' }]))
  ok('an inconsistent saved lineup is sent to Edit Show instead of being rewritten', inconsistent?.code === 'PT409' && /checked in Edit Show/.test(inconsistent.message), inconsistent?.message)
  const target = await current(spare.id)
  const mismatch = await attempt(19, { ...emptyBatch, updates: [update(target, { match: { ...matchOf(target), venue: 'Elsewhere Hall' }, patch: { ticket_url: 'https://www.example.org/z' }, expected: { ticket_url: null, ticket_provider: null } })] })
  ok('a show whose title, time or venue moved since review is refused', mismatch?.code === 'PT409', mismatch?.message)
  const ticketMoved = await attempt(20, { ...emptyBatch, updates: [update(target, { patch: { ticket_url: 'https://www.example.org/z' }, expected: { ticket_url: 'https://www.example.org/was', ticket_provider: null } })] })
  ok('a ticket pair that no longer equals the reviewed values is refused', ticketMoved?.code === 'PT409', ticketMoved?.message)
  const posterMoved = await attempt(21, { ...emptyBatch, updates: [update(target, { poster: P1, expected: { poster_url: `${STORE}/posters/1700000000-other.jpg` } })] }, [P1])
  ok('a poster that no longer equals the reviewed value is refused (or not yet uploaded)', posterMoved?.code === 'PT409' || posterMoved?.code === '22023', posterMoved?.message)
  const badLink = await attempt(22, { ...emptyBatch, updates: [update(target, { patch: { ticket_url: 'javascript:alert(1)' }, expected: { ticket_url: null, ticket_provider: null } })] })
  ok('a ticket link that is not http(s) is refused in the database', badLink?.code === '22023', badLink?.message)
  const badProvider = await attempt(23, { ...emptyBatch, updates: [update(target, { patch: { ticket_provider: 'unknown' }, expected: { ticket_url: null, ticket_provider: null } })] })
  ok('an unknown ticket provider is refused', badProvider?.code === '22023', badProvider?.message)

  // -- Shared poster objects ------------------------------------------------------------------------------------------------------------
  const shared = `${STORE}/posters/1700000000-shared.jpg`
  const sharedA = await save(ADMIN, null, { title: 'Shared A', date_time: '2027-11-01T23:00:00Z', time_local: '19:00', venue: 'Pier Hall', city: 'Boston', venue_id: venue.id, poster_url: shared }, [])
  const sharedB = await save(ADMIN, null, { title: 'Shared B', date_time: '2027-11-02T23:00:00Z', time_local: '19:00', venue: 'Pier Hall', city: 'Boston', venue_id: venue.id, poster_url: shared }, [])
  const P2 = hex('b')
  await beginMixed(ADMIN, OP(24), { ...emptyBatch, updates: [update(sharedA, { poster: P2, expected: { poster_url: shared } })] }, [P2])
  await record(ADMIN, OP(24), P2, posterUrl(OP(24), P2))
  const swapped = await runMixed(ADMIN, OP(24))
  ok('replacing one show of a shared poster leaves the other show pointing at the original object',
    swapped.counts.posters === 1 && (await current(sharedA.id)).poster_url === posterUrl(OP(24), P2) && (await current(sharedB.id)).poster_url === shared)
  ok('the replaced shared object is never offered for deletion', (await release(ADMIN, OP(24))).length === 0)

  // -- Edit Show: the checked save, in both orders --------------------------------------------------------------------------------------------
  const tab = await current(spare.id) // what an Edit Show tab loaded
  await save(ADMIN, spare.id, { ticket_url: 'https://www.example.org/imported' })
  const staleEdit = await failure(() => saveChecked(MEMBER, spare.id, { ticket_url: 'https://www.example.org/typed', title: 'Edited' }, { ticket_url: tab.ticket_url, ticket_provider: tab.ticket_provider }))
  ok('a stale Edit Show that replaces a ticket link changed by an import gets a reload conflict (PT409, show_details_changed), saving nothing',
    staleEdit?.code === 'PT409' && staleEdit.detail === 'show_details_changed' && (await current(spare.id)).title === tab.title && (await current(spare.id)).ticket_url === 'https://www.example.org/imported', JSON.stringify([staleEdit?.code, staleEdit?.detail]))
  const preUpgrade = await failure(() => saveChecked(MEMBER, spare.id, { ticket_url: 'https://www.example.org/typed' }, {}))
  ok('a pre-upgrade tab (no expected values) cannot replace a protected value either', preUpgrade?.code === 'PT409')
  const harmless = await saveChecked(MEMBER, spare.id, { title: 'Spare Night (edited)', notes: 'Doors 7 PM' }, {})
  ok('an Edit Show that does not touch ticket or poster fields still saves', harmless.title === 'Spare Night (edited)' && harmless.ticket_url === 'https://www.example.org/imported')
  const unchangedKeys = await saveChecked(MEMBER, spare.id, { ticket_url: 'https://www.example.org/imported', title: 'Spare Night' }, {})
  ok('sending a protected field with its current value is not a conflict', unchangedKeys.title === 'Spare Night')
  const intended = await saveChecked(MEMBER, spare.id, { ticket_url: 'https://www.example.org/final' }, { ticket_url: 'https://www.example.org/imported', ticket_provider: null })
  ok('an intentional change made from the current values saves', intended.ticket_url === 'https://www.example.org/final')
  // The other order: the edit first, then an import built from the earlier review.
  const reviewed = await current(spare.id)
  await saveChecked(MEMBER, spare.id, { ticket_url: 'https://www.example.org/edited-after-review' }, { ticket_url: reviewed.ticket_url, ticket_provider: null })
  const afterEdit = await attempt(25, { ...emptyBatch, updates: [update(reviewed, { patch: { ticket_url: 'https://www.example.org/from-package' }, expected: { ticket_url: reviewed.ticket_url, ticket_provider: null } })] })
  ok('an import reviewed before an Edit Show save is refused after it, and the edit survives', afterEdit?.code === 'PT409' && (await current(spare.id)).ticket_url === 'https://www.example.org/edited-after-review', afterEdit?.message)
  const lineupEdit = await failure(() => saveChecked(MEMBER, spare.id, {}, {}, [{ name: 'Whatever', position: 'Support' }], 0))
  ok('the existing lineup revision guard still applies through the checked save', lineupEdit?.code === 'PT409')
  const missing = await failure(() => saveChecked(MEMBER, 'c0000000-0000-4000-8000-000000000000', {}, {}))
  ok('a checked save of a missing show is not found', missing?.code === 'P0002')

  // -- The create-only path is unchanged ------------------------------------------------------------------------------------------------------
  const createOnly = await member(ADMIN, async () => (await one('select public.begin_show_import($1, $2, 1, $3) r', [OP(30), '7'.repeat(64), []])).r)
  ok('begin_show_import still opens a create-only operation', createOnly.status === 'pending')
  const wrongKind = await failure(() => runMixed(ADMIN, OP(30)))
  ok('a create-only operation cannot be run as a mixed one', wrongKind?.code === 'PT409', wrongKind?.message)
  const reverse = await failure(() => member(ADMIN, () => q('select public.run_show_import($1, $2, $3)', [refusedOp, '1'.repeat(64), JSON.stringify({ ...emptyBatch, shows: [{}] })])))
  ok('a pending mixed operation cannot be run as a create-only one', reverse?.code === 'PT409', reverse?.message)
  const adopt = await failure(() => member(ADMIN, () => q('select public.begin_show_import($1, $2, 1, $3)', [refusedOp, '8'.repeat(64), []])))
  ok('a create-only begin cannot adopt a pending mixed operation', adopt?.code === 'PT409', adopt?.message)
}
