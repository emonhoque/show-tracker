'use server'

import { z } from 'zod'
import { appealListSchema, type AppealList } from '@/lib/accounts/appeals'
import { copyAccountRecordsSoon } from '@/lib/accounts/records.server'
import { sendAccountEmail } from '@/lib/accounts/send.server'
import { APPEAL_MAX, deletionDay } from '@/lib/accounts/status'
import { accountErrors } from '@/lib/accounts/words'
import type { AccountEmail } from '@/lib/email/accounts'
import { PAGE_NOT_NAMED, pageNames } from '@/lib/auth/page-member.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { createLinkOnlyClient } from '@/lib/supabase/link-session'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { couldNotCheck } from '@/lib/supabase/unchecked'

/*
 * What a full administrator decides about an account (V2.3.7). The database checks the role, the member and the last administrator inside each function and
 * writes the audit log; these actions carry the request and tell the member. An administrator never sees an address, a link or a password.
 */

export type AdminAccountOutcome = { ok: true; /** Whether the email to the member went out. */ emailed: boolean; /** What the administrator should know besides. */ note?: string } | { ok: false; error: string; stale?: boolean }

const memberId = z.uuid()
const reasonField = z.string().trim().min(1).max(300)
const refused = (error: string, stale = false): AdminAccountOutcome => ({ ok: false, error, ...(stale ? { stale: true } : {}) })

async function administrator() {
  if (isDemoMode()) return { error: 'Not available in the demo.' }
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return { error: couldNotCheck(supabase) ? accountErrors.later : accountErrors.signedOut }
  return await pageNames(user.id) ? { supabase, user } : { error: PAGE_NOT_NAMED }
}

function failure(error: { code?: string; hint?: string }): AdminAccountOutcome {
  if (error.code === '42501') return refused('Only full administrators can do this.')
  if (error.code === 'P0002') return refused('This member is no longer here. Reload the page.', true)
  if (error.hint === 'self') return refused('You can’t do this to your own account.')
  if (error.hint === 'administrator') return refused('Administrators can’t be suspended or deleted. Their role has to be removed first.', true)
  if (error.hint === 'confirmation') return refused('That doesn’t match. Check it and try again.')
  if (error.code === '22023') return refused('Give a reason of up to 300 characters.')
  console.error('[accounts] an administrator’s decision was refused:', error.code ?? 'unexpected')
  return refused(accountErrors.later)
}

/** Tells the member. The address is read here, for this one email, and never reaches the administrator. */
async function tell(userId: string, email: AccountEmail): Promise<boolean> {
  const admin = createSupabaseAdminClient()
  const [{ data: account }, { data: profile }] = await Promise.all([admin.auth.admin.getUserById(userId), admin.from('profiles').select('display_name').eq('id', userId).maybeSingle()])
  return account.user?.email ? sendAccountEmail({ email: account.user.email, name: profile?.display_name ?? null }, email) : false
}

const CHANGED = 'This changed in the meantime. Reload the page to see how it is now.'

export async function suspendMember(input: { userId: string; reason: string }): Promise<AdminAccountOutcome> {
  const parsed = z.strictObject({ userId: memberId, reason: reasonField }).safeParse(input)
  if (!parsed.success) return refused('Give a reason of up to 300 characters.')
  const caller = await administrator()
  if ('error' in caller) return refused(caller.error!)
  const { data, error } = await caller.supabase.rpc('admin_suspend_account', { p_user: parsed.data.userId, p_reason: parsed.data.reason })
  if (error) return failure(error)
  if (data?.status !== 'suspended') return refused(CHANGED, true)
  copyAccountRecordsSoon()
  return { ok: true, emailed: await tell(parsed.data.userId, { kind: 'suspended', held: data.deletion_held === true }) }
}

export async function liftSuspension(userId: string): Promise<AdminAccountOutcome> {
  const id = memberId.safeParse(userId)
  const caller = await administrator()
  if (!id.success || 'error' in caller) return refused('error' in caller ? caller.error! : accountErrors.later)
  const { data, error } = await caller.supabase.rpc('admin_lift_suspension', { p_user: id.data })
  if (error) return failure(error)
  if (data?.status !== 'lifted') return refused(CHANGED, true)
  copyAccountRecordsSoon()
  // The day a planned deletion has now. None while it is still on hold: the email that names the day comes when it goes ahead.
  const day = data.due_at && data.held !== true ? deletionDay(String(data.due_at)) : null
  const locked = data.locked === true, stays = 'The account was locked before and stays locked'
  // Locked by hand before the suspension: they still cannot sign in, so they are not told that they can. Only a new day is news for them.
  if (locked && !day) return { ok: true, emailed: true, note: `${stays}, so no email was sent.` }
  const emailed = await tell(id.data, { kind: 'lifted', locked, deletion: data.due_at ? { due: String(data.due_at), byMember: data.by_member === true, held: data.held === true } : null })
  return { ok: true, emailed, ...(day && { note: `${locked ? `${stays}. It` : 'Their account'} will be deleted on ${day}.` }) }
}

export async function scheduleMemberDeletion(input: { userId: string; confirm: string; reason: string }): Promise<AdminAccountOutcome> {
  const parsed = z.strictObject({ userId: memberId, confirm: z.string().trim().min(1).max(80), reason: reasonField }).safeParse(input)
  if (!parsed.success) return refused('Give a reason and type the name to confirm.')
  const caller = await administrator()
  if ('error' in caller) return refused(caller.error!)
  const { data, error } = await caller.supabase.rpc('admin_plan_deletion', { p_user: parsed.data.userId, p_confirm: parsed.data.confirm, p_reason: parsed.data.reason })
  if (error) return failure(error)
  if (data?.status === 'off') return refused(accountErrors.off)
  if (data?.status !== 'planned') return refused(CHANGED, true)
  copyAccountRecordsSoon()
  return { ok: true, emailed: await tell(parsed.data.userId, { kind: 'planned', due: String(data.due_at), byMember: false }) }
}

export async function stopMemberDeletion(userId: string): Promise<AdminAccountOutcome> {
  const id = memberId.safeParse(userId)
  const caller = await administrator()
  if (!id.success || 'error' in caller) return refused('error' in caller ? caller.error! : accountErrors.later)
  const { data, error } = await caller.supabase.rpc('admin_stop_deletion', { p_user: id.data })
  if (error) return failure(error)
  if (data?.status === 'by_member') return refused('This member asked for it themselves. Only they can stop it.', true)
  if (data?.status !== 'stopped') return refused(CHANGED, true)
  copyAccountRecordsSoon()
  return { ok: true, emailed: await tell(id.data, { kind: 'stopped' }) }
}

/** The member planned it, cannot sign in, and asked for it to be stopped. What keeps them out stays. `reason`: how the administrator checked that it was them. */
export async function stopDeletionForMember(input: { userId: string; reason: string }): Promise<AdminAccountOutcome> {
  const parsed = z.strictObject({ userId: memberId, reason: reasonField }).safeParse(input)
  if (!parsed.success) return refused('Say in up to 300 characters how you checked that it was them.')
  const caller = await administrator()
  if ('error' in caller) return refused(caller.error!)
  const { data, error } = await caller.supabase.rpc('admin_stop_deletion_for_member', { p_user: parsed.data.userId, p_reason: parsed.data.reason })
  if (error) return failure(error)
  if (data?.status === 'can_sign_in') return refused('This member can sign in, so only they can stop it.', true)
  if (data?.status !== 'stopped') return refused(CHANGED, true)
  copyAccountRecordsSoon()
  return { ok: true, emailed: await tell(parsed.data.userId, { kind: 'stopped_for_member', suspended: data.suspended === true }) }
}

/** A deletion that is on hold goes ahead, at the earliest a week from now. */
export async function releaseMemberDeletion(userId: string): Promise<AdminAccountOutcome> {
  const id = memberId.safeParse(userId)
  const caller = await administrator()
  if (!id.success || 'error' in caller) return refused('error' in caller ? caller.error! : accountErrors.later)
  const { data, error } = await caller.supabase.rpc('admin_release_deletion', { p_user: id.data })
  if (error) return failure(error)
  if (data?.status === 'appeal') return refused('This member has appealed. Answer the appeal first.', true)
  if (data?.status !== 'released') return refused(CHANGED, true)
  copyAccountRecordsSoon()
  return { ok: true, emailed: await tell(id.data, { kind: 'released', due: String(data.due_at), byMember: data.by_member === true, suspended: data.suspended === true, locked: data.locked === true }) }
}

/** The usual reset email, as if the member had asked for it on the sign-in page. Nothing about it comes back here but whether Auth took the request. */
export async function sendPasswordReset(userId: string): Promise<AdminAccountOutcome> {
  const id = memberId.safeParse(userId)
  const caller = await administrator()
  if (!id.success || 'error' in caller) return refused('error' in caller ? caller.error! : accountErrors.later)
  const { data, error } = await caller.supabase.rpc('admin_note_password_reset', { p_user: id.data })
  if (error) return failure(error)
  if (data === 'wait') return refused('This member has been sent 3 of these emails in the last day. Try again tomorrow.')
  if (data === 'suspended') return refused('This account is suspended. Lift the suspension first.', true)
  if (data !== 'ok') return refused('This member is no longer here. Reload the page.', true)
  const { data: account } = await createSupabaseAdminClient().auth.admin.getUserById(id.data)
  if (!account.user?.email) return refused(accountErrors.later)
  const sent = await createLinkOnlyClient().auth.resetPasswordForEmail(account.user.email)
  if (sent.error) return refused(sent.error.status === 429 ? 'An email was sent a moment ago. Wait a minute, then try again.' : accountErrors.notSent)
  return { ok: true, emailed: true }
}

export async function readAppeals(state: 'open' | 'answered'): Promise<AppealList | null> {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return null
  const { data, error } = await supabase.rpc('admin_appeals', { p_state: state === 'answered' ? 'answered' : 'open' })
  return error ? null : appealListSchema.safeParse(data).data ?? null
}

export async function answerAppeal(input: { id: string; state: 'resolved' | 'declined'; answer: string }): Promise<AdminAccountOutcome> {
  const parsed = z.strictObject({ id: z.uuid(), state: z.enum(['resolved', 'declined']), answer: z.string().trim().min(1).max(APPEAL_MAX) }).safeParse(input)
  if (!parsed.success) return refused(`Write an answer of up to ${APPEAL_MAX} characters.`)
  const caller = await administrator()
  if ('error' in caller) return refused(caller.error!)
  const { id, state, answer } = parsed.data
  const { data, error } = await caller.supabase.rpc('admin_answer_appeal', { p_id: id, p_state: state, p_answer: answer })
  if (error) return failure(error)
  if (data?.status === 'answered') return refused('Another administrator has already answered this appeal.', true)
  if (data?.status !== 'answered_now') return refused(CHANGED, true)
  copyAccountRecordsSoon()
  return { ok: true, emailed: await tell(String(data.user_id), { kind: 'answered', state, answer, about: data.about, due: data.due_at ?? null, held: data.held === true }) }
}

const feedbackSchema = z.array(z.object({ id: z.uuid(), feedback: z.string() }))
export type DeletionFeedback = z.infer<typeof feedbackSchema>

/** What members wrote when they left, by month and without who. */
export async function readDeletionFeedback(): Promise<DeletionFeedback> {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return []
  const { data } = await supabase.rpc('admin_deletion_feedback')
  return feedbackSchema.catch([]).parse(data ?? [])
}
