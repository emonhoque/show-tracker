'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { accountCodeField, codeHash, newAccountCode } from '@/lib/accounts/codes.server'
import { CONNECTING_COOKIE, connectingOptions } from '@/lib/accounts/connecting.server'
import { readAccountFunctions } from '@/lib/accounts/holder.server'
import { answerOf, memberChangingAccount } from '@/lib/accounts/member.server'
import type { HeldConnection, SignInMethods } from '@/lib/accounts/methods'
import { heldConnectionSchema, signInMethodsSchema } from '@/lib/accounts/schemas.server'
import { sendAccountEmail } from '@/lib/accounts/send.server'
import { accountErrors, accountRefusal, type AccountOutcome } from '@/lib/accounts/words'
import { oauthProviderSchema, oauthProviders, type OAuthProvider } from '@/lib/auth/registration'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { getAuthenticatedUser } from '@/lib/supabase/server'

/*
 * Sign-in methods (V2.3.7). A code to the account's address allows one connection, for this session and ten minutes. The member then signs in at Google
 * or Discord; what comes back is held by the database until they have seen whose account it is and said yes. All of the rules are in the
 * database (MIG-175), Auth's own linking included. Off until the owner turns it on: then none of this is offered and nothing changes.
 */

export type AccountOptions = { deletion: boolean; methods: SignInMethods | null; held: HeldConnection | null }

/** What Account offers this member: only functions that are turned on. */
export async function readAccountOptions(): Promise<AccountOptions> {
  const none: AccountOptions = { deletion: false, methods: null, held: null }
  if (isDemoMode()) return none
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return none
  const functions = await readAccountFunctions(supabase)
  if (!functions.linking) return { ...none, deletion: functions.deletion }
  const [methods, member] = await Promise.all([supabase.rpc('my_sign_in_methods'), memberChangingAccount()])
  const held = member.user ? await createSupabaseAdminClient({ auditActorId: member.user.id }).rpc('held_connection', { p_user: member.user.id, p_session: member.session }) : null
  return { deletion: functions.deletion, methods: signInMethodsSchema.safeParse(methods.data).data ?? null, held: heldConnectionSchema.safeParse(held?.data).data ?? null }
}

const change = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('connect'), method: oauthProviderSchema }),
  z.strictObject({ action: z.literal('remove'), method: oauthProviderSchema }),
])
export type MethodChange = z.infer<typeof change>

function refusal(status: unknown, seconds: unknown, method: OAuthProvider): string {
  const name = oauthProviders[method]
  switch (status) {
    case 'last': return `${name} is your only way to sign in. Connect another one before you remove it.`
    case 'connected': return `${name} is already connected.`
    case 'not_connected': return `${name} isn’t connected anymore.`
    case 'unconfirmed': return 'Confirm your email address first.'
    default: return accountRefusal(status, seconds)
  }
}

export async function sendMethodCode(input: MethodChange): Promise<AccountOutcome<{ email: string }>> {
  const wanted = change.safeParse(input)
  if (!wanted.success) return { ok: false, error: accountErrors.later }
  const { action, method } = wanted.data
  const member = await memberChangingAccount()
  if (!member.user) return { ok: false, error: member.error }
  const code = newAccountCode()
  const answer = answerOf(await createSupabaseAdminClient({ auditActorId: member.user.id }).rpc('request_method_code',
    { p_user: member.user.id, p_session: member.session, p_action: action, p_method: method, p_code_sha256: codeHash(member.user.id, `${action}:${method}`, code) }))
  if (answer.status !== 'sent') return { ok: false, error: refusal(answer.status, answer.seconds, method) }
  const email = String(answer.email)
  return await sendAccountEmail({ email, name: answer.name as string | null }, { kind: 'method_code', code, action, method: oauthProviders[method] }) ? { ok: true, email } : { ok: false, error: accountErrors.notSent }
}

/** With the right code: a connection may be made now, or a method is gone. */
export async function confirmMethodCode(input: MethodChange, digits: string): Promise<AccountOutcome> {
  const wanted = change.safeParse(input), code = accountCodeField.safeParse(digits)
  if (!wanted.success || !code.success) return { ok: false, error: accountErrors.code }
  const { action, method } = wanted.data
  const member = await memberChangingAccount()
  if (!member.user) return { ok: false, error: member.error }
  const answer = answerOf(await createSupabaseAdminClient({ auditActorId: member.user.id }).rpc('confirm_method_code',
    { p_user: member.user.id, p_session: member.session, p_action: action, p_method: method, p_code_sha256: codeHash(member.user.id, `${action}:${method}`, code.data) }))
  if (answer.status === 'allowed') return { ok: true }
  if (answer.status !== 'removed') return { ok: false, error: refusal(answer.status, undefined, method) }
  await sendAccountEmail({ email: String(answer.email), name: answer.name as string | null }, { kind: 'method_removed', method: oauthProviders[method] })
  return { ok: true }
}

/** Leaves for Google or Discord. Auth checks who comes back; app/auth/callback hands them to lib/accounts/connecting.server.ts. */
export async function continueToProvider(provider: OAuthProvider): Promise<AccountOutcome> {
  const wanted = oauthProviderSchema.safeParse(provider)
  if (!wanted.success) return { ok: false, error: accountErrors.later }
  const member = await memberChangingAccount()
  if (!member.user) return { ok: false, error: member.error }
  const origin = (await headers()).get('origin')
  if (!origin || !/^https?:\/\//.test(origin)) return { ok: false, error: accountErrors.later }
  const callback = new URL('/auth/callback', origin)
  const { data, error } = await member.supabase.auth.linkIdentity({ provider: wanted.data, options: { redirectTo: callback.href, skipBrowserRedirect: true } })
  if (error || !data.url) return { ok: false, error: `${oauthProviders[wanted.data]} isn’t available right now. Try again later.` }
  ;(await cookies()).set(CONNECTING_COOKIE, wanted.data, { ...connectingOptions, maxAge: 10 * 60 })
  redirect(data.url)
}

/** The member's answer to "Connect this account?". */
export async function finishConnection(accept: boolean): Promise<AccountOutcome<{ method: string | null }>> {
  const member = await memberChangingAccount()
  if (!member.user) return { ok: false, error: member.error }
  const answer = answerOf(await createSupabaseAdminClient({ auditActorId: member.user.id }).rpc('finish_connection', { p_user: member.user.id, p_session: member.session, p_accept: accept === true }))
  if (answer.status === 'cancelled') return { ok: true, method: null }
  if (answer.status === 'expired') return accept ? { ok: false, error: 'That took longer than 10 minutes, so nothing was connected. Start again.' } : { ok: true, method: null }
  const provider = oauthProviderSchema.safeParse(answer.provider)
  if (answer.status !== 'connected' || !provider.success) return { ok: false, error: accountErrors.later }
  const method = oauthProviders[provider.data]
  await sendAccountEmail({ email: String(answer.email), name: answer.name as string | null }, { kind: 'method_added', method })
  return { ok: true, method }
}
