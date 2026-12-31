import { dbSession } from '../../helpers/database/db-session.mjs'
// MAINT-12 achievements (MIG-040) on PostgreSQL, inside the canonical database suite: the award writer, the secret
// lifecycle, the notification claim, the backfill audit and the grants. All data is synthetic, and no secret name used
// here is a real definition. PGlite is a single session: the claim's lock against concurrent writers is checked by its
// definition here and exercised with two real sessions by the local real-Auth suite.

const ALEX = 'a4000000-0000-4000-8000-000000000001'
const BEA = 'a4000000-0000-4000-8000-000000000002'
const OUTSIDER = 'a4000000-0000-4000-8000-0000000000ff' // signed in, no profile

/** The rules on the table hold for everybody, its owner too. No API role writes it since MIG-176, so what they refuse is tried as the owner. */
const owner = (fn) => fn()

export async function badgeRedesignChecks(db, ok) {
  const { q, one, as, member, server, failure } = dbSession(db, { headers: true })
  /** The error a statement raises (rolled back), or null. */

  for (const [i, id] of [ALEX, BEA].entries()) {
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [`redesign${i}@example.test`, `redesign${i}`])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, `redesign${i}@example.test`, JSON.stringify({ invite_token: `redesign${i}`, display_name: ['Alex Redesign', 'Bea Redesign'][i] })])
  }

  const epoch = async () => server(async () => (await one('select public.read_badge_input_epoch() e')).e)
  const award = async (user, awards, at) => server(async () => (await one('select public.award_badges($1, $2, $3) r', [user, at ?? await epoch(), JSON.stringify(awards)])).r)
  const held = async (user) => (await q('select badge_key, scope_year from user_badges where user_id = $1 order by badge_key, scope_year', [user]))
    .map((r) => `${r.badge_key}${r.scope_year === null ? '' : `|${r.scope_year}`}`)
  const v1 = (achievedOn, origin = 'badges') => ({ v: 1, achievedOn, evidence: {}, rule: 1, origin })
  const claim = (user) => member(user, async () => (await one('select public.claim_badge_notifications() c')).c)

  // -- Registry ------------------------------------------------------------------------------------------------------
  const registry = await q('select key, status, lineage, scope from private.badge_registry()')
  const count = (status) => registry.filter((r) => r.status === status).length
  ok('the registry lists 64 active, 3 superseded and 7 retired keys; every retired key has no scope',
    [count('active'), count('superseded'), count('retired')].join() === '64,3,7' && new Set(registry.map((r) => r.key)).size === 74 &&
    registry.filter((r) => r.status === 'retired').every((r) => r.scope === null))
  ok('each superseded key shares its lineage with exactly one active key',
    registry.filter((r) => r.status === 'superseded').every((s) => registry.filter((r) => r.status === 'active' && r.lineage === s.lineage).length === 1))

  // -- Country achievements (MIG-103) --------------------------------------------------------------------------------
  const countryKeys = ['countries_2', 'countries_3', 'countries_4', 'countries_5']
  ok('the registry lists the four country tiers, active and lifetime, each its own lineage',
    countryKeys.every((key) => registry.some((r) => r.key === key && r.status === 'active' && r.lineage === key && r.scope === 'lifetime')))
  ok('the writer records a country tier once, another member sees it, and nobody but the server reads the registry',
    (await award(BEA, countryKeys.slice(0, 2).map((badge_key) => ({ badge_key, scope_year: null, metadata: v1('2026-01-02') })))) === true &&
    (await award(BEA, [{ badge_key: 'countries_2', scope_year: null }])) === true && (await held(BEA)).join() === 'countries_2,countries_3' &&
    (await member(ALEX, () => q('select badge_key from public.member_badges($1)', [BEA]))).map((r) => r.badge_key).sort().join() === 'countries_2,countries_3' &&
    (await failure(() => member(ALEX, () => q('select * from private.badge_registry()'))))?.code === '42501')
  await db.query("delete from user_badges where user_id = $1 and badge_key like 'countries\\_%'", [BEA])

  // -- Award writer --------------------------------------------------------------------------------------------------
  const stale = await epoch()
  await db.query("update venues set city = city where false") // a statement on venues bumps the epoch (MIG-040 trigger)
  ok('venues and groups are badge inputs: a statement on either moves the epoch', (await epoch()) !== stale)
  ok('a stale epoch writes nothing and returns false', (await award(ALEX, [{ badge_key: 'first_show', scope_year: null }], stale)) === false && (await held(ALEX)).length === 0)

  ok('retired, superseded and unknown keys are dropped silently, so an older application keeps working',
    (await award(ALEX, [
      { badge_key: 'merch_whale', scope_year: null }, { badge_key: 'back_to_back', scope_year: null },
      { badge_key: 'not_a_badge', scope_year: null }, { badge_key: 'first_show', scope_year: null, metadata: v1('2026-01-09') },
    ])) === true && JSON.stringify(await held(ALEX)) === '["first_show"]')

  const scopeErrors = await Promise.all([
    [{ badge_key: 'yearly_warrior', scope_year: null }], [{ badge_key: 'shows_5', scope_year: 2026 }], [{ badge_key: 'yearly_warrior', scope_year: 1800 }],
  ].map(async (awards) => (await failure(() => award(ALEX, awards)))?.code))
  ok('a wrong scope or an impossible year is refused (22023), whatever else the call holds', scopeErrors.every((c) => c === '22023'), scopeErrors.join())
  const shapeErrors = [
    await failure(() => award(ALEX, Array.from({ length: 1001 }, () => ({ badge_key: 'shows_5', scope_year: null })))),
    await failure(() => award(ALEX, ['shows_5'])),
    await failure(() => server(() => q('select public.award_badges($1, $2, $3)', [ALEX, 'x', '{}']))),
  ].map((e) => e?.code)
  ok('more than 1000 awards, a non-object element or a non-list is refused', shapeErrors.every((c) => c === '22023'), shapeErrors.join())
  ok('awards are for members only', (await failure(() => award(OUTSIDER, [{ badge_key: 'first_show', scope_year: null }])))?.code === '42501')

  await award(ALEX, [
    { badge_key: 'shows_5', scope_year: null, metadata: v1('2026-02-01') }, { badge_key: 'shows_10', scope_year: null, metadata: v1('2026-03-01') },
    { badge_key: 'yearly_warrior', scope_year: 2025, metadata: v1('2025-12-01') }, { badge_key: 'yearly_warrior', scope_year: 2026, metadata: v1('2026-12-01') },
  ])
  const stamps = await q("select distinct unlocked_at from user_badges where user_id = $1 and badge_key in ('shows_5', 'shows_10', 'yearly_warrior')", [ALEX])
  ok('one call dates all its rows with one recorded time; yearly editions are written per year', stamps.length === 1 &&
    JSON.stringify(await held(ALEX)) === '["first_show","shows_10","shows_5","yearly_warrior|2025","yearly_warrior|2026"]')

  // Conceptual editions: a superseded award, a duplicate in one call and a repeated call each leave one edition.
  await db.query("insert into user_badges(user_id, badge_key, scope_year, unlocked_at) values ($1, 'back_to_back', 2024, '2024-05-01T00:00:00Z')", [ALEX])
  await award(ALEX, [{ badge_key: 'back_to_back_v2', scope_year: 2024 }])
  ok('an edition held under a superseded key is not written again under its successor (mixed-version writers)',
    (await held(ALEX)).filter((k) => k.startsWith('back_to_back')).join() === 'back_to_back|2024')
  await award(BEA, [{ badge_key: 'night_owl', scope_year: 2026, metadata: v1('2026-04-01') }, { badge_key: 'night_owl', scope_year: 2026, metadata: v1('2026-04-02') }])
  const bea = await q("select metadata from user_badges where user_id = $1 and badge_key = 'night_owl'", [BEA])
  ok('a duplicate in one proposal is written once, the first in proposal order', bea.length === 1 && bea[0].metadata.achievedOn === '2026-04-01')
  const before = JSON.stringify(await q('select * from user_badges where user_id = $1 order by badge_key, scope_year', [BEA]))
  const at = await epoch()
  // Two evaluations that read the same inputs: the first to write moves the epoch (awards are inputs), so the other is
  // refused and evaluates again, and its retry finds the edition held. Neither rewrites the stored row.
  ok('two evaluations of the same inputs leave one edition: the second is fenced, its retry writes nothing',
    (await award(BEA, [{ badge_key: 'night_owl', scope_year: 2026, metadata: v1('2026-05-01') }], at)) === true &&
    (await award(BEA, [{ badge_key: 'night_owl', scope_year: 2026, metadata: v1('2026-06-01') }], at)) === false &&
    (await award(BEA, [{ badge_key: 'night_owl', scope_year: 2026, metadata: v1('2026-06-01') }])) === true &&
    JSON.stringify(await q('select * from user_badges where user_id = $1 order by badge_key, scope_year', [BEA])) === before)

  // -- Secret lifecycle ----------------------------------------------------------------------------------------------
  const define = (key, spotify = 'spRedesignAAAAAAAAAAAA', scope = 'lifetime') => owner(() => q(
    "insert into secret_badge_definitions (key, spotify_id, name, description, scope, first_awarded_at) values ($1, $2, 'Fixture Secret', 'Synthetic.', $3, now()) returning *",
    [key, spotify, scope]))
  const refusals = await Promise.all(['secret_merch_fixture', 'Secret_Fixture', 'secret_', 'secret_two__words'].map(async (key) => (await failure(() => define(key)))?.code))
  ok('a new key is secret_ and lowercase words, never a secret_merch_ key', refusals.every((c) => c === '22023'), refusals.join())
  await db.query("insert into user_badges(user_id, badge_key, unlocked_at) values ($1, 'secret_gone_fx', '2024-01-01T00:00:00Z'), ($1, 'secret_merch_twin_fx', '2024-01-01T00:00:00Z')", [ALEX])
  const reserved = [await failure(() => define('secret_gone_fx')), await failure(() => define('secret_twin_fx'))]
  ok('a key members already hold, directly or as its merch twin, cannot be reused for a new definition',
    reserved.every((e) => e?.code === '23505' && e.message === 'secret_key_reserved'), reserved.map((e) => e?.message).join())

  // A secret_merch_ definition cannot be made any more; databases from before MIG-040 may hold one, so it goes in past the trigger.
  await owner(() => db.exec("set session_replication_role = replica; insert into secret_badge_definitions (key, spotify_id, name, description, scope) values ('secret_merch_old_fx', 'spRedesignAAAAAAAAAAAA', 'Legacy', 'Synthetic.', 'lifetime'); set session_replication_role = default"))
  const collision = await failure(() => define('secret_old_fx'))
  ok('a key whose merch twin is an old definition is refused', collision?.code === '23505' && collision.message === 'secret_key_collision', collision?.message)
  await owner(() => db.exec("set session_replication_role = replica; delete from secret_badge_definitions where key = 'secret_merch_old_fx'; set session_replication_role = default"))

  const [fresh] = await define('secret_fresh_fx', 'spFreshAAAAAAAAAAAAAAA', 'year')
  ok('a new definition starts unawarded, whatever the caller sends', fresh.first_awarded_at === null && fresh.archived_at === null)
  await owner(() => q("update secret_badge_definitions set spotify_id = 'spFreshBBBBBBBBBBBBBBB', scope = 'lifetime' where key = 'secret_fresh_fx'"))
  ok('before its first award, artist and scope can change', (await one("select spotify_id, scope from secret_badge_definitions where key = 'secret_fresh_fx'")).scope === 'lifetime')

  await award(ALEX, [{ badge_key: 'secret_fresh_fx', scope_year: 2026 }]).catch(() => db.exec('rollback').catch(() => {}))
  ok('a secret award must match its definition scope', !(await held(ALEX)).includes('secret_fresh_fx|2026'))
  await award(ALEX, [{ badge_key: 'secret_fresh_fx', scope_year: null, metadata: v1('2026-07-01') }])
  const stamped = await one("select first_awarded_at, (select unlocked_at from user_badges where user_id = $1 and badge_key = 'secret_fresh_fx') awarded from secret_badge_definitions where key = 'secret_fresh_fx'", [ALEX])
  ok('the first award stamps the definition with its recorded time', stamped.first_awarded_at?.getTime() === stamped.awarded.getTime())

  const locked = [
    await failure(() => owner(() => q("update secret_badge_definitions set spotify_id = 'spFreshCCCCCCCCCCCCCCC' where key = 'secret_fresh_fx'"))),
    await failure(() => owner(() => q("update secret_badge_definitions set scope = 'year' where key = 'secret_fresh_fx'"))),
  ]
  ok('once awarded, artist and scope are locked (23514 secret_badge_locked)', locked.every((e) => e?.code === '23514' && e.message === 'secret_badge_locked'))
  await owner(() => q("update secret_badge_definitions set name = 'Renamed Fixture', description = 'Still synthetic.' where key = 'secret_fresh_fx'"))
  ok('name and description stay editable after the first award', (await one("select name from secret_badge_definitions where key = 'secret_fresh_fx'")).name === 'Renamed Fixture')
  const keyChange = await failure(() => owner(() => q("update secret_badge_definitions set key = 'secret_other_fx' where key = 'secret_fresh_fx'")))
  ok('a key never changes', keyChange?.code === '22023')
  const deleted = await failure(() => owner(() => q("delete from secret_badge_definitions where key = 'secret_fresh_fx'")))
  ok('an awarded definition cannot be deleted (23514 secret_badge_awarded)', deleted?.code === '23514' && deleted.message === 'secret_badge_awarded')

  await db.query("delete from user_badges where badge_key = 'secret_fresh_fx'")
  const afterRevoke = [
    await failure(() => owner(() => q("update secret_badge_definitions set spotify_id = 'spFreshDDDDDDDDDDDDDDD' where key = 'secret_fresh_fx'"))),
    await failure(() => owner(() => q("delete from secret_badge_definitions where key = 'secret_fresh_fx'"))),
    await failure(() => owner(() => q("update secret_badge_definitions set first_awarded_at = null where key = 'secret_fresh_fx'"))),
  ]
  ok('every award revoked: the definition stays locked for good and its first award date is permanent',
    afterRevoke[0]?.message === 'secret_badge_locked' && afterRevoke[1]?.message === 'secret_badge_awarded' && afterRevoke[2]?.code === '22023')

  // Archive: no new awards for the key or its twin; restore resumes them.
  await owner(() => q("update secret_badge_definitions set archived_at = now() where key = 'secret_fresh_fx'"))
  await award(ALEX, [{ badge_key: 'secret_fresh_fx', scope_year: null }, { badge_key: 'secret_merch_fresh_fx', scope_year: null }])
  ok('an archived definition is never awarded again, nor its merch twin, until restored',
    !(await held(ALEX)).some((k) => k.startsWith('secret_fresh_fx') || k.startsWith('secret_merch_fresh_fx')))
  await owner(() => q("update secret_badge_definitions set archived_at = null where key = 'secret_fresh_fx'"))
  await award(ALEX, [{ badge_key: 'secret_fresh_fx', scope_year: null, metadata: v1('2026-08-01') }, { badge_key: 'secret_merch_fresh_fx', scope_year: null, metadata: v1('2026-08-02') }])
  const restored = await held(ALEX)
  const twinYear = await failure(() => award(ALEX, [{ badge_key: 'secret_merch_fresh_fx', scope_year: 2026 }]))
  ok('restored: the key and its lifetime merch twin are awarded again; a yearly twin is refused',
    ['secret_fresh_fx', 'secret_merch_fresh_fx'].every((k) => restored.includes(k)) && twinYear?.code === '22023')

  const [unused] = await define('secret_unused_fx')
  await owner(() => q('delete from secret_badge_definitions where id = $1', [unused.id]))
  ok('a definition never awarded can be deleted', !(await one("select count(*)::int c from secret_badge_definitions where key = 'secret_unused_fx'")).c)

  const projected = await member(BEA, () => q('select badge_key, secret_kind, secret_name from public.member_badges($1) order by badge_key', [ALEX]))
  await owner(() => q("update secret_badge_definitions set archived_at = now() where key = 'secret_fresh_fx'"))
  const archivedProjection = await member(BEA, () => q('select badge_key, secret_kind, secret_name from public.member_badges($1) order by badge_key', [ALEX]))
  await owner(() => q("update secret_badge_definitions set archived_at = null where key = 'secret_fresh_fx'"))
  ok('other members see an earned secret and its twin, archived or not, and never a superseded, retired or orphan key',
    JSON.stringify(projected) === JSON.stringify(archivedProjection) &&
    projected.some((r) => r.badge_key === 'secret_fresh_fx' && r.secret_kind === 'artist' && r.secret_name === 'Renamed Fixture') &&
    projected.some((r) => r.badge_key === 'secret_merch_fresh_fx' && r.secret_kind === 'merch') &&
    projected.some((r) => r.badge_key === 'back_to_back') &&
    !projected.some((r) => ['secret_gone_fx', 'secret_merch_twin_fx', 'merch_whale'].includes(r.badge_key)), JSON.stringify(projected))

  // -- Notification claim (R-13) -------------------------------------------------------------------------------------
  ok('only members can claim: no profile is refused, anonymous has no access',
    (await failure(() => claim(OUTSIDER)))?.code === '42501' &&
    /permission denied/.test((await failure(() => as('anon', null, () => q('select public.claim_badge_notifications()'))))?.message ?? ''))

  // Alex: a historical row (no metadata) and earlier version 1 awards; a backfill row and a retired row are never news.
  await db.query("insert into user_badges(user_id, badge_key, scope_year, unlocked_at, metadata) values ($1, 'marathon', 2026, clock_timestamp(), $2), ($1, 'merch_big_spender', null, clock_timestamp(), $3)",
    [ALEX, JSON.stringify(v1('2026-09-01', 'backfill')), JSON.stringify(v1('2026-09-01'))])
  const first = await claim(ALEX)
  const firstKeys = first.items.map((i) => i.badge_key).sort()
  ok('a first claim delivers every unseen version 1 award, never history, a backfill or a retired key',
    JSON.stringify(firstKeys) === JSON.stringify(['first_show', 'secret_fresh_fx', 'secret_merch_fresh_fx', 'shows_10', 'shows_5', 'yearly_warrior', 'yearly_warrior']) &&
    first.items.find((i) => i.badge_key === 'secret_merch_fresh_fx').secret_kind === 'merch' &&
    first.items.find((i) => i.badge_key === 'first_show').achieved_on === '2026-01-09', JSON.stringify(firstKeys))
  const mark = await one('select badges_acknowledged_through t from member_preferences where user_id = $1', [ALEX])
  ok('the watermark moves to the newest delivered recorded time, set by the server',
    new Date(first.through).getTime() === mark.t.getTime() &&
    mark.t.getTime() === Math.max(...(await q("select unlocked_at from user_badges where user_id = $1 and metadata->>'v' = '1' and metadata->>'origin' <> 'backfill' and badge_key <> 'merch_big_spender'", [ALEX])).map((r) => r.unlocked_at.getTime())))
  ok('a second claim, from any tab or device, delivers nothing', (await claim(ALEX)).items.length === 0)
  await award(ALEX, [{ badge_key: 'doubleheader', scope_year: 2026, metadata: v1('2026-10-01') }])
  const later = await claim(ALEX)
  ok('an award after the claim is delivered by the next claim, and only it', JSON.stringify(later.items.map((i) => i.badge_key)) === '["doubleheader"]')
  ok('a claim never touches another member', (await claim(BEA)).items.map((i) => i.badge_key).join() === 'night_owl' &&
    (await one('select badges_acknowledged_through t from member_preferences where user_id = $1', [ALEX])).t.getTime() === new Date(later.through).getTime())
  // -- Reveals (MIG-106): an award waits for its reveal on the Badges page, whichever surface claimed it --------------------
  const waiting = async (user) => (await one('select badges_to_reveal w from member_preferences where user_id = $1', [user]))?.w
  const seen = (user, ids) => member(user, () => q('select public.complete_badge_reveals($1)', [ids]))
  const order = [...first.items, ...later.items].map((i) => `${i.badge_key}|${i.scope_year ?? ''}`)
  ok('every claim keeps what it delivered on the list, and returns the whole list oldest first',
    JSON.stringify(first.to_reveal) === JSON.stringify(order.slice(0, first.items.length)) && JSON.stringify(later.to_reveal) === JSON.stringify(order), JSON.stringify(later.to_reveal))
  ok('a claim with nothing new still returns what waits', JSON.stringify((await claim(ALEX)).to_reveal) === JSON.stringify(order))
  await seen(ALEX, [order[1], 'never_awarded|'])
  ok('a reveal that was seen leaves the list, the others keep their order, and an id that is not on it changes nothing',
    JSON.stringify((await claim(ALEX)).to_reveal) === JSON.stringify(order.filter((_, i) => i !== 1)))
  await seen(ALEX, [order[1]])
  await seen(ALEX, [])
  ok('seeing it twice, or nothing, is harmless', JSON.stringify(await waiting(ALEX)) === JSON.stringify(order.filter((_, i) => i !== 1)))
  ok('one member never shortens another\'s list, and only members can', JSON.stringify(await waiting(BEA)) === '["night_owl|2026"]' &&
    (await seen(BEA, order), JSON.stringify(await waiting(ALEX)) === JSON.stringify(order.filter((_, i) => i !== 1))) &&
    (await failure(() => seen(OUTSIDER, order)))?.code === '42501' &&
    /permission denied/.test((await failure(() => as('anon', null, () => q('select public.complete_badge_reveals($1)', [order]))))?.message ?? ''))
  ok('no member can write the list directly', /permission denied/.test((await failure(() => member(ALEX, () => q('update public.member_preferences set badges_to_reveal = $1', [['x|']]))))?.message ?? ''))
  await db.query("delete from user_badges where user_id = $1 and badge_key = 'doubleheader'", [ALEX])
  ok('an award that is gone (a correction, a revoked secret) is not revealed', !(await claim(ALEX)).to_reveal.some((id) => id.startsWith('doubleheader|')) &&
    !(await waiting(ALEX)).some((id) => id.startsWith('doubleheader|')))
  const fn = await one("select pg_get_functiondef('public.claim_badge_notifications()'::regprocedure) d, prosecdef s, proconfig c from pg_proc where oid = 'public.claim_badge_notifications()'::regprocedure")
  ok('the claim waits for award writers in flight (epoch FOR SHARE, writers hold it FOR UPDATE) and acts only for auth.uid()',
    /from private\.badge_input_epoch e where e\.singleton for share/.test(fn.d) && /auth\.uid\(\)/.test(fn.d) && fn.s && JSON.stringify(fn.c) === '["search_path=\\"\\""]' &&
    /from private\.badge_input_epoch where singleton for update/.test((await one("select pg_get_functiondef('public.award_badges(uuid,text,jsonb)'::regprocedure) d")).d))

  // -- Backfill audit and secret definition audit ----------------------------------------------------------------------
  const marked = async () => (await one('select coalesce(max(id), 0)::int m from private.audit_changes')).m
  let m = await marked()
  await server(() => q(`select public.record_badge_backfill('{"members": 2, "failures": 0, "awards": 5}')`))
  const backfill = await q('select entity_type, entity_label, operation, changes from private.audit_changes where id > $1', [m])
  ok('a backfill run records one counts-only audit change', backfill.length === 1 && backfill[0].entity_type === 'badge_backfill' &&
    JSON.stringify(backfill[0].changes) === JSON.stringify({ awards: { to: 5 }, members: { to: 2 }, failures: { to: 0 } }), JSON.stringify(backfill))
  const badSummaries = await Promise.all(['{"members": -1, "failures": 0, "awards": 0}', '{"members": 1}', '[]'].map(async (s) => (await failure(() => server(() => q('select public.record_badge_backfill($1)', [s]))))?.code))
  ok('a malformed or negative summary is refused; members cannot record one', badSummaries.every((c) => c === '22023') &&
    /permission denied/.test((await failure(() => member(ALEX, () => q(`select public.record_badge_backfill('{"members": 0, "failures": 0, "awards": 0}')`))))?.message ?? ''))

  m = await marked()
  await owner(() => q("insert into secret_badge_definitions (key, spotify_id, name, description, scope) values ('secret_audit_fx', 'spAuditAAAAAAAAAAAAAAA', 'Audit Fixture', 'Private words.', 'lifetime')"))
  await owner(() => q("update secret_badge_definitions set description = 'Other private words.', archived_at = '2026-12-01T00:00:00Z' where key = 'secret_audit_fx'"))
  await award(ALEX, [{ badge_key: 'secret_fresh_fx', scope_year: null }]) // already held: no definition change
  await owner(() => q("delete from secret_badge_definitions where key = 'secret_audit_fx'"))
  const audited = await q("select entity_type, operation, changes from private.audit_changes where id > $1 order by id", [m])
  ok('secret definitions are audited as secret_badge: description presence only, archive as a value, first award date never',
    audited.map((c) => c.operation).join() === 'created,updated,deleted' && audited.every((c) => c.entity_type === 'secret_badge') &&
    !JSON.stringify(audited).includes('private words') && !JSON.stringify(audited).includes('first_awarded_at') &&
    audited[1].changes.archived_at?.to !== undefined, JSON.stringify(audited))
  await owner(() => q("insert into secret_badge_definitions (key, spotify_id, name, description, scope) values ('secret_stamp_fx', 'spStampAAAAAAAAAAAAAAA', 'Stamp Fixture', 'Synthetic.', 'lifetime')"))
  m = await marked()
  await award(BEA, [{ badge_key: 'secret_stamp_fx', scope_year: null, metadata: v1('2026-11-01') }])
  ok('the first award stamps the definition without an audit change (the date is excluded from the log)',
    (await marked()) === m && (await one("select first_awarded_at from secret_badge_definitions where key = 'secret_stamp_fx'")).first_awarded_at !== null)

  // -- Grants ----------------------------------------------------------------------------------------------------------
  const columnGrants = await q(`select table_name || '.' || column_name || ' ' || privilege_type g from information_schema.column_privileges
    where grantee = 'service_role' and table_schema = 'public' and table_name in ('venues', 'show_series') order by 1`)
  ok('the evaluator and the notifications read the venue (name, place, time zone, picture, stamp) and group type, and only those columns besides the id',
    JSON.stringify(columnGrants.map((r) => r.g)) === JSON.stringify(['show_series.id SELECT', 'show_series.type SELECT', 'venues.city SELECT', 'venues.country SELECT', 'venues.id SELECT', 'venues.image_url SELECT', 'venues.name SELECT', 'venues.region SELECT', 'venues.stamp_design SELECT', 'venues.time_zone SELECT']), JSON.stringify(columnGrants))
  const executable = await q(`select p.oid::regprocedure::text f, r.role from pg_proc p, (values ('anon'), ('authenticated'), ('service_role')) r(role)
    where p.proname in ('badge_registry', 'artist_dependent_badge', 'secret_twin_key', 'secret_badge_lifecycle', 'stamp_secret_first_award',
      'allowed_awards', 'claim_badge_notifications', 'complete_badge_reveals', 'record_badge_backfill', 'award_badges')
      and has_function_privilege(r.role, p.oid, 'execute') order by 1, 2`)
  ok('only the claim and the list of reveals (members), the writer and the backfill record (server) are executable by request roles',
    JSON.stringify(executable.map((r) => `${r.f} ${r.role}`)) === JSON.stringify([
      'award_badges(uuid,text,jsonb) service_role', 'claim_badge_notifications() authenticated', 'complete_badge_reveals(text[]) authenticated', 'record_badge_backfill(jsonb) service_role',
    ]), JSON.stringify(executable))
}
