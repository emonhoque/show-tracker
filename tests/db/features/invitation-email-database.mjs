import { createHash } from 'node:crypto'
import { dbSession } from '../../helpers/database/db-session.mjs'
// B-122 (MIG-061, DEC-466): invitation link regeneration, the email attempt log, its limits and its audit record. Synthetic
// data only. PGlite is one session: the transaction lock that serializes claims is checked by its effect on sequential calls;
// two real sessions racing a claim, a regeneration and a registration are covered by `npm run test:auth` (LR-B122-*).

const ADA = 'b1220000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'b1220000-0000-4000-8000-000000000001' // member, not an administrator
const NEW_USER = 'b1220000-0000-4000-8000-000000000002'
const sha = (s) => createHash('sha256').update(s).digest('hex')

export async function invitationEmailChecks(db, ok) {
  const { q, one, member, server, failure } = dbSession(db, { headers: true })
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { ok(title, false, e.stack ?? e.message) } }
  const asAdmin = (fn) => server(fn, { 'x-audit-actor': ADA })
  const invite = async (email, token, { created = 'now()', expires = "now() + interval '7 days'", note = null } = {}) =>
    (await one(`insert into public.invitations (email, token_hash, created_at, expires_at, note) values ($1, $2, ${created}, ${expires}, $3) returning id`, [email, sha(token), note])).id
  const inv = (id) => one('select * from public.invitations where id = $1', [id])
  const regenerate = (id, token, days = 7) => asAdmin(() => one('select public.regenerate_invitation_link($1, $2, $3) r', [id, sha(token), days])).then((r) => r.r)
  const claim = (id, issued, limit = 40, cooldown = 60) => asAdmin(() => one('select public.claim_invitation_email($1, $2, $3, $4) r', [id, issued, limit, cooldown])).then((r) => r.r)
  const finish = (sendId, status, failureCode = null, messageId = null) => asAdmin(() => one('select public.finish_invitation_email($1, $2, $3, $4) r', [sendId, status, failureCode, messageId])).then((r) => r.r)
  const state = (limit = 40) => asAdmin(() => one('select public.invitation_email_state($1) r', [limit])).then((r) => r.r)
  const age = (sql) => db.query(sql)

  // People: an administrator and a member, both registered through invitations.
  for (const [i, id] of [ADA, BEN].entries()) {
    await invite(`b122-${i}@example.test`, `b122-seed-${i}`)
    await db.query(`insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{"provider":"email"}', $3)`,
      [id, `b122-${i}@example.test`, JSON.stringify({ invite_token: `b122-seed-${i}`, display_name: ['Ada Admin', 'Ben Member'][i] })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])

  // -- The link issue time and the expiry window ----------------------------------------------------------------------
  const past = await invite('b122-past@example.test', 'past', { created: "now() - interval '40 days'", expires: "now() - interval '35 days'" })
  await step('MIG-061: a new invitation\'s link is issued at its creation time, including a row written with an explicit past creation time', async () => {
    const r = await inv(past)
    return r.token_issued_at.getTime() === r.created_at.getTime() || JSON.stringify(r)
  })
  await step('MIG-061: the expiry window is measured from the link issue time and still refuses more than 30 days', async () => {
    const e = await failure(() => invite('b122-long@example.test', 'long', { expires: "now() + interval '31 days'" }))
    return /invitations_expiry_window/.test(e?.message ?? '') || e?.message
  })
  await step('MIG-061: a link cannot be issued before the invitation was created', async () => {
    const e = await failure(() => db.query(`insert into public.invitations (email, token_hash, created_at, token_issued_at, expires_at) values ('b122-early@example.test', $1, now(), now() - interval '1 day', now() + interval '1 day')`, [sha('early')]))
    return /invitations_expiry_window/.test(e?.message ?? '') || e?.message
  })

  // -- Regeneration ------------------------------------------------------------------------------------------------------
  const pending = await invite('carol.b122@example.test', 'pending-1', { note: 'private admin note' })
  await db.query(`insert into public.legacy_identities (legacy_name) values ('B122 Legacy') on conflict do nothing`)
  await db.query(`insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) select $1, id from public.legacy_identities where legacy_name = 'B122 Legacy'`, [pending])

  await step('MIG-061: only an administrator named as the audited actor can regenerate; a member, an unnamed server call and anon are refused', async () => {
    const asMember = await failure(() => member(BEN, () => q('select public.regenerate_invitation_link($1, $2, 7)', [pending, sha('x')])))
    const unnamed = await failure(() => server(() => q('select public.regenerate_invitation_link($1, $2, 7)', [pending, sha('x')])))
    const nonAdmin = await failure(() => server(() => q('select public.regenerate_invitation_link($1, $2, 7)', [pending, sha('x')]), { 'x-audit-actor': BEN }))
    return (/permission denied/.test(asMember?.message ?? '') && /administrator/.test(unnamed?.message ?? '') && /administrator/.test(nonAdmin?.message ?? '')) ||
      JSON.stringify([asMember?.message, unnamed?.message, nonAdmin?.message])
  })
  await step('MIG-061: regeneration accepts only a SHA-256 hash and the approved validity periods (1, 3, 7, 14, 30 days)', async () => {
    const plain = await failure(() => asAdmin(() => q('select public.regenerate_invitation_link($1, $2, 7)', [pending, 'not-a-hash'])))
    const days = await failure(() => asAdmin(() => q('select public.regenerate_invitation_link($1, $2, 5)', [pending, sha('x')])))
    return (plain?.code === '22023' && days?.code === '22023') || JSON.stringify([plain?.message, days?.message])
  })

  const before = await inv(pending)
  const regenerated = await regenerate(pending, 'pending-2', 14)
  const afterRow = await inv(pending)
  await step('MIG-061: regeneration rotates the hash on the same invitation, restarts the window and keeps the note, the creator and the V1 mapping', async () => {
    const mappings = (await one('select count(*)::int n from public.invitation_legacy_identities where invitation_id = $1', [pending])).n
    const days = (afterRow.expires_at - afterRow.token_issued_at) / 86_400_000
    return (regenerated.ok === true && afterRow.id === before.id && afterRow.token_hash === sha('pending-2') && afterRow.token_hash !== before.token_hash &&
      afterRow.token_issued_at > before.token_issued_at && days === 14 && afterRow.note === 'private admin note' && afterRow.created_at.getTime() === before.created_at.getTime() &&
      mappings === 1) || JSON.stringify({ regenerated, afterRow, mappings })
  })
  await step('MIG-061: regeneration is audited as an invitation change with a masked address and no link or hash', async () => {
    const c = await one(`select c.entity_type, c.entity_label, c.operation, c.changes, e.actor_id, e.actor_is_admin, c::text raw
      from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_id = $1`, [pending])
    return (c.entity_type === 'invitation' && c.entity_label === 'c…@example.test' && c.operation === 'updated' && c.actor_id === ADA && c.actor_is_admin === true &&
      Object.keys(c.changes).sort().join() === 'expires_at,token_issued_at' && !c.raw.includes(sha('pending-2')) && !c.raw.includes(before.token_hash) &&
      !c.raw.includes('carol') && !c.raw.includes('private admin note')) || JSON.stringify(c)
  })
  await step('MIG-061: the previous link stops working at once and the new link registers', async () => {
    const old = await failure(() => db.query(`insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values ($1, 'carol.b122@example.test', '{"provider":"email"}', '{"invite_token":"pending-1"}')`, [NEW_USER]))
    await db.query(`insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values ($1, 'carol.b122@example.test', '{"provider":"email"}', '{"invite_token":"pending-2"}')`, [NEW_USER])
    const used = await inv(pending)
    return (old !== null && used.used_by === NEW_USER) || JSON.stringify({ old: old?.message, used })
  })
  await step('MIG-061: a used invitation cannot be regenerated, and nothing about it changes', async () => {
    const r = await regenerate(pending, 'pending-3')
    const row = await inv(pending)
    return (r.ok === false && r.reason === 'used' && row.token_hash === sha('pending-2')) || JSON.stringify(r)
  })

  const expired = await invite('b122-expired@example.test', 'expired-1', { created: "now() - interval '10 days'", expires: "now() - interval '3 days'" })
  await step('MIG-061: an expired invitation can be regenerated, which reopens it for the chosen period', async () => {
    const r = await regenerate(expired, 'expired-2', 1)
    const row = await inv(expired)
    return (r.ok === true && row.expires_at > new Date() && (row.expires_at - row.token_issued_at) / 86_400_000 === 1) || JSON.stringify({ r, row })
  })
  const revoked = await invite('b122-revoked@example.test', 'revoked-1')
  await db.query('update public.invitations set revoked_at = now() where id = $1', [revoked])
  await step('MIG-061: a revoked invitation cannot be regenerated, and an unknown one is reported as not found', async () => {
    const r = await regenerate(revoked, 'revoked-2')
    const missing = await regenerate('b1220000-0000-4000-8000-0000000000ff', 'missing')
    return (r.reason === 'revoked' && (await inv(revoked)).token_hash === sha('revoked-1') && missing.reason === 'not_found') || JSON.stringify({ r, missing })
  })

  // -- Email attempts ------------------------------------------------------------------------------------------------------
  const mail = await invite('b122-mail@example.test', 'mail-1')
  const issued = (await inv(mail)).token_issued_at
  const first = await claim(mail, issued)
  await step('MIG-061: the first claim of an invitation email succeeds and starts attempt 1', async () =>
    (first.ok === true && first.attempt === 1 && Number.isInteger(first.send_id) && first.remaining === 39) || JSON.stringify(first))
  await step('MIG-061: a second claim while the first is in flight is refused (no duplicate submission)', async () => {
    const r = await claim(mail, issued)
    return (r.ok === false && r.reason === 'in_progress') || JSON.stringify(r)
  })
  await step('MIG-061: regeneration is refused while an email of the current link is being sent', async () => {
    const r = await regenerate(mail, 'mail-x')
    return (r.ok === false && r.reason === 'in_progress' && (await inv(mail)).token_hash === sha('mail-1')) || JSON.stringify(r)
  })
  await step('MIG-061: the provider\'s acceptance is recorded once; a second result for the same attempt changes nothing', async () => {
    const a = await finish(first.send_id, 'submitted', null, 'msg_0001-abc')
    const b = await finish(first.send_id, 'failed', 'rejected', null)
    const row = await one('select status, failure, provider_message_id, finished_at from private.invitation_email_sends where id = $1', [first.send_id])
    return (a === true && b === false && row.status === 'submitted' && row.failure === null && row.provider_message_id === 'msg_0001-abc' && row.finished_at !== null) || JSON.stringify({ a, b, row })
  })
  await step('MIG-061: a result must be submitted, failed or unknown', async () => {
    const e = await failure(() => finish(first.send_id, 'delivered'))
    return e?.code === '22023' || e?.message
  })
  await step('MIG-061: the cooldown refuses another email of the same invitation within 60 seconds and says when to retry', async () => {
    const r = await claim(mail, issued)
    return (r.ok === false && r.reason === 'cooldown' && r.retry_after > 0 && r.retry_after <= 60) || JSON.stringify(r)
  })
  await step('MIG-061: the cooldown cannot be set below 60 seconds', async () => {
    const e = await failure(() => claim(mail, issued, 40, 10))
    return e?.code === '22023' || e?.message
  })
  await age(`update private.invitation_email_sends set requested_at = requested_at - interval '61 seconds', finished_at = finished_at - interval '61 seconds'`)
  await step('MIG-061: after the cooldown the same invitation can be emailed again, as attempt 2', async () => {
    const r = await claim(mail, issued)
    await finish(r.send_id, 'failed', 'rejected')
    return (r.ok === true && r.attempt === 2) || JSON.stringify(r)
  })
  await step('MIG-061: a claim for a link that was replaced is refused, so an email never carries a stale link', async () => {
    await age(`update private.invitation_email_sends set requested_at = requested_at - interval '61 seconds', finished_at = finished_at - interval '61 seconds'`)
    const r = await claim(mail, new Date(issued.getTime() - 1000))
    return (r.ok === false && r.reason === 'superseded') || JSON.stringify(r)
  })
  await step('MIG-061: used, revoked and expired invitations cannot be emailed', async () => {
    const used = await claim(pending, (await inv(pending)).token_issued_at)
    const rev = await claim(revoked, (await inv(revoked)).token_issued_at)
    const exp = await invite('b122-exp2@example.test', 'exp2', { created: "now() - interval '5 days'", expires: "now() - interval '1 day'" })
    const ex = await claim(exp, (await inv(exp)).token_issued_at)
    return (used.reason === 'used' && rev.reason === 'revoked' && ex.reason === 'expired') || JSON.stringify({ used, rev, ex })
  })
  await step('MIG-061: an attempt left in flight for over two minutes becomes unknown on the next claim and still counts', async () => {
    const other = await invite('b122-stale@example.test', 'stale-1')
    const otherIssued = (await inv(other)).token_issued_at
    const c = await claim(other, otherIssued)
    await age(`update private.invitation_email_sends set requested_at = now() - interval '3 minutes' where id = ${c.send_id}`)
    const shown = (await state()).latest.find((l) => l.invitation_id === other)
    const next = await claim(other, otherIssued)
    const row = await one('select status, failure from private.invitation_email_sends where id = $1', [c.send_id])
    return (shown.status === 'unknown' && next.ok === true && row.status === 'unknown' && row.failure === 'interrupted') || JSON.stringify({ shown, next, row })
  })
  await step('MIG-061: the daily limit counts sending, accepted and unknown attempts in the last 24 hours, but not definite failures', async () => {
    const s = await state(40)
    const counted = (await one(`select count(*)::int n from private.invitation_email_sends where status in ('sending','submitted','unknown') and requested_at > now() - interval '24 hours'`)).n
    return (s.allowance.used === counted && s.allowance.remaining === 40 - counted && s.allowance.next_slot_at === null) || JSON.stringify({ s: s.allowance, counted })
  })
  await step('MIG-061: at the daily limit a claim is refused and the allowance says when the next email can go', async () => {
    const limited = await invite('b122-limit@example.test', 'limit-1')
    const used = (await state()).allowance.used
    const r = await claim(limited, (await inv(limited)).token_issued_at, used)
    const s = await state(used)
    return (r.ok === false && r.reason === 'daily_limit' && s.allowance.remaining === 0 && s.allowance.next_slot_at !== null) || JSON.stringify({ r, s: s.allowance })
  })
  await step('MIG-061: attempts older than 24 hours no longer count', async () => {
    await age(`update private.invitation_email_sends set requested_at = requested_at - interval '25 hours', finished_at = finished_at - interval '25 hours'`)
    return (await state()).allowance.used === 0 || JSON.stringify((await state()).allowance)
  })
  await step('MIG-061: the latest attempt per invitation is listed, marked as no longer for the current link after a regeneration', async () => {
    await regenerate(mail, 'mail-2')
    const latest = (await state()).latest.find((l) => l.invitation_id === mail)
    return (latest.attempt === 2 && latest.status === 'failed' && latest.failure === 'rejected' && latest.current_link === false) || JSON.stringify(latest)
  })
  await step('MIG-061: the attempt log holds no address, link, hash or note', async () => {
    const cols = (await q(`select column_name from information_schema.columns where table_schema = 'private' and table_name = 'invitation_email_sends' order by ordinal_position`)).map((r) => r.column_name)
    return cols.join() === 'id,invitation_id,attempt,token_issued_at,requested_by,requested_at,status,failure,provider_message_id,finished_at' || cols.join()
  })

  // -- Privileges ---------------------------------------------------------------------------------------------------------
  await step('MIG-061: the attempt log is granted to no role, and the four functions only to the service role (SECURITY DEFINER, empty search_path)', async () => {
    const grants = (await one(`select count(*)::int n from information_schema.role_table_grants where table_schema = 'private' and table_name = 'invitation_email_sends'
      and grantee in ('anon','authenticated','service_role','PUBLIC')`)).n
    const fns = await q(`select p.proname, p.prosecdef, p.proconfig::text cfg,
        has_function_privilege('anon', p.oid, 'execute') a, has_function_privilege('authenticated', p.oid, 'execute') m, has_function_privilege('service_role', p.oid, 'execute') s
      from pg_proc p where p.proname in ('invitation_email_state','claim_invitation_email','finish_invitation_email','regenerate_invitation_link') order by 1`)
    return (grants === 0 && fns.length === 4 && fns.every((f) => f.prosecdef && f.cfg === '{"search_path=\\"\\""}' && !f.a && !f.m && f.s)) || JSON.stringify({ grants, fns })
  })
  await step('MIG-061: the private helpers are executable by no API role', async () => {
    const r = await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private'
      and p.proname in ('invitation_token_issued','invitation_email_counted','require_invitation_admin')
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))`)
    return r.length === 0 || JSON.stringify(r)
  })
}
