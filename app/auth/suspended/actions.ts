'use server'

import { z } from 'zod'
import { accountCodeField, codeHash, newAccountCode, newKey, sha256 } from '@/lib/accounts/codes.server'
import { answerOf } from '@/lib/accounts/member.server'
import { giveAsker, givePass, networkOfRequest, passHash, readAsker, takePassAway } from '@/lib/accounts/pass.server'
import { copyAccountRecordsSoon } from '@/lib/accounts/records.server'
import { sendAccountEmail } from '@/lib/accounts/send.server'
import { APPEAL_MAX } from '@/lib/accounts/status'
import { accountErrors, type AccountOutcome } from '@/lib/accounts/words'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { afterAnswer } from '@/lib/after-answer'
import { isDemoMode } from '@/lib/supabase/project-guard'

/*
 * The way of a suspended member, who has no session: Auth refuses them and their sessions ended. Their address and a code from its mailbox give a pass
 * for this page (lib/accounts/pass.server.ts). A code works only in the browser that asked for it. Whoever asks for a code hears the same whether the address belongs to a suspended account or
 * to nobody, and the email goes out after the answer, so that its time tells nothing either.
 */

const emailField = z.string().trim().toLowerCase().email().max(254)

export async function sendAppealCode(address: string): Promise<AccountOutcome<{ email: string }>> {
  if (isDemoMode()) return { ok: false, error: 'Not available in the demo.' }
  const email = emailField.safeParse(address)
  if (!email.success) return { ok: false, error: 'Enter a valid email address.' }
  const [asker, network] = [await giveAsker(), await networkOfRequest()]
  afterAnswer('The code for an appeal', async () => {
    const code = newAccountCode()
    const answer = answerOf(await createSupabaseAdminClient().rpc('request_appeal_code', { p_email: email.data, p_code_sha256: codeHash(email.data, 'appeal', code), p_asker: asker, p_network: network }))
    if (answer.status === 'sent') await sendAccountEmail({ email: String(answer.email), name: answer.name as string | null }, { kind: 'appeal_code', code })
  })
  return { ok: true, email: email.data }
}

const WRONG = 'That code isn’t right, or it’s too old. Check the email or send a new one.'

export async function enterAppealCode(address: string, digits: string): Promise<AccountOutcome> {
  const email = emailField.safeParse(address), code = accountCodeField.safeParse(digits)
  if (isDemoMode() || !email.success || !code.success) return { ok: false, error: accountErrors.code }
  const pass = newKey(), asker = await readAsker()
  if (!asker) return { ok: false, error: WRONG }
  const { data, error } = await createSupabaseAdminClient().rpc('enter_appeal_code', { p_email: email.data, p_code_sha256: codeHash(email.data, 'appeal', code.data), p_pass_sha256: sha256(pass), p_asker: asker })
  if (error) return { ok: false, error: accountErrors.later }
  if (data !== 'ok') return { ok: false, error: WRONG }
  await givePass(pass)
  return { ok: true }
}

const PASS_OVER = 'Your code has run out. Send a new one.'

export async function appealSuspension(message: string): Promise<AccountOutcome> {
  const text = z.string().trim().min(1).max(APPEAL_MAX).safeParse(message)
  if (!text.success) return { ok: false, error: `Write your appeal in up to ${APPEAL_MAX} characters.` }
  const pass = await passHash()
  if (!pass) return { ok: false, error: PASS_OVER }
  const answer = answerOf(await createSupabaseAdminClient().rpc('appeal_with_pass', { p_pass_sha256: pass, p_message: text.data }))
  if (answer.status === 'signed_out') return { ok: false, error: PASS_OVER }
  if (answer.status === 'not_now') return { ok: false, error: 'You have already appealed this decision.' }
  return answer.status === 'sent' ? { ok: true } : { ok: false, error: accountErrors.later }
}

/** Stops a deletion the member had scheduled themselves before the suspension. The suspension stays. */
export async function keepSuspendedAccount(): Promise<AccountOutcome> {
  const pass = await passHash()
  if (!pass) return { ok: false, error: PASS_OVER }
  const answer = answerOf(await createSupabaseAdminClient().rpc('keep_account_with_pass', { p_pass_sha256: pass }))
  if (answer.status === 'signed_out') return { ok: false, error: PASS_OVER }
  if (answer.status === 'gone') return { ok: false, error: accountErrors.gone }
  if (answer.status !== 'kept') return { ok: false, error: accountErrors.later }
  copyAccountRecordsSoon()
  return { ok: true }
}

export async function leaveSuspended(): Promise<void> { await takePassAway() }
