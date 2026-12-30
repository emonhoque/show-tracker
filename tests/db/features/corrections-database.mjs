// V2.3.6 (FT-0408, DEC-1019): members ask for a correction, administrators answer. Real roles and functions on PostgreSQL; all data is synthetic.
import { dbSession } from '../../helpers/database/db-session.mjs'
import { ACCESS, ALL_PERMISSIONS, holdPermissions, seedAccessRoles } from '../../helpers/database/access-roles.mjs'

const id = (n) => `c0220000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ARTIST = id(1), TWIN = id(2), VENUE = id(3), HALL = id(4), FESTIVAL = id(5), TOUR = id(6), SHOW = id(7), OTHER_SHOW = id(8), RELEASE = id(9)
const LINK = 'https://music.apple.com/us/artist/northern-lights/123456789'

async function seedRecords(db) {
  const zone = "2027-03-05 20:00-05"
  await db.query("insert into public.artists (id, artist_name, spotify_id, spotify_url, is_active) values ($1, 'Northern Lights', $3, 'https://open.spotify.com/artist/' || $3, false), ($2, 'Northern Lights Band', null, null, false)", [ARTIST, TWIN, 'A'.repeat(22)])
  await db.query("insert into public.venues (id, name, city, time_zone, country, region, entry_note) values ($1, 'Aurora Hall', 'Boston', 'America/New_York', 'US', 'Massachusetts', 'Bags are checked'), ($2, 'Aurora Halle', 'Boston', 'America/New_York', 'US', 'Massachusetts', null)", [VENUE, HALL])
  await db.query("insert into public.show_series (id, name, type) values ($1, 'Harbor Fest', 'festival'), ($2, 'Winter Tour', 'tour')", [FESTIVAL, TOUR])
  await db.query("insert into public.shows (id, title, date_time, time_local, venue, city, venue_id) values ($1, 'Northern Lights in March', $3, '20:00', 'Aurora Hall', 'Boston', $4), ($2, 'Northern Lights, March', $3, '20:00', 'Aurora Hall', 'Boston', $4)", [SHOW, OTHER_SHOW, zone, VENUE])
  await db.query("insert into public.releases (id, artist_id, spotify_id, name, release_type, release_date) values ($1, $2, $3, 'First Snow', 'album', '2027-01-08')", [RELEASE, ARTIST, 'R'.repeat(22)])
}

export async function correctionsChecks(db, ok) {
  const { q, one, as, member, failure } = dbSession(db, { headers: true })
  const check = (title, cond, detail) => ok(`corrections: ${title}`, cond, cond ? '' : JSON.stringify(detail))
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  await seedAccessRoles(db)
  await seedRecords(db)
  const { admin, second, member: ada, other: ben, suspended, manager } = ACCESS
  const call = (who, fn, ...params) => member(who, async () => (await one(`select public.${fn}(${params.map((_, i) => `$${i + 1}`).join(', ')}) r`, params)).r)
  const code = async (fn) => (await failure(fn))?.code
  const send = (who, kind, record, topic, proposed = null, note = null, source = null) => call(who, 'send_correction', kind, record, topic, proposed && JSON.stringify(proposed), note, source)
  const open = (who, kind = null) => call(who, 'admin_corrections', 'open', kind, 50)
  const clear = () => q('delete from private.correction_requests')
  const notes = (who) => q("select kind, title, body, url from public.notifications where user_id = $1 and category = 'corrections' order by created_at, title", [who])

  // The table and the functions
  const rights = await q(`select r.rolname, p.privilege from (values ('anon'), ('authenticated'), ('service_role')) r(rolname) cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('REFERENCES'), ('TRIGGER'), ('TRUNCATE')) p(privilege)
    where has_table_privilege(r.rolname, 'private.correction_requests', p.privilege)`)
  check('no API role has any right on the table', rights.length === 0, rights)
  const helpers = await q(`select p.proname, r.rolname from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
    where n.nspname = 'private' and (p.proname like 'correction%' or p.proname in ('move_corrections', 'join_corrections')) and has_function_privilege(r.rolname, p.oid, 'execute')`)
  check('nor on the helpers', helpers.length === 0, helpers)
  const outside = []
  for (const [fn, ...params] of [['correction_form', 'artist', ARTIST], ['send_correction', 'artist', ARTIST, 'duplicate', null, 'x', null], ['my_corrections'], ['withdraw_correction', id(99)], ['count_open_corrections'], ['admin_corrections', 'open', null, 50], ['answer_correction', id(99), 'done', null]]) {
    for (const [role, who] of [['anon', null], ['service_role', null]]) if (await code(() => as(role, who, () => q(`select public.${fn}(${params.map((_, i) => `$${i + 1}`).join(', ')})`, params))) !== '42501') outside.push([role, fn])
    if (await code(() => call(suspended, fn, ...params)) !== '42501') outside.push(['suspended', fn])
  }
  check('visitors, the server and suspended members are refused everywhere', outside.length === 0, outside)

  // Turned off (MIG-158), as after the update: nobody but a full administrator sends one.
  const whileOff = await failure(() => send(ada, 'artist', ARTIST, 'duplicate', { id: TWIN }))
  check('while corrections are turned off a member sends none', whileOff?.code === 'PT403' && whileOff.hint === 'feature_off' && (await one('select count(*)::int n from private.correction_requests')).n === 0, [whileOff?.code, whileOff?.hint])
  await q("update private.feature_settings set audience = 'everyone' where feature = 'corrections'")

  // What can be reported
  const topics = async (who, kind, record) => (await call(who, 'correction_form', kind, record)).topics?.map((t) => t.topic).join()
  check('each kind of record has its own topics; a tour has no festival information', await topics(ada, 'artist', ARTIST) === 'apple_music,soundcloud,spotify,duplicate' && await topics(ada, 'group', FESTIVAL) === 'information,color,duplicate'
    && await topics(ada, 'group', TOUR) === 'duplicate' && await topics(ada, 'show', SHOW) === 'details,lineup,set_times,duplicate,delete,concert_day,presale' && await topics(ada, 'release', RELEASE) === 'apple_music')
  const hidden = await call(ada, 'correction_form', 'venue', VENUE)
  check('way there and entry are not offered, and not told, while the member cannot see the guide', !JSON.stringify(hidden).includes('Bags') && hidden.topics.map((t) => t.topic).join() === 'region,time_zone,alias,duplicate'
    && await code(() => send(ada, 'venue', VENUE, 'arrival', { field: 'entry_note', value: 'No bags' })) === '22023', hidden)
  await q("update private.feature_settings set audience = 'everyone' where feature = 'venue_guides'")
  const form = await call(ada, 'correction_form', 'venue', VENUE), topicOf = (name) => form.topics.find((t) => t.topic === name)
  check('with the guides they are, with today’s values', topicOf('arrival').current.entry_note === 'Bags are checked' && same(topicOf('region').current, { region: 'Massachusetts', country: 'US' }) && topicOf('time_zone').current.value === 'America/New_York', form)
  await q('update public.shows set recycled_at = now() where id = $1', [OTHER_SHOW])
  check('a show in the recycling bin or a record that does not exist is not found', (await call(ada, 'correction_form', 'show', OTHER_SHOW)).status === 'not_found' && (await send(ada, 'artist', id(98), 'duplicate', { id: TWIN })).status === 'not_found'
    && (await send(ada, 'show', OTHER_SHOW, 'details', null, 'Wrong day')).status === 'not_found' && (await call(ada, 'correction_form', 'person', ada)).status === 'not_found')
  check('nor can it be named as the other record', await code(() => send(ada, 'show', SHOW, 'duplicate', { id: OTHER_SHOW })) === '22023')
  await q('update public.shows set recycled_at = null where id = $1', [OTHER_SHOW])

  // The rules of the fields
  const wrong = [
    ['artist', ARTIST, 'apple_music', { value: 'https://example.test/artist/1' }], ['artist', ARTIST, 'apple_music', { value: 'https://music.apple.com/us/album/x/123' }], ['artist', ARTIST, 'soundcloud', { value: 'https://soundcloud.com/a' }],
    ['artist', ARTIST, 'spotify', { value: 'https://open.spotify.com/track/' + 'A'.repeat(22) }], ['artist', ARTIST, 'duplicate', { id: ARTIST }], ['artist', ARTIST, 'duplicate', { id: VENUE }], ['artist', ARTIST, 'duplicate', { id: 'x' }],
    ['artist', ARTIST, 'region', { country: 'US' }], ['artist', ARTIST, 'nonsense', null, 'Hello'], ['venue', VENUE, 'region', { region: 'Bavaria' }], ['venue', VENUE, 'region', { country: 'Germany' }], ['venue', VENUE, 'region', { country: 'DE', region: 'x'.repeat(61) }],
    ['venue', VENUE, 'time_zone', { value: 'Mars/Olympus' }], ['venue', VENUE, 'alias', { value: 'x'.repeat(201) }], ['venue', VENUE, 'arrival', { field: 'name', value: 'x' }], ['venue', VENUE, 'arrival', { field: 'website_url', value: 'http://example.test' }],
    ['venue', VENUE, 'arrival', { field: 'entry_note', value: 'x'.repeat(601) }], ['group', FESTIVAL, 'color', { value: 'red' }], ['release', RELEASE, 'apple_music', { value: LINK }], ['show', SHOW, 'details', { value: 'A better title' }],
    ['artist', ARTIST, 'apple_music', { value: { a: 1 } }], ['artist', ARTIST, 'apple_music', null], ['artist', ARTIST, 'apple_music', null, 'x'.repeat(501)], ['artist', ARTIST, 'apple_music', null, 'Wrong', 'http://example.test'],
    ['artist', ARTIST, 'apple_music', null, 'Wrong', 'javascript:alert(1)'], ['artist', ARTIST, 'apple_music', null, 'Wrong', 'https://example.test/' + 'x'.repeat(500)],
  ]
  const taken = []
  for (const [kind, record, topic, ...rest] of wrong) { const c = await code(() => send(ada, kind, record, topic, ...rest)); if (c !== '22023') taken.push([kind, topic, rest[0], c]) }
  check(`a proposal is held to the rules of its field (${wrong.length} refused)`, taken.length === 0 && (await one('select count(*)::int n from private.correction_requests')).n === 0, taken)
  check('what is already so is not sent', (await send(ada, 'venue', VENUE, 'time_zone', { value: 'America/New_York' })).status === 'same' && (await send(ada, 'venue', VENUE, 'alias', { value: ' aurora  hall ' })).status === 'same')

  // Sending, the member's own list, withdrawing
  const sent = await send(ada, 'artist', ARTIST, 'apple_music', { value: LINK }, '  It opens another band  ', 'https://example.test/northern-lights')
  check('a request is kept with the value of the day, and changes no record', sent.status === 'sent' && sent.already_reported === false && same(await one('select proposed, seen, note, source_url, state, record_label from private.correction_requests'),
    { proposed: { value: LINK }, seen: { value: null }, note: 'It opens another band', source_url: 'https://example.test/northern-lights', state: 'open', record_label: 'Northern Lights' }) && (await one('select apple_music_url u from public.artists where id = $1', [ARTIST])).u === null)
  check('a second one for the same thing is refused while it is open', (await send(ada, 'artist', ARTIST, 'apple_music', { value: LINK.replace('789', '780') })).status === 'already_yours' && (await call(ada, 'correction_form', 'artist', ARTIST)).topics[0].mine === true)
  const also = await send(ben, 'artist', ARTIST, 'apple_music', { value: LINK })
  check('the same by somebody else is added, and says only that it was reported', also.status === 'sent' && also.already_reported === true && !JSON.stringify(also).includes('Access'), also)
  const own = await call(ada, 'my_corrections')
  check('a member reads their own requests only', own.length === 1 && own[0].note === 'It opens another band' && own[0].record.slug && !('answered_by' in own[0]) && (await call(second, 'my_corrections')).length === 0, own)
  check('and takes back only their own open ones', (await call(ben, 'withdraw_correction', sent.id)).status === 'not_found' && (await call(ada, 'withdraw_correction', sent.id)).status === 'withdrawn' && (await call(ada, 'withdraw_correction', sent.id)).status === 'answered'
    && (await send(ada, 'artist', ARTIST, 'apple_music', { value: LINK }, 'Again')).status === 'sent')

  // Who may read and answer
  await holdPermissions(db, manager, ['venues.manage'])
  const refused = [await code(() => open(ada)), await code(() => call(ada, 'count_open_corrections')), await code(() => call(ada, 'answer_correction', also.id, 'done', null))]
  check('a member without a permission reads and answers nothing', refused.every((c) => c === '42501'), refused)
  await send(ada, 'venue', VENUE, 'region', { country: 'US', region: 'New York' })
  const venues = await open(manager)
  check('a delegate sees and counts the kinds they manage, and no other, also when asked for by name', same(venues.kinds, ['venue']) && venues.corrections.length === 1 && venues.total === 1 && await call(manager, 'count_open_corrections') === 1 && (await open(manager, 'artist')).corrections.length === 0, venues)
  check('and cannot answer for another kind, nor learn that it exists', (await call(manager, 'answer_correction', also.id, 'done', null)).status === 'not_found' && (await one('select state from private.correction_requests where id = $1', [also.id])).state === 'open')
  await holdPermissions(db, manager, ALL_PERMISSIONS.filter((p) => !p.endsWith('.manage')))
  check('the stronger permissions alone do not open the list', await code(() => open(manager)) === '42501')
  await holdPermissions(db, manager, ['artists.manage'])

  // Answering
  const queue = await open(admin), row = queue.corrections.find((c) => c.kind === 'artist')
  check('the same proposal of two members is one row, the oldest first, with today’s value', queue.corrections.length === 2 && await call(admin, 'count_open_corrections') === 2 && row.requests.length === 2 && row.id === also.id && row.met === false && row.current.value === null && row.gone === false, queue)
  const only = await call(admin, 'admin_corrections', 'open', null, 50, row.requests[1].id)
  check('one row is found by any of its requests', only.corrections.length === 1 && only.corrections[0].id === row.id && (await call(manager, 'admin_corrections', 'open', null, 50, venues.corrections[0].id)).corrections.length === 0, only)
  check('declining needs a reason; there are two answers', await code(() => call(admin, 'answer_correction', also.id, 'declined', '  ')) === '22023' && await code(() => call(admin, 'answer_correction', also.id, 'withdrawn', 'x')) === '22023' && await code(() => call(admin, 'answer_correction', also.id, 'declined', 'x'.repeat(301))) === '22023')
  await q("update public.artists set apple_music_artist_id = '123456789', apple_music_url = $2 where id = $1", [ARTIST, LINK])
  check('a record that is right by now says so', (await open(admin, 'artist')).corrections[0].met === true)
  await q("insert into public.notification_preferences (user_id, category, in_app, push) values ($1, 'corrections', false, false)", [ada])
  const answered = await call(manager, 'answer_correction', also.id, 'done', null)
  check('a delegate of the area closes both at once', answered.status === 'done' && answered.answered === 2 && answered.notified === 1 && (await open(admin, 'artist')).corrections.length === 0, answered)
  check('each member is told, without a name of who answered; who turned it off is not', same(await notes(ben), [{ kind: 'corrections.done', title: 'Correction resolved: Northern Lights', body: null, url: '/profile/settings/your-corrections' }]) && (await notes(ada)).length === 0, await notes(ben))
  check('answering twice says it is answered', same(await call(admin, 'answer_correction', also.id, 'declined', 'No'), { state: 'done', status: 'answered' }))
  const log = await one("select c.entity_label, c.changes, e.actor_id, e.permission from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = 'correction'")
  check('the log has the state, the topic and the permission, not the member’s words', same(log, { entity_label: 'Northern Lights', changes: { state: { to: 'done', from: 'open' }, requests: { to: 2 }, correction_about: { to: 'artist.apple_music' } }, actor_id: manager, permission: 'artists.manage' }), log)
  await q("delete from public.notification_preferences where user_id = $1", [ada])
  const region = (await open(admin, 'venue')).corrections[0]
  await q("update public.venues set region = 'Maine' where id = $1", [VENUE])
  const changed = (await open(admin, 'venue')).corrections[0]
  check('a value changed meanwhile can be told from the one the member saw', changed.seen.region === 'Massachusetts' && changed.current.region === 'Maine' && !changed.met, changed)
  await call(admin, 'answer_correction', region.id, 'declined', '  It is in Maine.  ')
  check('declined: the member reads the reason', same((await notes(ada)).map((n) => [n.kind, n.title, n.body]), [['corrections.declined', 'Correction declined: Aurora Hall', 'It is in Maine.']]) && (await call(ada, 'my_corrections')).find((c) => c.topic === 'region').reason === 'It is in Maine.')
  const past = await call(admin, 'admin_corrections', 'answered', null, 50)
  check('answered ones are listed with who answered; withdrawn ones are not', past.corrections.length === 2 && past.corrections[0].state === 'declined' && past.corrections[1].answered_by === 'Access manager' && past.corrections[1].requests.length === 2, past)
  await clear()
  const [first, other] = [await send(ada, 'show', SHOW, 'details', null, 'The day is wrong'), await send(ben, 'show', SHOW, 'details', null, 'The title is wrong')]
  check('what is told in words stands for itself', (await open(admin)).corrections.length === 2 && (await call(admin, 'answer_correction', first.id, 'done', null)).answered === 1 && (await one('select state from private.correction_requests where id = $1', [other.id])).state === 'open')

  // Records that go
  await clear()
  const gone = await send(ada, 'show', OTHER_SHOW, 'concert_day', null, 'The doors open at seven'), bin = await send(ben, 'show', OTHER_SHOW, 'delete', null, 'It is there twice')
  await q('update public.shows set recycled_at = now() where id = $1', [OTHER_SHOW])
  const inBin = await open(admin)
  check('a show in the bin: known to the administrator, and the wish to delete it is met', inBin.corrections.every((c) => c.recycled && !c.gone && c.record_label === 'Northern Lights, March') && inBin.corrections.find((c) => c.topic === 'delete').met === true, inBin)
  await holdPermissions(db, manager, ['shows.manage'])
  const unnamed = JSON.stringify((await open(manager)).corrections)
  await holdPermissions(db, manager, ['shows.manage', 'shows.recycle'])
  check('what it was called is told only to whoever may open the recycling bin', unnamed.includes('A removed show') && !unnamed.includes('Northern Lights') && (await open(manager)).corrections.every((c) => c.record_label === 'Northern Lights, March'), unnamed)
  await q('delete from public.shows where id = $1', [OTHER_SHOW])
  await holdPermissions(db, manager, ['shows.manage'])
  check('nor is it told once the show is deleted for good', (await open(manager)).corrections.every((c) => c.gone && c.record_label === 'A removed show'))
  check('gone: the name is kept, and it can only be closed', (await open(admin)).corrections.every((c) => c.gone && c.record === null && c.record_label === 'Northern Lights, March') && await code(() => call(admin, 'answer_correction', gone.id, 'done', null)) === '22023'
    && (await call(admin, 'answer_correction', gone.id, 'declined', null)).status === 'declined' && (await call(admin, 'answer_correction', bin.id, 'done', null)).status === 'done')

  // Merges
  await clear()
  await send(ada, 'artist', TWIN, 'soundcloud', { value: 'https://soundcloud.com/northern-lights' }); await send(ben, 'artist', TWIN, 'duplicate', { id: ARTIST }); await send(ada, 'artist', ARTIST, 'duplicate', { id: TWIN })
  const preview = await call(admin, 'admin_artist_merge_preview', TWIN, ARTIST)
  const merged = await call(admin, 'admin_merge_artists', TWIN, ARTIST, preview.digest, '{}')
  const after = await open(admin, 'artist')
  check('merging artists moves the requests to the one that stays, and "is a duplicate" is met', merged.status === 'merged' && after.corrections.length === 2 && after.corrections.every((c) => c.record.id === ARTIST && c.met === (c.topic === 'duplicate')) && after.corrections.find((c) => c.topic === 'duplicate').requests.length === 2, after)
  await send(ada, 'venue', HALL, 'alias', { value: 'The Hall' }); await send(ben, 'venue', VENUE, 'duplicate', { id: HALL })
  await q("update public.venues set region = 'Massachusetts' where id = $1", [VENUE])
  const joined = await call(admin, 'merge_venues', HALL, VENUE, 0), places = (await open(admin, 'venue')).corrections
  check('and merging venues', joined.status === 'merged' && places.length === 2 && places.every((c) => c.record.id === VENUE) && places.find((c) => c.topic === 'duplicate').met, places)

  // Limits
  await clear()
  const extra = []
  for (let n = 0; n < 21; n++) { extra.push(id(200 + n)); await q("insert into public.artists (id, artist_name, is_active) values ($1, $2, false)", [id(200 + n), `Band ${n}`]) }
  const states = []
  for (const band of extra.slice(0, 11)) states.push((await send(ada, 'artist', band, 'apple_music', null, 'It is another band')).status)
  check('ten open requests, the eleventh waits', states.filter((s) => s === 'sent').length === 10 && states[10] === 'too_many_open', states)
  for (const c of await call(ada, 'my_corrections')) await call(ada, 'withdraw_correction', c.id)
  const later = []
  for (const band of extra.slice(10)) later.push((await send(ada, 'artist', band, 'apple_music', null, 'It is another band')).status)
  for (const c of (await call(ada, 'my_corrections')).filter((c) => c.state === 'open')) await call(ada, 'withdraw_correction', c.id)
  check('twenty in a day, however many were withdrawn', later.filter((s) => s === 'sent').length === 10 && (await send(ada, 'artist', ARTIST, 'spotify', null, 'x')).status === 'too_many_today' && (await send(ben, 'artist', ARTIST, 'spotify', null, 'x')).status === 'sent', later)

  // MIG-170: a long name with a space where the title is cut
  await clear()
  await q('update public.artists set artist_name = $2 where id = $1', [ARTIST, `${'N'.repeat(98)} Lights over the bay`])
  const [long, longer] = [await send(ben, 'artist', ARTIST, 'spotify', null, 'x'), await send(ben, 'artist', ARTIST, 'soundcloud', null, 'x')]
  const resolved = await failure(() => call(admin, 'answer_correction', long.id, 'done', null)), refusedToo = await failure(() => call(admin, 'answer_correction', longer.id, 'declined', 'No'))
  const titles = (await notes(ben)).map((n) => n.title).filter((title) => title.includes('NNN')).toSorted()
  check('a name that is cut at a space is resolved and declined like every other', !resolved && !refusedToo && same(titles, [`Correction declined: ${'N'.repeat(98)}`, `Correction resolved: ${'N'.repeat(98)}`]), [resolved?.message, refusedToo?.message, titles])
  await q("update public.artists set artist_name = 'Northern Lights' where id = $1", [ARTIST])

  // Accounts
  await clear()
  await send(ben, 'artist', ARTIST, 'spotify', null, 'Another band'); await send(ben, 'venue', VENUE, 'alias', { value: 'The Hall' })
  await send(second, 'artist', ARTIST, 'spotify', null, 'Mine')
  await q("insert into private.account_consolidations (id, canonical_user_id, secondary_sha256, ownership_basis, counts) values ($1, $2, repeat('a', 64), 'signed_in_to_both', '{}')", [id(500), second])
  await q('select private.join_corrections($1, $2, $3)', [id(500), second, ben])
  check('joining accounts carries the requests over, the same open one once', (await call(second, 'my_corrections')).length === 2 && (await call(ben, 'my_corrections')).length === 0 && (await one("select count(*)::int n from private.consolidation_archive where source = 'correction_requests'")).n === 2)
  await q('update private.correction_requests set requester = $1 where topic = $2', [ben, 'alias'])
  const plan = await call(admin, 'admin_member_removal_preview', ben)
  await call(admin, 'admin_remove_member', ben, plan.confirm_with, plan.digest)
  check('requests go with a removed account, and the plan names them', plan.also_removed.corrections === 1 && (await one('select count(*)::int n from private.correction_requests where requester = $1', [ben])).n === 0, plan.also_removed)
}
