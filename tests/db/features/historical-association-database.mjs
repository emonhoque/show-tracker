import { createHash } from 'node:crypto'
import { dbSession } from '../../helpers/database/db-session.mjs'
// MIG-063 (FT-0020, DR-352, DEC-526): historical records are associated independently of registration, by an open or used
// invitation for the account's verified address, or by an administrator; releases; audit; privileges. MIG-065 (SEC-041): an
// open invitation counts only for an account that proved the address; frozen and consolidated accounts; removal. Synthetic data only.
// PGlite is one session: two real sessions racing a claim, an association and Auth writes are covered by `npm run test:auth`.

const id = (n) => `63000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = id(0xad)
const sha = (s) => createHash('sha256').update(s).digest('hex')

export async function historicalAssociationChecks(db, ok) {
  const { q, one, member, server, failure } = dbSession(db, { headers: true })
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }

  const setMode = (mode) => db.query('update private.registration_policy set mode = $1', [mode])
  /** `token` is what the invitation link would carry; without it the link is one nobody in the test holds. */
  const invite = async (email, { expired = false, revoked = false, token } = {}) => (await one(
    `insert into public.invitations (email, token_hash, created_at, expires_at, revoked_at)
       values ($1, $2, ${expired ? "now() - interval '10 days'" : 'now()'}, ${expired ? "now() - interval '1 day'" : "now() + interval '7 days'"}, ${revoked ? 'now()' : 'null'}) returning id`,
    [email, sha(token ?? email + Math.random())])).id
  /** An Auth account as GoTrue writes it: the account first, then, for a provider, its identity, then the confirmation. */
  const register = async (n, email, { provider = 'email', confirmed = false, token, password = provider === 'email', name = `Member ${n}` } = {}) => {
    await db.query('insert into auth.users (id, email, encrypted_password, raw_app_meta_data, raw_user_meta_data) values ($1, $2, $3, $4, $5)',
      [id(n), email, password ? 'synthetic-hash' : '', JSON.stringify({ provider }), JSON.stringify({ display_name: name, ...(provider === 'email' ? {} : { email_verified: true }), ...(token ? { invite_token: token } : {}) })])
    if (provider !== 'email') {
      await db.query('insert into auth.identities (provider, provider_id, user_id, identity_data) values ($1, $2, $3, $4)',
        [provider, `${provider}-${n}`, id(n), JSON.stringify({ email, email_verified: true })])
    }
    if (confirmed) await confirm(n)
  }
  const confirm = (n) => db.query('update auth.users set email_confirmed_at = now() where id = $1', [id(n)])
  const claim = (n) => member(id(n), () => one('select public.claim_my_legacy_identities() r')).then((r) => r.r)

  const shows = []
  for (let i = 0; i < 4; i++) {
    shows.push((await one(`insert into public.shows (title, date_time, venue, time_local) values ($1, now() - interval '30 days', 'Venue', '20:00') returning id`, [`History Show ${i}`])).id)
  }
  const artist = (await one(`insert into public.artists (artist_name, spotify_id) values ('History Artist', 'spHistoryAAAAAAAAAAAAA') returning id`)).id
  /** A V1 identity with one row of each historical kind (two shows of attendance). */
  const identity = async (name, { showIndex = [0, 1] } = {}) => {
    const row = await one('insert into public.legacy_identities (legacy_name) values ($1) returning id', [name])
    for (const i of showIndex) await db.query(`insert into public.rsvps (show_id, name, status, updated_at) values ($1, $2, 'going', now() - interval '20 days')`, [shows[i], name])
    await db.query(`insert into public.show_costs (show_id, legacy_user_name, category, amount_minor, updated_at) values ($1, $2, 'ticket', 4200, now() - interval '20 days')`, [shows[0], name])
    await db.query(`insert into public.merch_items (legacy_user_name, artist_name, name, updated_at) values ($1, 'History Artist', 'Shirt', now() - interval '20 days')`, [name])
    await db.query(`insert into public.user_badges (legacy_user_name, badge_key) values ($1, 'first_show')`, [name])
    await db.query('insert into public.user_artists (legacy_user_name, artist_id) values ($1, $2)', [name, artist])
    return row.id
  }
  const map = (invitationId, identityId) => db.query('insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) values ($1, $2)', [invitationId, identityId])
  const owner = (identityId) => one('select user_id, claimed_at, claimed_via_invitation_id via from public.legacy_identities where id = $1', [identityId])
  const invitation = (invitationId) => one('select used_at, used_by, revoked_at from public.invitations where id = $1', [invitationId])
  const owned = async (n) => (await one(`select
      (select count(*) from public.rsvps where user_id = $1)::int rsvps,
      (select count(*) from public.show_costs where user_id = $1)::int costs,
      (select count(*) from public.merch_items where user_id = $1)::int merch,
      (select count(*) from public.user_badges where user_id = $1)::int badges,
      (select count(*) from public.user_artists where user_id = $1)::int artists`, [id(n)]))
  const events = () => q(`select e.actor_kind, e.actor_id, c.entity_id, c.entity_label, c.changes, c::text raw
      from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_type = 'member_history' order by c.id`)

  // The administrator registers through an invitation.
  const adminInvite = await invite('admin63@example.test')
  await db.query('update public.invitations set token_hash = $2 where id = $1', [adminInvite, sha('admin63')])
  await register(0xad, 'admin63@example.test', { confirmed: true, token: 'admin63', name: 'Ada Admin' })
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADMIN])

  // -- Open registration: an open invitation for the verified address ----------------------------------------------------
  await setMode('open')
  const openIdentity = await identity('Hist Open')
  const openInvite = await invite('open63@example.test', { token: 'open63' })
  await map(openInvite, openIdentity)

  await step('MIG-063: an unconfirmed address receives nothing, even with an open invitation and approval', async () => {
    await register(1, 'open63@example.test', { token: 'open63', name: 'Olive Open' })
    const o = await owner(openIdentity)
    const c = await claim(1)
    return (o.user_id === null && c.status === 'email_not_verified' && (await owned(1)).rsvps === 0) || JSON.stringify({ o, c })
  })
  await step('MIG-063: confirming the address associates the history, leaves the invitation unused and records it as the authority', async () => {
    await confirm(1)
    const o = await owner(openIdentity), i = await invitation(openInvite), has = await owned(1)
    return (o.user_id === id(1) && o.via === openInvite && i.used_at === null && i.used_by === null && i.revoked_at === null &&
      has.rsvps === 2 && has.costs === 1 && has.merch === 1 && has.badges === 1 && has.artists === 1) || JSON.stringify({ o, i, has })
  })
  await step('MIG-063: a claim at confirmation is audited as the system\'s, naming the identity and only a hash of the account', async () => {
    const [e] = (await events()).filter((row) => row.entity_id === openIdentity)
    return (e.actor_kind === 'system' && e.actor_id === null && e.entity_label === 'Hist Open' && e.changes.association.to === 'invitation' &&
      e.changes.account.to === sha(id(1)) && !e.raw.includes(id(1)) && !e.raw.includes('open63@') && !e.raw.includes('Olive')) || JSON.stringify(e)
  })
  await step('MIG-063: the sign-in claim afterwards changes nothing and writes no second audit record', async () => {
    const before = (await events()).length
    const c = await claim(1)
    return (c.status === 'ok' && c.identities_newly_claimed === 0 && c.identities_owned === 1 && (await events()).length === before) || JSON.stringify(c)
  })
  await step('MIG-063: a provider account, confirmed when it is created, receives the history after its profile exists', async () => {
    const identityId = await identity('Hist Google', { showIndex: [2] })
    const invitationId = await invite('google63@example.test')
    await map(invitationId, identityId)
    await register(2, 'google63@example.test', { provider: 'google', confirmed: true })
    const o = await owner(identityId), i = await invitation(invitationId)
    return (o.user_id === id(2) && i.used_at === null) || JSON.stringify({ o, i })
  })
  await step('MIG-063: an expired, revoked, unmapped or differently addressed invitation gives nothing', async () => {
    const results = {}
    for (const [n, label, options, email] of [[3, 'expired', { expired: true }, 'expired63@example.test'], [4, 'revoked', { revoked: true }, 'revoked63@example.test'], [5, 'other', {}, 'someone-else63@example.test']]) {
      const identityId = await identity(`Hist ${label}`, { showIndex: [] })
      await map(await invite(label === 'other' ? 'invited63@example.test' : email, options), identityId)
      await register(n, email, { provider: 'google', confirmed: true })
      await claim(n)
      results[label] = (await owner(identityId)).user_id
    }
    const unmapped = await identity('Hist unmapped', { showIndex: [] })
    await invite('unmapped63@example.test')
    await register(6, 'unmapped63@example.test', { provider: 'discord', confirmed: true })
    results.unmapped = (await owner(unmapped)).user_id
    return Object.values(results).every((v) => v === null) || JSON.stringify(results)
  })
  await step('MIG-063: an account without a profile receives nothing from an open invitation', async () => {
    const identityId = await identity('Hist profileless', { showIndex: [] })
    await map(await invite('noprofile63@example.test'), identityId)
    await db.exec('set session_replication_role = replica')
    await db.query(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'noprofile63@example.test', now())`, [id(7)])
    await db.exec('set session_replication_role = origin')
    await db.query('select private.apply_legacy_claims($1)', [id(7)])
    return (await owner(identityId)).user_id === null
  })

  // -- Late approvals and mode changes ------------------------------------------------------------------------------------
  await step('MIG-063: an approval saved after registration is applied by the server for the invitation, in any mode, with no sign-in', async () => {
    const results = []
    for (const [n, mode] of [[8, 'open'], [9, 'invite_only'], [10, 'closed']]) {
      await setMode('open')
      await register(n, `late${n}@example.test`, { provider: 'google', confirmed: true })
      await setMode(mode)
      const identityId = await identity(`Hist late ${mode}`, { showIndex: [] })
      const invitationId = await invite(`late${n}@example.test`)
      await map(invitationId, identityId)
      const r = await server(() => one('select public.admin_apply_invitation_claims($1) r', [invitationId]), { 'x-audit-actor': ADMIN })
      const [event] = (await events()).filter((row) => row.entity_id === identityId)
      results.push((await owner(identityId)).user_id === id(n) && r.r.user_id === id(n) && r.r.identities_newly_claimed === 1 && (await invitation(invitationId)).used_at === null && event.actor_id === ADMIN)
    }
    await setMode('open')
    return results.every(Boolean) || JSON.stringify(results)
  })
  await step('MIG-063: applying an invitation with no qualifying account, a revoked one, or an expired unused one does nothing', async () => {
    const answers = []
    for (const invitationId of [await invite('nobody63@example.test'), await invite('gone63@example.test', { revoked: true }), await invite('late63@example.test', { expired: true })]) {
      answers.push((await server(() => one('select public.admin_apply_invitation_claims($1) r', [invitationId]))).r.status)
    }
    return answers.every((status) => status === 'no_account') || JSON.stringify(answers)
  })
  await step('MIG-065: moving an account to an invited address and confirming it gives nothing, however the account signs in', async () => {
    const identityId = await identity('Hist moved', { showIndex: [] })
    await map(await invite('moved-to63@example.test', { token: 'moved63' }), identityId)
    await register(11, 'moved-from63@example.test', { provider: 'google', confirmed: true })
    await register(16, 'moved-mail63@example.test', { confirmed: true })
    const answers = []
    for (const [n, address] of [[11, 'moved-to63@example.test'], [16, 'moved-to63@example.test']]) {
      await db.query('update auth.users set email = $2 where id = $1', [id(n), address])
      answers.push(await claim(n))
      await db.query('update auth.users set email = $2 where id = $1', [id(n), `moved-away${n}@example.test`])
    }
    return ((await owner(identityId)).user_id === null && answers.every((c) => c.identities_newly_claimed === 0 && c.conflicting_identities.length === 0)) || JSON.stringify(answers)
  })
  await step('MIG-065: an account registered in open mode without the invitation link receives nothing when the address is confirmed', async () => {
    const identityId = await identity('Hist unsolicited', { showIndex: [] })
    const invitationId = await invite('victim63@example.test', { token: 'victim63' })
    await map(invitationId, identityId)
    await register(17, 'victim63@example.test', { name: 'Not Victor' })
    await confirm(17)
    const c = await claim(17)
    const admin = await server(() => one('select public.admin_apply_invitation_claims($1) r', [invitationId]), { 'x-audit-actor': ADMIN })
    return ((await owner(identityId)).user_id === null && c.identities_newly_claimed === 0 && admin.r.identities_newly_claimed === 0 && (await owned(17)).rsvps === 0) || JSON.stringify({ c, admin })
  })
  await step('MIG-065: a wrong token, or a provider account that also has a password, proves nothing', async () => {
    const results = {}
    for (const [n, label, options] of [[18, 'wrong token', { token: 'guessed' }], [19, 'password', { provider: 'google', password: true }]]) {
      const identityId = await identity(`Hist ${label}`, { showIndex: [] })
      const email = `proof${n}@example.test`
      await map(await invite(email, { token: `real${n}` }), identityId)
      await register(n, email, { ...options, confirmed: true })
      await claim(n)
      results[label] = (await owner(identityId)).user_id
    }
    return Object.values(results).every((v) => v === null) || JSON.stringify(results)
  })
  await step('MIG-065: a link regenerated after the account was created withdraws the proof the old one gave', async () => {
    const identityId = await identity('Hist regenerated', { showIndex: [] })
    const invitationId = await invite('regenerated63@example.test', { token: 'first63' })
    await map(invitationId, identityId)
    await register(25, 'regenerated63@example.test', { token: 'first63' })
    await db.query('update public.invitations set token_hash = $2 where id = $1', [invitationId, sha('second63')])
    await confirm(25)
    const c = await claim(25)
    return ((await owner(identityId)).user_id === null && c.identities_newly_claimed === 0) || JSON.stringify(c)
  })
  await step('MIG-065: the token is still never stored; only the fact that the account was created with it', async () => {
    const stored = (await one(`select count(*)::int n from auth.users where raw_user_meta_data ? 'invite_token'`)).n
    const proofs = await q('select user_id from private.invitation_proofs where user_id = any ($1) order by user_id', [[id(1), id(11), id(17), id(18)]])
    return (stored === 0 && proofs.map((row) => row.user_id).join() === id(1)) || JSON.stringify({ stored, proofs })
  })
  await step('MIG-065: confirming an address leaves the transaction\'s lock wait as it was', async () => {
    const identityId = await identity('Hist waits', { showIndex: [] })
    await map(await invite('waits63@example.test', { token: 'waits63' }), identityId)
    await register(22, 'waits63@example.test', { token: 'waits63' })
    await db.exec(`begin; set local lock_timeout = '7s'`)
    await confirm(22)
    const after = (await one(`select current_setting('lock_timeout') v`)).v
    await db.exec('commit')
    return (after === '7s' && (await owner(identityId)).user_id === id(22)) || after
  })
  await step('MIG-063: a used invitation still claims after it expires, and revoking an invitation later unclaims nothing', async () => {
    await setMode('invite_only')
    const identityId = await identity('Hist used', { showIndex: [] })
    const invitationId = await invite('used63@example.test')
    await db.query('update public.invitations set token_hash = $2 where id = $1', [invitationId, sha('used63')])
    await register(12, 'used63@example.test', { token: 'used63' })
    await db.query(`update public.invitations set created_at = now() - interval '20 days', token_issued_at = now() - interval '20 days', expires_at = now() - interval '1 day' where id = $1`, [invitationId])
    await map(invitationId, identityId)
    await confirm(12)
    const claimed = (await owner(identityId)).user_id
    await db.query('update public.invitations set revoked_at = now() where id = $1', [invitationId])
    await setMode('open')
    return (claimed === id(12) && (await owner(identityId)).user_id === id(12) && (await invitation(invitationId)).used_by === id(12)) || String(claimed)
  })

  // -- Existing activity and ownership -----------------------------------------------------------------------------------
  await step('MIG-063: the member\'s own answer for a show stays as it is and the historical one is left unattached', async () => {
    await register(13, 'active63@example.test', { provider: 'google', confirmed: true })
    await db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'maybe')`, [shows[0], id(13)])
    const own = await one('select id, status, updated_at from public.rsvps where user_id = $1', [id(13)])
    const identityId = await identity('Hist overlap')
    const invitationId = await invite('active63@example.test')
    await map(invitationId, identityId)
    const r = await server(() => one('select public.admin_apply_invitation_claims($1) r', [invitationId]))
    const kept = await one('select status, updated_at, name from public.rsvps where id = $1', [own.id])
    const unattached = (await one(`select count(*)::int n from public.rsvps where user_id is null and name = 'Hist overlap'`)).n
    return (kept.status === 'maybe' && kept.name === null && kept.updated_at.getTime() === own.updated_at.getTime() && r.r.attached.rsvps === 1 && r.r.unattached_duplicates >= 1 && unattached === 1) ||
      JSON.stringify({ kept, r: r.r, unattached })
  })
  await step('MIG-063: an identity another account holds is never reassigned', async () => {
    const invitationId = await invite('rival63@example.test')
    await map(invitationId, openIdentity)
    await register(14, 'rival63@example.test', { provider: 'google', confirmed: true })
    const c = await claim(14)
    return (c.conflicting_identities.includes('Hist Open') && (await owner(openIdentity)).user_id === id(1) && (await owned(14)).rsvps === 0) || JSON.stringify(c)
  })
  await step('MIG-063: a failure while claiming never fails the Auth write; the claim is left to the next sign-in', async () => {
    const identityId = await identity('Hist resilient', { showIndex: [] })
    await map(await invite('resilient63@example.test', { token: 'resilient63' }), identityId)
    await register(15, 'resilient63@example.test', { token: 'resilient63' })
    await db.exec(`create function public.test_refuse() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$;
      create trigger test_refuse before update on public.legacy_identities for each row execute function public.test_refuse()`)
    await confirm(15)
    const confirmed = (await one('select email_confirmed_at is not null c from auth.users where id = $1', [id(15)])).c
    const during = (await owner(identityId)).user_id
    await db.exec('drop trigger test_refuse on public.legacy_identities; drop function public.test_refuse()')
    await claim(15)
    return (confirmed && during === null && (await owner(identityId)).user_id === id(15)) || JSON.stringify({ confirmed, during })
  })

  // -- Administrator association by account ----------------------------------------------------------------------------------
  await register(20, 'existing63@example.test', { provider: 'google', confirmed: true, name: 'Elsie Existing' })
  await db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'not_going')`, [shows[0], id(20)])
  await db.query(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 999)`, [shows[3], id(20)])
  const byAdmin = await identity('Hist by admin')
  const preview = (ids, n = 20, actor = ADMIN) => member(actor, () => one('select public.admin_history_association_preview($1, $2) r', [id(n), ids])).then((r) => r.r)
  const associate = (ids, confirmText, digest, n = 20, actor = ADMIN) => member(actor, () => one('select public.admin_associate_history($1, $2, $3, $4) r', [id(n), ids, confirmText, digest])).then((r) => r.r)

  await step('MIG-063: only an administrator can preview, associate, read or release', async () => {
    const asMember = await Promise.resolve().then(async () => [
      await failure(() => preview([byAdmin], 20, id(13))),
      await failure(() => associate([byAdmin], 'elsie existing', 'x', 20, id(20))),
      await failure(() => member(id(20), () => q('select public.admin_member_history($1)', [id(20)]))),
      await failure(() => member(id(20), () => q('select public.admin_release_history($1, $2, $3)', [id(20), byAdmin, 'x']))),
      await failure(() => server(() => q('select public.admin_associate_history($1, $2, $3, $4)', [id(20), [byAdmin], 'x', 'x']))),
      await failure(() => member(ADMIN, () => q('select public.admin_apply_invitation_claims($1)', [openInvite]))),
    ])
    return (asMember.slice(0, 4).every((e) => e?.code === '42501') && asMember.slice(4).every((e) => /permission denied/.test(e?.message ?? '')) && (await owner(byAdmin)).user_id === null) ||
      JSON.stringify(asMember.map((e) => e?.message))
  })
  let plan
  await step('MIG-063: the preview counts what would attach and what stays the member\'s own, without amounts, and writes nothing', async () => {
    plan = await preview([byAdmin])
    return (plan.status === 'ok' && plan.blocked === null && plan.confirm_with === 'elsie existing' && plan.attach.rsvps === 1 && plan.attach.show_costs === 1 && plan.attach.merch_items === 1 &&
      plan.attach.user_badges === 1 && plan.attach.user_artists === 1 && plan.own_answers_kept === 1 && /^[0-9a-f]{64}$/.test(plan.digest) &&
      // Ids and the digest are random and would match a short number by chance.
      !/4200|999|amount/.test(JSON.stringify({ ...plan, digest: undefined, identities: plan.identities.map((i) => i.name) })) && (await owner(byAdmin)).user_id === null) || JSON.stringify(plan)
  })
  await step('MIG-063: a wrong confirmation or a stale preview changes nothing', async () => {
    const wrong = await failure(() => associate([byAdmin], 'someone else', plan.digest))
    await db.query(`insert into public.merch_items (legacy_user_name, artist_name, name) values ('Hist by admin', 'History Artist', 'Hat')`)
    const stale = await failure(() => associate([byAdmin], 'elsie existing', plan.digest))
    plan = await preview([byAdmin])
    return (wrong?.code === '22023' && stale?.code === 'PT409' && (await owner(byAdmin)).user_id === null) || JSON.stringify([wrong?.message, stale?.message])
  })
  await step('MIG-063: the association attaches the records, keeps the member\'s own, and is audited to the administrator', async () => {
    const r = await associate([byAdmin], ' Elsie Existing ', plan.digest)
    const o = await owner(byAdmin), has = await owned(20)
    const own = await one('select status from public.rsvps where user_id = $1 and show_id = $2', [id(20), shows[0]])
    const [e] = (await events()).filter((row) => row.entity_id === byAdmin)
    return (r.status === 'associated' && r.identities === 1 && o.user_id === id(20) && o.via === null && has.rsvps === 2 && has.costs === 2 && has.merch === 2 && own.status === 'not_going' &&
      e.actor_kind === 'member' && e.actor_id === ADMIN && e.changes.association.to === 'administrator' && !e.raw.includes(id(20))) || JSON.stringify({ r, o, has, own, e })
  })
  await step('MIG-063: repeating it, an identity held elsewhere, the administrator\'s own account and an unconfirmed address are all refused', async () => {
    const spare = await identity('Hist spare', { showIndex: [] })
    await register(21, 'unconfirmed63@example.test')
    const repeat = (await preview([byAdmin])).blocked
    const elsewhere = (await preview([openIdentity])).blocked
    const self = (await preview([spare], 0xad)).blocked
    const unconfirmed = (await preview([spare], 21)).status
    const nobody = (await preview([spare], 99)).status
    const forced = await failure(() => associate([openIdentity], 'elsie existing', (plan.digest)))
    const none = await failure(() => preview([]))
    const unknown = await failure(() => preview([id(98)]))
    return (repeat === 'already_associated' && elsewhere === 'claimed_by_another' && self === 'self' && unconfirmed === 'email_not_verified' && nobody === 'not_a_member' &&
      forced?.code === '23503' && none?.code === '22023' && unknown?.code === '22023' && (await owner(spare)).user_id === null) ||
      JSON.stringify({ repeat, elsewhere, self, unconfirmed, nobody, forced: forced?.message, none: none?.message })
  })

  // -- Status and release ------------------------------------------------------------------------------------------------------
  const history = (n) => member(ADMIN, () => one('select public.admin_member_history($1) r', [id(n)])).then((r) => r.r)
  const entry = async (n, identityId) => (await history(n)).identities.find((row) => row.id === identityId)
  const release = (n, identityId, digest) => member(ADMIN, () => one('select public.admin_release_history($1, $2, $3) r', [id(n), identityId, digest])).then((r) => r.r)

  await step('MIG-063: an administrator sees each held identity, its authority and counts, and whether it can be released', async () => {
    const row = await entry(20, byAdmin)
    const invited = await entry(1, openIdentity)
    return (row.authority === 'administrator' && invited.authority === 'invitation' && row.reconciled === false && row.blocker === null && row.records.rsvps === 1 && row.records.show_costs === 1 &&
      !/4200|amount/.test(JSON.stringify(row))) || JSON.stringify({ row, invited })
  })
  await step('MIG-063: release is refused once something was derived from the records or the member changed them', async () => {
    const seen = {}
    const at = async (label, change, undo) => { await db.query(change); seen[label] = (await entry(20, byAdmin)).blocker; await db.query(undo) }
    await at('reconciled', `insert into private.legacy_reconciliations (user_id, legacy_identity_id) values ('${id(20)}', '${byAdmin}')`, `delete from private.legacy_reconciliations where user_id = '${id(20)}'`)
    await at('awards', `insert into public.user_badges (user_id, badge_key, unlocked_at) values ('${id(20)}', 'ten_shows', now() + interval '1 second')`, `delete from public.user_badges where user_id = '${id(20)}' and badge_key = 'ten_shows'`)
    await at('member_details', `insert into public.show_ticket_status (show_id, user_id, status) values ('${shows[1]}', '${id(20)}', 'secured')`, `delete from public.show_ticket_status where user_id = '${id(20)}'`)
    const rowsBefore = await one(`select updated_at from public.rsvps where user_id = $1 and name = 'Hist by admin'`, [id(20)])
    await db.query(`update public.rsvps set updated_at = now() + interval '1 second' where user_id = $1 and name = 'Hist by admin'`, [id(20)])
    seen.changed = (await entry(20, byAdmin)).blocker
    const refused = await failure(() => release(20, byAdmin, 'anything'))
    await db.query(`update public.rsvps set updated_at = $2 where user_id = $1 and name = 'Hist by admin'`, [id(20), rowsBefore.updated_at])
    return (seen.reconciled === 'reconciled' && seen.awards === 'awards' && seen.member_details === 'member_details' && seen.changed === 'changed' && refused?.code === '23503' &&
      (await owner(byAdmin)).user_id === id(20) && (await entry(20, byAdmin)).blocker === null) || JSON.stringify({ seen, refused: refused?.message })
  })
  await step('MIG-063: release returns exactly those records to the unclaimed pool, keeps the member\'s own, and is audited', async () => {
    const before = await owned(20)
    const row = await entry(20, byAdmin)
    const stale = await failure(() => release(20, byAdmin, '0'.repeat(64)))
    const r = await release(20, byAdmin, row.digest)
    const after = await owned(20)
    const o = await owner(byAdmin)
    const e = (await events()).filter((each) => each.entity_id === byAdmin).at(-1)
    return (stale?.code === 'PT409' && r.status === 'released' && o.user_id === null && o.claimed_at === null && before.rsvps - after.rsvps === 1 && after.rsvps === 1 && after.costs === 1 && after.merch === 0 &&
      (await one(`select count(*)::int n from public.rsvps where user_id is null and name = 'Hist by admin'`)).n === 2 && e.changes.association.from === 'administrator' && e.changes.association.to === undefined) ||
      JSON.stringify({ r, before, after, o, e })
  })
  await step('MIG-063: a released identity is not re-attached by an invitation approval; an explicit association attaches it again', async () => {
    const row = await entry(1, openIdentity)
    await release(1, openIdentity, row.digest)
    const afterClaim = await claim(1)
    const still = (await owner(openIdentity)).user_id
    const again = await preview([openIdentity], 1)
    await associate([openIdentity], again.confirm_with, again.digest, 1)
    const blocks = (await one('select count(*)::int n from private.history_releases where user_id = $1', [id(1)])).n
    return (afterClaim.identities_newly_claimed === 0 && still === null && (await owner(openIdentity)).user_id === id(1) && blocks === 0) || JSON.stringify({ afterClaim, still, blocks })
  })

  // -- Removal and privileges -----------------------------------------------------------------------------------------------
  await step('MIG-063: Remove member still works for an account with associated and released identities', async () => {
    const p = (await member(ADMIN, () => one('select public.admin_member_removal_preview($1) r', [id(1)]))).r
    await member(ADMIN, () => q('select public.admin_remove_member($1, $2, $3)', [id(1), p.confirm_with, p.digest]))
    return (await owner(openIdentity)).user_id === null && (await one('select count(*)::int n from public.profiles where id = $1', [id(1)])).n === 0
  })
  await step('MIG-065: removing a member revokes the open invitations for their address, and nobody else\'s', async () => {
    const theirs = await invite('leaving63@example.test'), other = await invite('staying63@example.test')
    await register(23, 'leaving63@example.test', { provider: 'google', confirmed: true, name: 'Lee Leaving' })
    const p = (await member(ADMIN, () => one('select public.admin_member_removal_preview($1) r', [id(23)]))).r
    await member(ADMIN, () => q('select public.admin_remove_member($1, $2, $3)', [id(23), p.confirm_with, p.digest]))
    return ((await invitation(theirs)).revoked_at !== null && (await invitation(other)).revoked_at === null) || JSON.stringify([await invitation(theirs), await invitation(other)])
  })
  await step('MIG-065: a frozen account, and a consolidated duplicate even if unfrozen, is not a member and claims nothing', async () => {
    const identityId = await identity('Hist frozen', { showIndex: [] })
    const invitationId = await invite('frozen63@example.test')
    await register(24, 'frozen63@example.test', { provider: 'google', confirmed: true })
    await map(invitationId, identityId)
    const visible = () => member(id(24), () => one('select count(*)::int n from public.shows')).then((r) => r.n)
    const before = await visible()
    await db.query(`update auth.users set banned_until = now() + interval '1 day' where id = $1`, [id(24)])
    const frozen = { claim: await claim(24), sees: await visible() }
    await db.query('update auth.users set banned_until = null where id = $1', [id(24)])
    await db.query(`insert into private.account_consolidations (canonical_user_id, secondary_sha256, ownership_basis, counts) values ($1, $2, 'signed_in_to_both', '{}')`, [ADMIN, sha(id(24))])
    const retired = { claim: await claim(24), sees: await visible() }
    await db.query('delete from private.account_consolidations where secondary_sha256 = $1', [sha(id(24))])
    const restored = await claim(24)
    return (before > 0 && frozen.sees === 0 && retired.sees === 0 && frozen.claim.status === 'account_inactive' && retired.claim.status === 'account_inactive' &&
      restored.status === 'ok' && (await owner(identityId)).user_id === id(24)) || JSON.stringify({ before, frozen, retired, restored })
  })
  await step('MIG-063: the release table and the inner functions are granted to no API role', async () => {
    const grants = await q(`select grantee, privilege_type from information_schema.role_table_grants where table_schema = 'private' and table_name in ('history_releases', 'invitation_proofs') and grantee in ('anon','authenticated','service_role','PUBLIC')`)
    const inner = await q(`select p.proname, r.rolname from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
      where n.nspname = 'private' and p.proname in ('audit_history','attach_legacy_records','claim_history_on_verified_email','history_association_plan','history_release_blocker','history_identity_state',
        'account_is_active','record_invitation_proof','holds_invitation_proof','revoke_invitations_of_removed_member')
        and has_function_privilege(r.rolname, p.oid, 'execute')`)
    const api = await q(`select p.proname, string_agg(r.rolname, ',' order by r.rolname) roles from pg_proc p cross join (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
      where p.pronamespace = 'public'::regnamespace and p.proname in ('admin_apply_invitation_claims','admin_history_association_preview','admin_associate_history','admin_member_history','admin_release_history')
        and has_function_privilege(r.rolname, p.oid, 'execute') group by p.proname order by p.proname`)
    const expected = 'admin_apply_invitation_claims=service_role;admin_associate_history=authenticated;admin_history_association_preview=authenticated;admin_member_history=authenticated;admin_release_history=authenticated'
    return (grants.length === 0 && inner.length === 0 && api.map((r) => `${r.proname}=${r.roles}`).join(';') === expected) || JSON.stringify({ grants, inner, api })
  })
}
