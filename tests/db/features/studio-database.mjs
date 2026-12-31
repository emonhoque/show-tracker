// Studio (V2.3.5): ticket stubs and dream festivals. What a member may keep, what a torn stub never loses, the switch beside the Journal's, and
// accounts that hold creations. Synthetic data only. PGlite is one session, so two saves together are not shown here.
import { SHOWN_SQL, SWITCH_SQL } from '../../helpers/database/features.mjs'
import { dbSession } from '../../helpers/database/db-session.mjs'
import { removeShowsPermanently } from '../../helpers/database/show-removal.mjs'

const id = (n) => `78000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = id(0xad), MIA = id(1), NOA = id(2), KAY = id(11), DEE = id(12)
const FACTS = { showName: 'One', day: '2026-01-02', venue: 'Hall', city: 'Example City', code: 'EXC', artists: ['Fen'], stamp: 3, no: 4, visit: 2, again: { artist: 'Fen', times: 2 }, posterUrl: null }
const STUB = { format: 1, design: 'club', color: 2, note: '', printed: ['#120b0e', '#fff1f1', '#ff5a6e', '#2c1b21'] }
const FESTIVAL = { format: 1, name: 'Small Hours', design: 'tide', color: 1, order: 'billing', days: 2, acts: [{ id: 1, artists: [{ name: 'Fen' }, { name: 'Umber' }], label: 'Sunrise Set', tier: 0, day: 0 }, { id: 2, artists: [{ name: '宇多田ヒカル', spotify: 'a'.repeat(22) }], tier: 2, day: 1 }] }

export async function studioChecks(db, ok) {
  const { q, one, as, member, failure } = dbSession(db)
  const step = async (title, fn) => {
    try { const r = await fn(); ok(title, r === true, r === true ? undefined : `not true: ${JSON.stringify(r) ?? String(r)}`) }
    catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e instanceof Error ? e.message : String(e)) }
  }
  await db.exec('create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade, created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp, not_after timestamptz)')
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, name] of [[ADMIN, 'Ada Admin'], [MIA, 'Mia Member'], [NOA, 'Noa Member'], [KAY, 'Kay Kept'], [DEE, 'Dee Double']]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, `${name.toLowerCase().replace(' ', '.')}@example.test`, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADMIN])
  const show = async (title, when) => (await one(`insert into public.shows (title, date_time, venue, time_local) values ($1, now() + $2::interval, 'Hall', '20:00') returning id`, [title, when])).id
  const [S1, S2, S3, FUTURE] = [await show('One', '-3 days'), await show('Two', '-5 days'), await show('Three', '-9 days'), await show('Later', '9 days')]
  for (const [user, s] of [[MIA, S1], [MIA, S2], [MIA, FUTURE], [NOA, S1], [ADMIN, S1], [KAY, S1], [DEE, S1], [DEE, S2]]) {
    await db.query(`insert into public.rsvps (show_id, user_id, name, status) values ($1, $2::uuid, 'n' || $2::text, 'going')`, [s, user])
  }
  let n = 1000
  const next = () => id(++n)
  const call = (user, fn, params, args) => member(user, async () => (await one(`select public.${fn}(${args ?? params.map((_, i) => `$${i + 1}`).join(', ')}) r`, params)).r)
  // The Journal is a part of Studio, so an administrator previews both.
  const previewed = (feature, preview) => (feature === 'journal' ? ['journal', 'studio'] : [feature]).map((f) => ({ feature: f, preview }))
  const shown = async (who, feature, preview = false) => {
    if (preview) await call(ADMIN, 'apply_feature_changes', [await revision(), JSON.stringify(previewed(feature, true))], '$1, $2::jsonb')
    const answer = (await member(who, () => one(SHOWN_SQL, [feature]))).r
    if (preview) await call(ADMIN, 'apply_feature_changes', [await revision(), JSON.stringify(previewed(feature, false))], '$1, $2::jsonb')
    return answer
  }
  const revision = async () => (await member(ADMIN, () => one("select public.admin_features() ->> 'revision' r"))).r
  const turn = async (who, feature, on) => (await member(who, () => one(SWITCH_SQL, [feature, on]))).r
  const tear = (user, stub, showId, { save = next(), facts = FACTS, document = STUB } = {}) => call(user, 'tear_studio_stub', [save, stub, showId, JSON.stringify(facts), JSON.stringify(document)], '$1, $2, $3, $4::jsonb, $5::jsonb')
  const write = (user, stub, base, note, save = next()) => call(user, 'note_studio_stub', [save, stub, base, note])
  const plan = (user, festival, base, document = FESTIVAL, save = next()) => call(user, 'save_studio_festival', [save, festival, base, JSON.stringify(document)], '$1, $2, $3, $4::jsonb')
  const row = (creation) => one('select * from public.studio_creations where id = $1', [creation])

  await step('Studio starts off, an administrator can try it; the Journal is a part of it, and turning one on does not turn on the other', async () => {
    const before = [await shown(MIA, 'studio', MIA === ADMIN), await shown(ADMIN, 'studio'), await shown(ADMIN, 'studio', ADMIN === ADMIN)].join()
    const refused = (await tear(MIA, next(), S1)).status, tried = next(), preview = (await tear(ADMIN, tried, S1)).status
    const denied = await failure(() => turn(MIA, 'studio', true))
    await turn(ADMIN, 'journal', true)
    const journalOnly = `${await shown(MIA, 'journal')},${await shown(MIA, 'studio')}`
    await turn(ADMIN, 'journal', false)
    const on = await turn(ADMIN, 'studio', true), again = await turn(ADMIN, 'studio', true)
    const studioOnly = `${await shown(MIA, 'journal')},${await shown(MIA, 'studio')}`
    const log = (await one(`select count(*)::int n, count(distinct entity_id)::int ids from private.audit_changes where entity_type = 'feature_setting' and entity_label in ('Studio', 'Journal cards') and changes ? 'audience'`))
    return (before === 'off,off,preview' && refused === 'off' && preview === 'saved' && denied?.code === '42501' && journalOnly === 'off,off' && studioOnly === 'off,on'
      && on.status === 'updated' && again.status === 'unchanged' && log.n === 3 && log.ids === 2) || JSON.stringify({ before, refused, preview, denied: denied?.message, journalOnly, studioOnly, on, again, log })
  })

  const TORN = next(), SAVE = next()
  await step('a ticket is torn once for a show the member went to; the same save is answered again and done once', async () => {
    const first = await tear(MIA, TORN, S1, { save: SAVE }), again = await tear(MIA, TORN, S1, { save: SAVE }), second = (await tear(MIA, next(), S1)).status
    const late = (await tear(MIA, next(), FUTURE)).status, elsewhere = (await tear(MIA, next(), S3)).status, taken = (await tear(NOA, TORN, S1)).status
    return (first.status === 'saved' && first.revision === 1 && JSON.stringify(first) === JSON.stringify(again) && second === 'exists' && late === 'not_attended' && elsewhere === 'not_attended' && taken === 'not_found')
      || JSON.stringify({ first, again, second, late, elsewhere, taken })
  })
  await step('a ticket is not torn for a show that is postponed or cancelled; one that was torn before stays as it is (MIG-152)', async () => {
    const off = async (s, status) => q('update public.shows set lifecycle_status = $2, lifecycle_changed_at = now() where id = $1', [s, status])
    const refused = []
    for (const status of ['cancelled', 'postponed']) { await off(S2, status); refused.push((await tear(MIA, next(), S2)).status) }
    const torn = await row(TORN)
    await off(S1, 'cancelled')
    const kept = await row(TORN), read = await member(MIA, () => q('select id from public.studio_creations where id = $1', [TORN]))
    await off(S1, null); await off(S2, null)
    const back = next(), again = (await tear(DEE, back, S2)).status
    await q('delete from public.studio_creations where id = $1', [back])
    return (refused.join() === 'not_attended,not_attended' && JSON.stringify(torn) === JSON.stringify(kept) && read.length === 1 && again === 'saved') || JSON.stringify({ refused, read, again })
  })
  await step('only the note of a stub can be written again; its show, count and design stay, whoever tries', async () => {
    const saved = await write(MIA, TORN, 1, 'Row C, seat 12'), stale = await write(MIA, TORN, 1, 'x'), foreign = (await write(NOA, TORN, 2, 'x')).status
    const noFestival = (await plan(MIA, TORN, 2)).status
    const tries = []
    for (const change of [`document = jsonb_set(document, '{design}', '"office"')`, `document = jsonb_set(document, '{color}', '1')`, `document = jsonb_set(document, '{printed,0}', '"#000000"')`, `facts = jsonb_set(facts, '{visit}', '9')`, `show_id = '${S2}'`, `kind = 'festival'`, 'created_at = now() - interval \'1 day\'']) {
      const e = await failure(() => db.query(`update public.studio_creations set ${change} where id = $1`, [TORN])); tries.push(e?.code === '22023' && /stays as it is/.test(e.message))
    }
    const { document, facts, revision } = await row(TORN)
    return (saved.revision === 2 && stale.status === 'revision' && stale.revision === 2 && stale.save === (await row(TORN)).last_save && foreign === 'not_found' && noFestival === 'not_found' && tries.every(Boolean)
      && JSON.stringify([document.design, document.color, document.note, facts.visit, revision]) === JSON.stringify(['club', 2, 'Row C, seat 12', 2, 2])) || JSON.stringify({ saved, stale, foreign, noFestival, tries, document, facts })
  })
  await step('a stub or a festival of another shape is refused, and the refusal repeats none of the words in it', async () => {
    const act = (more) => ({ ...FESTIVAL, acts: [{ id: 1, artists: [{ name: 'SECRET' }], tier: 0, day: 0, ...more }] })
    const documents = [{ ...STUB, barcode: 'SECRET' }, { ...STUB, note: 'SECRET'.repeat(11) }, { ...STUB, note: 'SECRET\nline' }, { ...STUB, color: 10 }, { ...STUB, color: 1.5 }, { ...STUB, design: 'SECRET' }, { ...STUB, format: 0 }, { ...STUB, printed: undefined }, { ...STUB, printed: null }, { ...STUB, printed: ['#000000'] }, { ...STUB, printed: ['SECRET', '#000000', '#000000', '#000000'] }, [], 'SECRET', null]
    const facts = [{ ...FACTS, price: 'SECRET' }, { ...FACTS, day: 'SECRET' }, { ...FACTS, visit: -1 }, { ...FACTS, no: 0 }, { ...FACTS, again: 'SECRET' }, { ...FACTS, again: { artist: 'SECRET', times: 1 } }, { ...FACTS, posterUrl: 5 }, { ...FACTS, artists: 'SECRET' }, { ...FACTS, showName: 'SECRET'.repeat(3000) }, (({ venue, ...rest }) => { void venue; return rest })(FACTS)]
    const festivals = [{ ...FESTIVAL, name: 'SECRET'.repeat(7) }, { ...FESTIVAL, days: 5 }, { ...FESTIVAL, order: 'SECRET' }, { ...FESTIVAL, venue: 'SECRET' }, ...['', ' ', 'SECRET'.repeat(11), 'SECRET\nline', 5, null, { name: 'SECRET' }].map((location) => ({ ...FESTIVAL, location })), ...['SECRET', '', 1, null].map((locationAt) => ({ ...FESTIVAL, locationAt })), act({ id: 0 }), act({ id: 121 }), act({ id: 'SECRET' }), act({ tier: 3 }), act({ day: 4 }), act({ artists: [{ name: ' ' }] }), act({ artists: [{ name: 'x'.repeat(61) }] }), act({ artists: [{ name: 'SECRET', artist: 7 }] }), act({ artists: [{ name: 'SECRET', show: 'SECRET' }] }), act({ artists: [] }), act({ artists: 'SECRET' }), act({ artists: ['SECRET'] }), act({ artists: undefined }), act({ artists: Array(9).fill({ name: 'SECRET' }) }),
      act({ label: ' ' }), act({ label: 'SECRET'.repeat(7) }), act({ label: 5 }), act({ label: 'SECRET\nline' }), act({ show: 'SECRET' }), act({ name: 'SECRET' }), { ...FESTIVAL, acts: ['SECRET'] }, { ...FESTIVAL, acts: Array.from({ length: 121 }, (_, i) => ({ id: Math.min(120, i + 1), artists: [{ name: `SECRET ${i}` }], tier: 2, day: 0 })) }, { ...FESTIVAL, acts: {} }]
    const runs = [...documents.map((document) => () => tear(MIA, next(), S2, { document })), ...facts.map((one) => () => tear(MIA, next(), S2, { facts: one })), ...festivals.map((document) => () => plan(MIA, next(), 0, document)), () => write(MIA, TORN, 2, 'SECRET'.repeat(11))]
    const wrong = []
    for (const [i, run] of runs.entries()) { const e = await failure(run); if (e?.code !== '22023' || !/cannot be saved as it is/.test(e.message) || /SECRET/.test(`${e.message}${e.detail}${e.hint}`)) wrong.push([i, e?.message ?? 'accepted']) }
    // And the table refuses the same without the functions.
    for (const [kind, document, f] of [['stub', { ...STUB, barcode: 'x' }, FACTS], ['stub', STUB, null], ['festival', FESTIVAL, FACTS], ['festival', STUB, null], ['poster', FESTIVAL, null]]) {
      const e = await failure(() => db.query('insert into public.studio_creations (id, user_id, kind, document, facts, last_save) values ($1, $2, $3, $4, $5, $1)', [next(), MIA, kind, JSON.stringify(document), f && JSON.stringify(f)]))
      if (e?.code !== '23514') wrong.push([kind, e?.message ?? 'accepted'])
    }
    return wrong.length === 0 || JSON.stringify(wrong)
  })

  const PLAN = next()
  await step('a festival is saved, changed and asked about; it names no show', async () => {
    const save = next(), first = await plan(MIA, PLAN, 0, FESTIVAL, save), again = await plan(MIA, PLAN, 0, FESTIVAL, save), second = await plan(MIA, PLAN, 1, { ...FESTIVAL, name: '' }), stale = (await plan(MIA, PLAN, 1)).status
    const gone = (await plan(MIA, next(), 3)).status, foreign = (await plan(NOA, PLAN, 2)).status, noStub = (await write(MIA, PLAN, 2, 'x')).status, { show_id, facts, document } = await row(PLAN)
    return (first.revision === 1 && again.revision === 1 && second.revision === 2 && stale === 'revision' && gone === 'not_found' && foreign === 'not_found' && noStub === 'not_found' && show_id === null && facts === null && document.name === '')
      || JSON.stringify({ first, again, second, stale, gone, foreign, noStub })
  })
  await step('a festival may say where it takes place, in up to 60 characters of the member’s own, at the top or the bottom of its poster', async () => {
    const f = next(), sent = [{ ...FESTIVAL, location: '宇'.repeat(60) }, { ...FESTIVAL, location: 'An old quarry', locationAt: 'bottom' }, { ...FESTIVAL, locationAt: 'top' }], got = []
    for (const [i, document] of sent.entries()) got.push([(await plan(MIA, f, i, document)).status, (await row(f)).document.location, (await row(f)).document.locationAt])
    await call(MIA, 'delete_studio_creation', [f, 3])
    return JSON.stringify(got) === JSON.stringify(sent.map(({ location, locationAt }) => ['saved', location, locationAt])) || JSON.stringify(got)
  })
  await step('one artist may fill the whole bill: 120 entries of one name are kept as they were sent, and 121 are refused', async () => {
    const acts = Array.from({ length: 121 }, (_, i) => ({ id: i + 1, artists: [{ name: 'Fen' }], tier: i % 3, day: i % 2 })), f = next(), sent = { ...FESTIVAL, acts: acts.slice(0, 120).reverse() }
    const saved = (await plan(MIA, f, 0, sent)).status, kept = (await row(f)).document.acts, more = (await failure(() => plan(MIA, next(), 0, { ...FESTIVAL, acts })))?.code
    await call(MIA, 'delete_studio_creation', [f, 1])
    return (saved === 'saved' && kept.length === 120 && kept.every((act, i) => act.id === sent.acts[i].id && act.artists[0].name === 'Fen' && act.tier === sent.acts[i].tier) && Boolean(more)) || JSON.stringify({ saved, kept: kept.length, more })
  })
  await step('50 festivals are the limit; the largest ones fit, and those there are can still be changed', async () => {
    const acts = Array.from({ length: 120 }, (_, i) => ({ id: i + 1, artists: [0, 1].map((n) => ({ name: `${i}.${n}`.padEnd(60, '宇'), artist: id(i), spotify: 'a'.repeat(22) })), label: '宇'.repeat(40), tier: 2, day: 3 })), kept = []
    for (let i = 0; i < 50; i++) { const f = next(), r = await plan(NOA, f, 0, i ? FESTIVAL : { ...FESTIVAL, acts }); if (r.status !== 'saved') return JSON.stringify([i, r]); kept.push(f) }
    const over = (await plan(NOA, next(), 0)).status, changed = (await plan(NOA, kept[3], 1)).status, stub = (await tear(NOA, next(), S1)).status
    await call(NOA, 'delete_studio_creation', [kept[0], 1])
    const room = (await plan(NOA, next(), 0)).status
    return (over === 'full' && changed === 'saved' && stub === 'saved' && room === 'saved') || JSON.stringify({ over, changed, stub, room })
  })
  await step('another member, an administrator, a visitor and the server role read nothing of it; nobody writes a row; no function is open to a visitor', async () => {
    const seen = []
    for (const [role, who] of [['authenticated', KAY], ['authenticated', ADMIN], ['anon', null], ['service_role', null]]) { let c = 0; const e = await failure(async () => { c = (await as(role, who, () => one('select count(*)::int n from public.studio_creations where user_id = $1', [MIA]))).n }); seen.push(e ? e.code : c) }
    const own = (await member(MIA, () => one('select count(*)::int n from public.studio_creations'))).n, writes = []
    for (const sql of ['update public.studio_creations set revision = 9', 'delete from public.studio_creations', `insert into public.studio_creations (id, user_id, kind, document, last_save) values (gen_random_uuid(), '${MIA}', 'festival', '{}', gen_random_uuid())`]) writes.push((await failure(() => member(MIA, () => db.query(sql))))?.code)
    const anon = []
    for (const sql of [`select public.delete_studio_creation('${TORN}', 2)`, `select public.save_studio_festival('${id(5)}', '${id(6)}', 0, '{}')`, `select public.tear_studio_stub('${id(5)}', '${id(6)}', '${S2}', '{}', '{}')`, `select public.note_studio_stub('${id(5)}', '${TORN}', 2, '')`]) anon.push((await failure(() => as('anon', null, () => db.query(sql))))?.code)
    return (seen.join() === '0,0,42501,42501' && own === 2 && writes.every((c) => c === '42501') && anon.every((c) => c === '42501')) || JSON.stringify({ seen, own, writes, anon })
  })
  await step('a stub stays when its show changes, when the member’s answer changes and when the show is deleted for good; only the link goes', async () => {
    const before = await row(TORN)
    await db.query(`update public.shows set title = 'Another name', venue = 'Elsewhere' where id = $1`, [S1])
    await db.query('delete from public.rsvps where show_id = $1 and user_id = $2', [S1, MIA])
    const extra = next(); await tear(MIA, extra, S2)
    await removeShowsPermanently(db, ADMIN, S2)
    const kept = await row(extra), after = await row(TORN), noted = (await write(MIA, extra, 1, 'still mine')).status
    return (JSON.stringify([after.facts, after.document, after.show_id]) === JSON.stringify([before.facts, before.document, S1]) && kept?.show_id === null && kept.facts.showName === 'One' && noted === 'saved') || JSON.stringify({ kept, after, noted })
  })
  await step('turned off again: nothing new and no change, but everything is still there, read and deleted by its member', async () => {
    await turn(ADMIN, 'studio', false)
    const refused = [(await plan(MIA, next(), 0)).status, (await plan(MIA, PLAN, 2)).status, (await write(MIA, TORN, 2, 'x')).status].join()
    const read = (await member(MIA, () => one('select count(*)::int n from public.studio_creations'))).n, stale = (await call(MIA, 'delete_studio_creation', [PLAN, 1])).status, gone = (await call(MIA, 'delete_studio_creation', [PLAN, 2])).status, twice = (await call(MIA, 'delete_studio_creation', [PLAN, 2])).status, foreign = (await call(KAY, 'delete_studio_creation', [TORN, 2])).status
    await turn(ADMIN, 'studio', true)
    return (refused === 'off,off,off' && read === 3 && stale === 'revision' && gone === 'deleted' && twice === 'not_found' && foreign === 'not_found') || JSON.stringify({ refused, read, stale, gone, twice, foreign })
  })

  await step('stubs and festivals are turned off each by itself: no change there, the other goes on, and what was made is read and deleted by its member', async () => {
    const [mine, other] = [next(), next()], says = async () => [(await plan(MIA, mine, 1)).status, (await write(MIA, TORN, 2, 'x')).status].join(), audience = async (feature, audience) => call(ADMIN, 'apply_feature_changes', [(await one('select private.features_revision() r')).r, JSON.stringify([{ feature, audience }])])
    await plan(MIA, mine, 0); await plan(MIA, other, 0)
    await audience('dream_festivals', 'nobody')
    const noFestivals = [(await plan(MIA, mine, 1)).status, (await plan(MIA, next(), 0)).status].join(), read = (await member(MIA, () => one("select count(*)::int n from public.studio_creations where kind = 'festival'"))).n, gone = (await call(MIA, 'delete_studio_creation', [other, 1])).status
    await audience('dream_festivals', 'everyone'); await audience('ticket_stubs', 'nobody')
    const noStubs = await says(), torn = (await tear(MIA, next(), S1)).status
    await audience('ticket_stubs', 'everyone')
    const left = (await call(MIA, 'delete_studio_creation', [mine, 2])).status
    return (noFestivals === 'off,off' && read === 2 && gone === 'deleted' && noStubs === 'saved,off' && ['off', 'not_attended'].includes(torn) && left === 'deleted') || JSON.stringify({ noFestivals, read, gone, noStubs, torn, left })
  })

  await step('joining two accounts keeps every stub and festival of both; the duplicate’s stub of the same show loses only its link', async () => {
    const [mine, theirs, fest] = [next(), next(), next()]
    await tear(KAY, mine, S1); await tear(DEE, theirs, S1, { document: { ...STUB, note: 'the other one' } }); await plan(DEE, fest, 0)
    for (const [user, name] of [[KAY, 'kept_studio'], [DEE, 'dup_studio']]) await member(user, () => one('select public.set_my_username($1)', [name]))
    await db.query(`update auth.users set banned_until = now() + interval '30 days' where id = $1`, [DEE])
    const preview = (await one('select private.preview_consolidation($1, $2) r', [KAY, DEE])).r
    await db.query('select private.consolidate_accounts($1, $2, $3, $4, $5, $6, false, false)', [KAY, DEE, ADMIN, 'signed_in_to_both', preview.digest, 'keep kept_studio retire dup_studio'])
    const rows = await q('select id, show_id, document from public.studio_creations where user_id = $1', [KAY]), left = (await one('select count(*)::int n from public.studio_creations where user_id = $1', [DEE])).n
    const of = (creation) => rows.find((r) => r.id === creation), archived = (await one(`select count(*)::int n from private.consolidation_archive where source = 'studio_creations'`)).n
    return (rows.length === 3 && of(mine).show_id === S1 && of(theirs).show_id === null && of(theirs).document.note === 'the other one' && of(fest) !== undefined && left === 0 && archived === 2) || JSON.stringify({ rows, left, archived })
  })
  await step('an account with a creation is not an unused account, and removing the member removes it', async () => {
    await db.query('delete from public.rsvps where user_id = $1', [NOA])
    const hold = (await one('select private.account_lifecycle_hold($1) r', [NOA])).r
    await member(NOA, () => one('select public.set_my_username($1)', ['noa_studio']))
    const { digest } = await call(ADMIN, 'admin_member_removal_preview', [NOA])
    await call(ADMIN, 'admin_remove_member', [NOA, 'noa_studio', digest])
    await db.query('delete from auth.users where id = $1', [NOA])
    const rows = (await one('select count(*)::int n from public.studio_creations where user_id = $1', [NOA])).n
    return (hold === 'member' && rows === 0) || JSON.stringify({ hold, rows })
  })
}
