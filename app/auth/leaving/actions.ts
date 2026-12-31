'use server'

import { z } from 'zod'
import { accountHolder } from '@/lib/accounts/holder.server'
import { accountCodeField, codeHash, newAccountCode } from '@/lib/accounts/codes.server'
import { answerOf, memberChangingAccount } from '@/lib/accounts/member.server'
import { copyAccountRecordsSoon } from '@/lib/accounts/records.server'
import { sendAccountEmail } from '@/lib/accounts/send.server'
import { APPEAL_MAX, FEEDBACK_MAX } from '@/lib/accounts/status'
import { accountErrors, accountRefusal, type AccountOutcome } from '@/lib/accounts/words'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

/*
 * Deleting one's own account (V2.3.7): a code to the account's address, then 14 days in which the member can come back. The database plans it, ends the
 * other sessions and hides the member; the scheduled job deletes the data when the time is over (lib/accounts/job.server.ts).
 */

export async function sendDeletionCode(): Promise<AccountOutcome<{ email: string }>> {
  const member = await memberChangingAccount()
  if (!member.user) return { ok: false, error: member.error }
  const code = newAccountCode()
  const answer = answerOf(await createSupabaseAdminClient({ auditActorId: member.user.id })
    .rpc('request_deletion_code', { p_user: member.user.id, p_session: member.session, p_code_sha256: codeHash(member.user.id, 'delete', code) }))
  if (answer.status !== 'sent') return { ok: false, error: accountRefusal(answer.status, answer.seconds) }
  const email = String(answer.email)
  return await sendAccountEmail({ email, name: answer.name as string | null }, { kind: 'delete_code', code }) ? { ok: true, email } : { ok: false, error: accountErrors.notSent }
}

export async function scheduleDeletion(input: { code: string; feedback: string }): Promise<AccountOutcome> {
  const parsed = z.strictObject({ code: accountCodeField, feedback: z.string().trim().max(FEEDBACK_MAX) }).safeParse(input)
  if (!parsed.success) return { ok: false, error: accountErrors.code }
  const member = await memberChangingAccount()
  if (!member.user) return { ok: false, error: member.error }
  const answer = answerOf(await createSupabaseAdminClient({ auditActorId: member.user.id }).rpc('plan_own_deletion',
    { p_user: member.user.id, p_session: member.session, p_code_sha256: codeHash(member.user.id, 'delete', parsed.data.code), p_feedback: parsed.data.feedback || null }))
  if (answer.status !== 'planned') return { ok: false, error: accountRefusal(answer.status) }
  copyAccountRecordsSoon()
  // The token says from now on what the account is. Without a new one the next request finds out by itself.
  await member.supabase.auth.refreshSession().catch(() => undefined)
  if (answer.new) await sendAccountEmail({ email: String(answer.email), name: answer.name as string | null }, { kind: 'planned', due: String(answer.due_at), byMember: true })
  return { ok: true }
}

const forMember = z.uuid()

/** `member`: whom the page was made for. Another member may be signed in on this device by now. */
export async function keepMyAccount(member: string): Promise<AccountOutcome> {
  const holder = await accountHolder()
  if (!holder.user || holder.user.id !== forMember.safeParse(member).data) return { ok: false, error: holder.user === null && holder.unavailable ? accountErrors.later : accountErrors.signedOut }
  const answer = answerOf(await holder.supabase.rpc('keep_my_account'))
  if (answer.status === 'administrator') return { ok: false, error: 'An administrator decided this. Only an administrator can stop it.' }
  if (answer.status === 'gone') return { ok: false, error: accountErrors.gone }
  if (answer.status !== 'kept') return { ok: false, error: accountErrors.later }
  copyAccountRecordsSoon()
  await holder.supabase.auth.refreshSession().catch(() => undefined)
  if (holder.leaving && holder.user.email) await sendAccountEmail({ email: holder.user.email, name: null }, { kind: 'kept' })
  return { ok: true }
}

export async function appealMyDeletion(member: string, message: string): Promise<AccountOutcome> {
  const text = z.string().trim().min(1).max(APPEAL_MAX).safeParse(message)
  if (!text.success) return { ok: false, error: `Write your appeal in up to ${APPEAL_MAX} characters.` }
  const holder = await accountHolder()
  if (!holder.user || holder.user.id !== forMember.safeParse(member).data) return { ok: false, error: holder.user === null && holder.unavailable ? accountErrors.later : accountErrors.signedOut }
  const answer = answerOf(await holder.supabase.rpc('appeal_my_deletion', { p_message: text.data }))
  if (answer.status === 'not_now') return { ok: false, error: 'You have already appealed this decision.' }
  return answer.status === 'sent' ? { ok: true } : { ok: false, error: accountErrors.later }
}
