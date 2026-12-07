// MAINT-11 administrative audit log (MIG-039) on PostgreSQL, inside the canonical database suite. All data is
// synthetic. The secret-key actor header and the real request roles are also exercised by the local real-Auth suite.

const ALEX = 'a1000000-0000-4000-8000-000000000001'
const BEA = 'a1000000-0000-4000-8000-000000000002'
const ADMIN = 'a1000000-0000-4000-8000-000000000003'
const OUTSIDER = 'a1000000-0000-4000-8000-0000000000ff' // signed in, no profile
const BLOB = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com'

export async function auditLogChecks(db, ok) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  const one = async (sql, params) => (await q(sql, params))[0]
  const as = async (role, sub, fn, headers) => {
    await db.exec(`set role ${role}`)
    await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false), set_config('request.headers', $3, false)",
      [sub ?? '', sub ? JSON.stringify({ sub, role }) : '{}', headers ? JSON.stringify(headers) : ''])
    try { return await fn() } finally {
      await db.exec('reset role')
      await db.query("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false), set_config('request.headers', '', false)")
    }
  }
  const member = (sub, fn, headers) => as('authenticated', sub, fn, headers)
  const server = (fn, headers) => as('service_role', null, fn, headers)
  const failure = async (fn) => { try { await fn(); return null } catch (e) { await db.exec('rollback').catch(() => {}); return e } }

  for (const [i, id] of [ALEX, BEA, ADMIN].entries()) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [`audit${i}@example.test`, `audit${i}`])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, `audit${i}@example.test`, JSON.stringify({ invite_token: `audit${i}`, display_name: ['Alex Audit', 'Bea Audit', 'Admin Audit'][i] })])
  }
  await db.query('insert into app_admins(user_id) values ($1)', [ADMIN])
  await member(ALEX, () => db.query("select public.set_my_username('alex_audit')"))

  const mark = async () => (await one('select coalesce(max(id), 0)::int m from private.audit_events')).m
  /** The events written after a mark, each with its changes. */
  const since = async (m) => {
    const events = await q('select * from private.audit_events where id > $1 order by id', [m])
    for (const event of events) event.changes = await q('select * from private.audit_changes where event_id = $1 order by id', [event.id])
    return events
  }
  /** Run something and return the events it wrote. */
  const recorded = async (fn) => { const m = await mark(); await fn(); return since(m) }
  const only = (events, type) => events[0]?.changes.filter((c) => c.entity_type === type) ?? []
  const stored = async () => JSON.stringify([await q('select * from private.audit_events'), await q('select * from private.audit_changes')])
  const fields = (change) => Object.keys(change.changes).sort().join()

  // -- Coverage and privileges -----------------------------------------------------------------------------------
  const columns = await q(`select table_name || '.' || column_name c from information_schema.columns
    where table_schema = 'public' and table_name in ('shows', 'show_lineup', 'show_series', 'artists', 'venues', 'secret_badge_definitions') order by 1`)
  const rules = await q("select table_name || '.' || column_name c from private.audit_rules() order by 1")
  ok('every column of the six audited tables (secret achievements since MIG-040) has exactly one field rule, so a new column cannot be skipped silently',
    columns.map((r) => r.c).sort().join() === rules.map((r) => r.c).sort().join(),
    JSON.stringify({ unruled: columns.filter((c) => !rules.some((r) => r.c === c.c)), stale: rules.filter((r) => !columns.some((c) => c.c === r.c)) }))
  ok('no API role holds any privilege on the audit tables or their sequences', (await one(`
    select count(*)::int c from (values ('anon'), ('authenticated'), ('service_role')) r(role),
      (values ('private.audit_events'), ('private.audit_changes')) t(name),
      (values ('select'), ('insert'), ('update'), ('delete'), ('truncate')) p(priv)
    where has_table_privilege(r.role, t.name, p.priv)`)).c === 0 && (await one(`
    select count(*)::int c from (values ('anon'), ('authenticated'), ('service_role')) r(role),
      (values ('private.audit_events_id_seq'), ('private.audit_changes_id_seq')) s(name)
    where has_sequence_privilege(r.role, s.name, 'usage') or has_sequence_privilege(r.role, s.name, 'update')`)).c === 0)
  const executable = await q(`select p.oid::regprocedure::text f, r.role from pg_proc p, (values ('anon'), ('authenticated'), ('service_role')) r(role)
    where p.proname like '%audit%' and p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
      and p.proname <> 'change_registration_policy' and has_function_privilege(r.role, p.oid, 'execute') order by 1, 2`)
  ok('only the two checked read functions are executable, and only by signed-in requests',
    JSON.stringify(executable.map((r) => `${r.f} ${r.role}`)) === JSON.stringify(['admin_audit_actors() authenticated', 'admin_audit_log(jsonb) authenticated']),
    JSON.stringify(executable))
  ok('the only foreign key on the audit tables is change to event, so history survives deleted records and people',
    JSON.stringify(await q(`select conrelid::regclass::text t, confrelid::regclass::text r from pg_constraint
      where contype = 'f' and conrelid in ('private.audit_events'::regclass, 'private.audit_changes'::regclass)`)) ===
    '[{"t":"private.audit_changes","r":"private.audit_events"}]')

  // -- Shows and lineups through the application's save function -------------------------------------------------
  const venue = (await member(ALEX, () => one("insert into venues(name, city) values ('Lantern Room', 'Boston') returning id"))).id
  const artistA = (await member(ALEX, () => one("insert into artists(artist_name, is_active, spotify_id) values ('Glass Harbor', false, 'spAuditHarborAAAAAAAAA') returning id"))).id
  const artistB = (await member(ALEX, () => one("insert into artists(artist_name, is_active) values ('Neon Orchard', false) returning id"))).id
  const show = {
    title: 'Night Signals', date_time: '2027-03-06T01:00:00Z', time_local: '20:00', venue: 'Town Hall', city: 'Boston',
    notes: 'SECRET-NOTE-ONE door code 4821', ticket_url: 'https://www.dice.fm/event/abc12-night-signals-tickets?token=SECRET-TOKEN',
    google_photos_url: 'https://photos.app.goo.gl/SECRETALBUMCREDENTIAL', poster_url: `${BLOB}/posters/night.jpg?sig=SECRET-SIG`,
  }
  const save = (who, id, body, lineup, revision = null) =>
    member(who, () => one('select * from public.save_show($1, $2, $3, $4)', [id, JSON.stringify(body), lineup && JSON.stringify(lineup), revision]))
  let saved
  let events = await recorded(async () => {
    saved = await save(ALEX, null, show, [
      { name: 'Paper Kites Club', position: 'Headliner' }, { name: 'Mira Vale', position: 'Support' }, { name: 'Neon Orchard', position: 'Local' },
    ])
  })
  const S = saved.id
  ok('creating a show with a lineup is one event by the signed-in member, with a name snapshot',
    events.length === 1 && events[0].actor_kind === 'member' && events[0].actor_id === ALEX && events[0].actor_name === 'Alex Audit' && events[0].actor_username === 'alex_audit' && events[0].actor_is_admin === false &&
    events[0].changes.length === 2 && only(events, 'show')[0].operation === 'created' && only(events, 'lineup')[0].operation === 'created' &&
    only(events, 'lineup')[0].entity_label === 'Night Signals' && only(events, 'lineup')[0].entity_detail === '2027-03-05' &&
    only(events, 'lineup')[0].changes.from.length === 0 && only(events, 'lineup')[0].changes.to.map((e) => e.name).join() === 'Paper Kites Club,Mira Vale,Neon Orchard',
    JSON.stringify(events))
  const created = only(events, 'show')[0].changes
  ok('stored values are the listed fields only, with links, album and poster already reduced',
    created.title.to === 'Night Signals' && created.notes.to === 'set' && created.notes.redacted === true &&
    created.ticket_url.to === 'https://www.dice.fm/event/abc12-night-signals-tickets' &&
    created.google_photos_url.to === 'https://photos.app.goo.gl/…' && created.poster_url.to === `${BLOB}/posters/night.jpg` &&
    !('show_artists' in created) && !('lineup_revision' in created) && !('id' in created), JSON.stringify(created))
  const leaked = (await stored()).match(/.{0,80}(SECRET|door code).{0,40}/g)
  ok('no note text, link token, album credential or signed query reaches either audit table', leaked === null, JSON.stringify(leaked))

  const revision = async () => (await one('select lineup_revision r from shows where id = $1', [S])).r
  const entries = () => q('select id, billed_name, billing, artist_id from show_lineup where show_id = $1 order by slot', [S])
  const asSent = async () => (await entries()).map((e) => ({ entry_id: e.id, name: e.billed_name, position: e.billing, artist_id: e.artist_id }))

  events = await recorded(async () => { await save(ALEX, S, show, await asSent(), await revision()) })
  ok('saving a show and lineup with nothing changed leaves no event at all', events.length === 0, JSON.stringify(events))
  events = await recorded(async () => { await member(BEA, async () => db.query('select public.set_show_lineup($1, $2, $3)', [S, JSON.stringify(await asSent()), await revision()])) })
  ok('re-sending an unchanged lineup leaves no event', events.length === 0, JSON.stringify(events))

  const before = await entries()
  const next = await asSent()
  next[0] = { ...next[0], name: 'Glass Harbor', artist_id: artistA }            // different act: a replacement
  next[1] = { ...next[1], name: 'Mira Vail', same_act: true }                    // spelling correction
  next[2] = { ...next[2], artist_id: artistB }                                    // linking
  next.push({ name: 'Sunday Static', position: 'Local' })
  const shown = { ...show, venue: 'Lantern Room', venue_id: venue, notes: 'SECRET-NOTE-TWO', ticket_url: 'https://tix.example.net/buy/SECRET-ORDER' }
  events = await recorded(async () => { await save(BEA, S, shown, next, await revision()) })
  const after = await entries()
  const lineup = only(events, 'lineup')[0]
  const showChange = only(events, 'show')[0]
  ok('one save is one event holding only the changed show fields and the whole lineup before and after',
    events.length === 1 && events[0].actor_id === BEA && showChange.operation === 'updated' && fields(showChange) === 'notes,ticket_url,venue,venue_id' &&
    showChange.changes.venue.from === 'Town Hall' && showChange.changes.venue.to === 'Lantern Room' &&
    showChange.changes.venue_id.to.name === 'Lantern Room' && !('from' in showChange.changes.venue_id) &&
    showChange.changes.notes.from === 'set' && showChange.changes.notes.to === 'set' &&
    showChange.changes.ticket_url.to === 'https://tix.example.net/…' && lineup.operation === 'updated' &&
    lineup.changes.from.map((e) => e.name).join() === 'Paper Kites Club,Mira Vale,Neon Orchard' &&
    lineup.changes.to.map((e) => e.name).join() === 'Glass Harbor,Mira Vail,Neon Orchard,Sunday Static' &&
    lineup.changes.to[2].artist === 'Neon Orchard', JSON.stringify(events))
  ok('the replacement is recorded against the real old and new entries, and a spelling correction is not a replacement',
    lineup.replaced?.length === 1 && lineup.replaced[0].from === before[0].id && lineup.replaced[0].to === after[0].id && before[1].id === after[1].id, JSON.stringify(lineup.replaced))
  ok('the edited show text still never reaches the log', !/SECRET/.test(await stored()))

  events = await recorded(async () => { const l = await asSent(); await save(ALEX, S, shown, [l[1], l[0], l[2], l[3]], await revision()) })
  ok('reordering is recorded with both orders and nothing is claimed as replaced',
    events.length === 1 && events[0].changes.length === 1 && only(events, 'lineup')[0].replaced === null &&
    only(events, 'lineup')[0].changes.from[0].name === 'Glass Harbor' && only(events, 'lineup')[0].changes.to[0].name === 'Mira Vail', JSON.stringify(events))

  // An entry with no artist profile carries its own artwork and Spotify link, which the application shows.
  const dress = (image, spotify) => recorded(async () => {
    const lineupNow = await asSent()
    lineupNow[3] = { ...lineupNow[3], image_url: image, spotify_id: spotify, spotify_url: `https://open.spotify.com/artist/${spotify}` }
    const current = await revision()
    await member(BEA, () => db.query('select public.set_show_lineup($1, $2, $3)', [S, JSON.stringify(lineupNow), current]))
  })
  const SPOTIFY = '37i9dQZF1DXcBWIGoYBM5M'
  events = await dress('https://i.scdn.co/image/first', SPOTIFY)
  const dressed = only(events, 'lineup')[0]?.changes
  ok('artwork and a Spotify link added to an unlinked entry are recorded',
    events.length === 1 && !('image' in dressed.from[3]) && dressed.to[3].image === 'https://i.scdn.co/image/first' &&
    dressed.to[3].spotify_id === SPOTIFY && dressed.to[3].spotify_url === `https://open.spotify.com/artist/${SPOTIFY}`, JSON.stringify(events))
  events = await dress('https://i.scdn.co/image/second', SPOTIFY)
  ok('swapping only that artwork is recorded', events.length === 1 && events[0].actor_id === BEA &&
    only(events, 'lineup')[0].changes.from[3].image === 'https://i.scdn.co/image/first' &&
    only(events, 'lineup')[0].changes.to[3].image === 'https://i.scdn.co/image/second', JSON.stringify(events))
  events = await dress('https://i.scdn.co/image/second', SPOTIFY)
  ok('re-sending the same artwork leaves no event', events.length === 0, JSON.stringify(events))

  // Replacement notes are validated against the lineups, and no API role can write one.
  const first = (await entries())[0].id
  const m = await mark()
  await db.exec(`begin;
    update show_lineup set billing = 'Headliner' where id = '${first}';
    select private.audit_note_replacement('${S}', '${first}', gen_random_uuid());
    select private.audit_note_replacement('${S}', gen_random_uuid(), '${first}');
    commit;`)
  ok('replacement notes that the stored lineups do not bear out are discarded', (await since(m))[0]?.changes[0]?.replaced === null, JSON.stringify(await since(m)))
  for (const role of ['authenticated', 'service_role']) {
    const error = await failure(() => as(role, ALEX, () => db.query('select private.audit_note_replacement($1, $2, $3)', [S, first, first])))
    ok(`${role} cannot write a replacement note`, error?.code === '42501', error?.message)
  }

  // -- Direct Data API writes, field rules and links --------------------------------------------------------------
  events = await recorded(() => member(BEA, () => db.query("update shows set title = 'Night Signals II', spotify_url = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=SECRET' where id = $1", [S])))
  ok('a direct table update by a member is recorded without going through any application function',
    events.length === 1 && events[0].actor_id === BEA && fields(events[0].changes[0]) === 'spotify_url,title' &&
    events[0].changes[0].changes.spotify_url.to === 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M', JSON.stringify(events))
  events = await recorded(() => member(BEA, () => db.query("update shows set title = 'Night Signals II', city = 'Boston' where id = $1", [S])))
  ok('an update that sets the same values leaves no event', events.length === 0, JSON.stringify(events))
  events = await recorded(() => member(BEA, () => db.query("update shows set spotify_url = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=OTHER' where id = $1", [S])))
  ok('a change only to a part that is not kept is still recorded, with matching before and after',
    events.length === 1 && events[0].changes[0].changes.spotify_url.from === events[0].changes[0].changes.spotify_url.to, JSON.stringify(events))

  const links = [
    ['https://open.spotify.com/artist/37i9dQZF1DXcBWIGoYBM5M', 'https://open.spotify.com/artist/37i9dQZF1DXcBWIGoYBM5M'],
    ['https://music.apple.com/us/album/night-drive/1440833098?i=123', 'https://music.apple.com/us/album/night-drive/1440833098'],
    ['https://www.ticketmaster.com/night-signals-boston/event/01005F2A9B1C3D4E', 'https://www.ticketmaster.com/event/01005F2A9B1C3D4E'],
    ['https://www.axs.com/events/412345/night-signals-tickets', 'https://www.axs.com/events/412345/…'],
    ['https://www.universe.com/events/night-signals-tickets-ABC123', 'https://www.universe.com/events/night-signals-tickets-ABC123'],
    // Short secrets on recognised sites, in places those structures leave free, and delimiters hidden by encoding.
    ['https://www.universe.com/events/k9Zq7x', 'https://www.universe.com/…'],
    ['https://dice.fm/event/claim-k9Zq7x', 'https://dice.fm/…'],
    ['https://www.axs.com/events/412345/k9Zq7x', 'https://www.axs.com/events/412345/…'],
    ['https://www.etix.com/ticket/p/123456/k9Zq7x', 'https://www.etix.com/ticket/p/123456/…'],
    ['https://www.ticketmaster.com/transfer/event/k9Zq7xAb12', 'https://www.ticketmaster.com/…'],
    ['https://www.livenation.com/event/G5diZ1234567/k9Zq7x', 'https://www.livenation.com/event/G5diZ1234567/…'],
    ['https://www.axs.com/events/1/a-tickets%3Ftoken%3Dk9Zq7x', 'https://www.axs.com/…'],
    ['https://www.seetickets.us/event/a%3Bsid%3Dk9Zq7x/123', 'https://www.seetickets.us/…'],
    ['https://www.eventbrite.com/e/night-signals-tickets-123456789012?aff=x', 'https://www.eventbrite.com/e/night-signals-tickets-123456789012'],
    ['https://www.ticketmaster.com/member/transfer/abc123', 'https://www.ticketmaster.com/…'],
    ['https://dice.fm/ticket/share/k9', 'https://dice.fm/…'],
    ['https://user:hunter2@example.com:8443/a/b?x=1#frag', 'https://example.com/…'],
    ['https://example.com/r/k9Zq', 'https://example.com/…'],
    ['https://example.com/', 'https://example.com'],
    ['https://dice.fm.evil.example/event/abc-def', 'https://dice.fm.evil.example/…'],
    ['javascript:alert(1)', 'unrecognised link'],
    ['http://[::1]/x', 'unrecognised link'],
    ['https://ex ample.com/x', 'unrecognised link'],
  ]
  const reduced = await q('select private.audit_link(u) r from unnest($1::text[]) with ordinality t(u, n) order by n', [links.map((l) => l[0])])
  ok('links keep a path only for recognised public structures; every other path, and all hidden parts, are dropped',
    reduced.every((row, i) => row.r === links[i][1]), JSON.stringify(reduced.map((row, i) => row.r === links[i][1] ? null : [links[i][0], row.r]).filter(Boolean)))

  // -- Groups, venues, artists ------------------------------------------------------------------------------------
  const other = (await member(ALEX, () => one("insert into shows(title, date_time, venue, time_local) values ('Second Night', '2027-03-07T01:00:00Z', 'Town Hall', '20:00') returning id"))).id
  let group
  events = await recorded(async () => { group = (await member(ALEX, () => one("insert into show_series(name, type, description) values ('Harbor Lights', 'festival', 'Two nights') returning id"))).id })
  ok('creating a group records its presentation fields, including the description',
    events[0].changes[0].entity_type === 'group' && events[0].changes[0].changes.description.to === 'Two nights' && events[0].changes[0].changes.type.to === 'festival')
  events = await recorded(() => member(ALEX, () => db.query('update shows set series_id = $1 where id = any($2)', [group, [S, other]])))
  ok('adding several shows to a group is one event naming the group on each show',
    events.length === 1 && events[0].changes.length === 2 && events[0].changes.every((c) => c.changes.series_id.to.name === 'Harbor Lights'), JSON.stringify(events))
  events = await recorded(() => member(ADMIN, () => db.query('delete from show_series where id = $1', [group])))
  ok('deleting a group records it and every show it releases in one event, still naming the deleted group',
    events.length === 1 && events[0].actor_is_admin === true && events[0].changes.length === 3 &&
    events[0].changes[0].operation === 'deleted' && events[0].changes[0].entity_label === 'Harbor Lights' &&
    events[0].changes.slice(1).every((c) => c.changes.series_id.from.name === 'Harbor Lights' && !('to' in c.changes.series_id)), JSON.stringify(events))

  events = await recorded(() => member(BEA, () => db.query("update venues set address = '1 Wharf St', image_url = null where id = $1", [venue])))
  ok('venue edits are recorded', events[0]?.changes[0]?.entity_type === 'venue' && fields(events[0].changes[0]) === 'address')
  events = await recorded(async () => {
    const spare = (await member(BEA, () => one("insert into venues(name, city) values ('Spare Hall', 'Salem') returning id"))).id
    await member(ADMIN, () => db.query('delete from venues where id = $1', [spare]))
  })
  ok('venue creation and deletion are recorded', events.map((e) => e.changes[0].operation).join() === 'created,deleted')

  events = await recorded(() => server(() => db.query('update artists set last_checked = now() where id = $1', [artistA])))
  ok('a release check, which only moves last_checked, is not recorded', events.length === 0, JSON.stringify(events))
  events = await recorded(() => server(() => db.query('update artists set is_active = true where id = $1', [artistA]), { 'x-audit-actor': BEA }))
  ok('a server request naming the member it acts for is attributed to that member',
    events[0]?.actor_kind === 'member' && events[0].actor_id === BEA && events[0].actor_name === 'Bea Audit' &&
    events[0].changes[0].changes.is_active.to === true, JSON.stringify(events))
  const server_ = async (headers) => (await recorded(() => server(() => db.query('update artists set is_active = not coalesce(is_active, false) where id = $1', [artistA]), headers)))[0]
  const unnamed = [await server_(), await server_({ 'x-audit-actor': 'not-a-uuid' }), await server_({ 'x-audit-actor': OUTSIDER })]
  ok('a server request with no, a malformed or an unknown actor is System', unnamed.every((e) => e.actor_kind === 'system' && e.actor_id === null), JSON.stringify(unnamed))
  events = await recorded(() => member(ALEX, () => db.query("update artists set disambiguation = 'US band' where id = $1", [artistA]), { 'x-audit-actor': ADMIN }))
  ok('a member cannot name someone else as the actor', events[0]?.actor_id === ALEX && events[0].actor_is_admin === false, JSON.stringify(events))
  await db.query("update profiles set display_name = 'Database operator' where id = $1", [ALEX])
  events = await recorded(() => member(ALEX, () => db.query("update artists set disambiguation = 'copied name' where id = $1", [artistA])))
  ok('a member who copies another name is still recorded as that member, with their own username',
    events[0]?.actor_kind === 'member' && events[0].actor_id === ALEX && events[0].actor_username === 'alex_audit', JSON.stringify(events))
  await db.query("update profiles set display_name = 'Alex Audit' where id = $1", [ALEX])
  events = await recorded(() => db.query("update artists set disambiguation = 'Boston band' where id = $1", [artistA]))
  ok('a direct database connection is recorded as the database operator', events[0]?.actor_kind === 'operator' && events[0].actor_id === null)
  events = await recorded(async () => {
    const unused = (await member(ALEX, () => one("insert into artists(artist_name, is_active) values ('Unused Act', false) returning id"))).id
    await member(ADMIN, () => db.query('select public.delete_unused_artist($1)', [unused]))
  })
  ok('deleting an unused artist through its function is attributed to the administrator',
    events[1]?.actor_id === ADMIN && events[1].changes[0].operation === 'deleted' && events[1].changes[0].entity_label === 'Unused Act', JSON.stringify(events))

  // -- Failure and deletion ---------------------------------------------------------------------------------------
  await db.exec("alter table private.audit_changes add constraint audit_test_block check (entity_label not like 'Blocked%') not valid")
  const title = async () => (await one('select title from shows where id = $1', [other])).title
  const count = await mark()
  let error = await failure(() => member(ALEX, () => db.query("update shows set title = 'Blocked' where id = $1", [other])))
  ok('when recording fails the change fails with it', !!error && await title() === 'Second Night' && await mark() === count, error?.message)
  await db.exec('alter table private.audit_changes drop constraint audit_test_block')
  await db.exec("alter table private.audit_changes add constraint audit_test_block check (not (entity_type = 'lineup' and changes ? 'to')) not valid")
  const lineupBefore = JSON.stringify(await entries())
  error = await failure(async () => member(ALEX, async () => db.query('select public.set_show_lineup($1, $2, $3)', [S, JSON.stringify([{ name: 'Only Act', position: 'Headliner' }]), await revision()])))
  ok('a failure while the lineup record is completed at commit rolls the lineup change back', !!error && JSON.stringify(await entries()) === lineupBefore, error?.message)
  await db.exec('alter table private.audit_changes drop constraint audit_test_block')

  const lineupSize = (await entries()).length
  events = await recorded(() => member(ADMIN, () => db.query('delete from shows where id = $1', [S])))
  const gone = only(events, 'lineup')[0]
  ok('deleting a show keeps its last values and lineup, attributed to the administrator',
    events.length === 1 && events[0].actor_id === ADMIN && only(events, 'show')[0].operation === 'deleted' &&
    only(events, 'show')[0].changes.title.from === 'Night Signals II' && gone.operation === 'deleted' &&
    gone.entity_label === 'Night Signals II' && gone.entity_detail === '2027-03-05' && gone.changes.from.length === lineupSize && gone.changes.to.length === 0,
    JSON.stringify(events))
  ok('earlier records of the deleted show remain', (await one('select count(*)::int c from private.audit_changes where entity_id = $1', [S])).c > 5)

  // -- Import mode -------------------------------------------------------------------------------------------------
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const refusedImport = await failure(() => as(role, ADMIN, () => db.query("select private.audit_begin_import('x')")))
    ok(`${role} cannot start import mode`, refusedImport?.code === '42501', refusedImport?.message)
  }
  const importMark = await mark()
  await db.exec(`begin;
    select private.audit_begin_import('V1 data import');
    insert into artists(id, artist_name, is_active) values ('a2000000-0000-4000-8000-000000000001', 'Imported One', false), ('a2000000-0000-4000-8000-000000000002', 'Imported Two', false);
    insert into shows(id, title, date_time, venue, time_local) values ('a3000000-0000-4000-8000-000000000001', 'Imported Show', '2020-01-02T01:00:00Z', 'Old Hall', '20:00');
    insert into show_lineup(show_id, slot, billed_name, billing) values ('a3000000-0000-4000-8000-000000000001', 0, 'Imported One', 'Headliner');
    update artists set disambiguation = 'imported' where id = 'a2000000-0000-4000-8000-000000000001';
    commit;`)
  const imported = await since(importMark)
  ok('an import is one migration event with counts, no per-record rows and no person',
    imported.length === 1 && imported[0].actor_kind === 'migration' && imported[0].actor_id === null && imported[0].actor_name === null &&
    imported[0].changes.length === 0 && imported[0].summary.label === 'V1 data import' &&
    JSON.stringify(imported[0].summary.counts) === JSON.stringify({ shows: { created: 1 }, artists: { created: 2, updated: 1 }, show_lineup: { created: 1 } }),
    JSON.stringify(imported))
  events = await recorded(() => db.exec("begin; select private.audit_begin_import('Nothing to do'); commit;"))
  ok('an import that changes nothing leaves no event', events.length === 0, JSON.stringify(events))
  events = await recorded(() => db.query("update artists set disambiguation = 'after' where id = 'a2000000-0000-4000-8000-000000000001'"))
  ok('import mode ends with its transaction: the next change is recorded normally',
    events.length === 1 && events[0].actor_kind === 'operator' && events[0].changes.length === 1, JSON.stringify(events))
  events = await recorded(async () => {
    await member(ALEX, async () => {
      await db.query("select set_config('audit.import', $1, false)", [String(imported[0].id)])
      await db.query("update artists set disambiguation = 'forged' where id = 'a2000000-0000-4000-8000-000000000001'")
    })
    await db.query("select set_config('audit.import', '', false)")
  })
  ok('a request role cannot switch recording off by setting the import variable', events.length === 1 && events[0].actor_id === ALEX && events[0].changes.length === 1, JSON.stringify(events))

  // -- Reading -----------------------------------------------------------------------------------------------------
  const read = async (filter = {}, who = ADMIN) => (await member(who, () => one('select public.admin_audit_log($1) r', [JSON.stringify(filter)]))).r
  for (const [name, who] of [['an ordinary member', ALEX], ['a signed-in account with no profile', OUTSIDER]]) {
    const a = await failure(() => read({}, who))
    const b = await failure(() => member(who, () => db.query('select public.admin_audit_actors()')))
    ok(`${name} is refused both read functions`, a?.code === '42501' && b?.code === '42501', `${a?.message} / ${b?.message}`)
  }
  for (const role of ['anon', 'service_role']) {
    const a = await failure(() => as(role, null, () => db.query('select public.admin_audit_log()')))
    ok(`${role} cannot execute the read function`, a?.code === '42501', a?.message)
  }
  const direct = await failure(() => member(ADMIN, () => db.query('select * from private.audit_events')))
  const edit = await failure(() => member(ADMIN, () => db.query('delete from private.audit_changes')))
  ok('even an administrator cannot read or delete the tables directly', direct?.code === '42501' && edit?.code === '42501')

  const total = (await one('select count(*)::int c from private.audit_events')).c
  const page1 = await read()
  const last = page1.events.at(-1)
  const page2 = await read({ before_at: last.occurred_at, before_id: last.id })
  const ids = [...page1.events, ...page2.events].map((e) => e.id)
  ok('events are paged newest first, 25 at a time, with no overlap or gap',
    total > 25 && page1.events.length === 25 && page1.more === true && new Set(ids).size === ids.length &&
    ids.join() === (await q('select id::int from private.audit_events order by occurred_at desc, id desc limit $1', [ids.length])).map((r) => r.id).join(),
    JSON.stringify({ total, first: page1.events.length, second: page2.events.length }))
  const all = async (filter) => (await read(filter)).events
  ok('record filter: shows include their lineup events', (await all({ record: 'show' })).every((e) => e.changes.some((c) => ['show', 'lineup'].includes(c.entity_type))) &&
    (await all({ record: 'venue' })).every((e) => e.changes.some((c) => c.entity_type === 'venue')))
  ok('action, person and import filters apply', (await all({ action: 'deleted' })).every((e) => e.changes.some((c) => c.operation === 'deleted')) &&
    (await all({ actor: BEA })).length > 0 && (await all({ actor: BEA })).every((e) => e.actor_id === BEA) &&
    (await all({ action: 'import' })).map((e) => e.actor_kind).join() === 'migration')
  const history = await all({ entity: S })
  ok('a deleted record can still be filtered to, and an event keeps all its changes', history.length > 3 && history.every((e) => e.changes.some((c) => c.entity_id === S)) &&
    history.some((e) => e.changes.length === 3))
  ok('search matches record names, people and import labels, with wildcards taken literally',
    (await all({ search: 'lantern' })).length > 0 && (await all({ search: 'Bea Aud' })).every((e) => e.actor_id === BEA) &&
    (await all({ search: 'alex_aud' })).length > 0 && (await all({ search: 'alex_aud' })).every((e) => e.actor_id === ALEX) &&
    (await all({ search: 'V1 data' })).length === 1 && (await all({ search: '%' })).length === 0 && (await all({ search: '_' })).every((e) => e.actor_id === ALEX))
  ok('the date range is inclusive at the start and exclusive at the end',
    (await all({ from: '2100-01-01T00:00:00Z' })).length === 0 && (await all({ to: '2000-01-01T00:00:00Z' })).length === 0 &&
    (await all({ from: '2000-01-01T00:00:00Z' })).length === 25)
  const actors = (await member(ADMIN, () => one('select public.admin_audit_actors() r'))).r
  ok('the person filter lists each recorded actor once', actors.map((a) => `${a.name}:${a.username}`).join() === 'Admin Audit:null,Alex Audit:alex_audit,Bea Audit:null', JSON.stringify(actors))
  ok('registration history stays in its own table, untouched', (await one('select count(*)::int c from private.registration_policy_audit')).c === 0)

  // -- Recovery ----------------------------------------------------------------------------------------------------
  // The documented recovery drops the triggers and keeps the tables. The replaced lineup function must still work.
  const night = (await member(ALEX, () => one("insert into shows(title, date_time, venue, time_local) values ('Recovery Night', '2027-04-01T01:00:00Z', 'Town Hall', '20:00') returning id"))).id
  const bill = async (lineupNow) => {
    const current = (await one('select lineup_revision r from shows where id = $1', [night])).r
    await member(ALEX, () => db.query('select public.set_show_lineup($1, $2, $3)', [night, JSON.stringify(lineupNow), current]))
  }
  await bill([{ name: 'First Act', position: 'Headliner' }])
  const triggers = await q("select tgname, tgrelid::regclass::text t from pg_trigger where tgname like 'audit%' and not tgisinternal")
  for (const trigger of triggers) await db.exec(`drop trigger ${trigger.tgname} on ${trigger.t}`)
  const entry = await one('select id from show_lineup where show_id = $1', [night])
  events = await recorded(() => bill([{ entry_id: entry.id, name: 'Second Act', position: 'Headliner' }]))
  ok('with the thirteen audit triggers dropped (two on secret achievements since MIG-040), a lineup replacement still saves and records nothing',
    triggers.length === 13 && events.length === 0 && (await one('select billed_name from show_lineup where show_id = $1', [night])).billed_name === 'Second Act')
}
