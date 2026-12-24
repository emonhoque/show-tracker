'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { createSupabaseServerClient, getAuthenticatedUser } from '@/lib/supabase/server'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { endRecoverySession, getRecoverySession } from '@/lib/supabase/link-session'
import { fetchAppearancePreferences } from '@/lib/auth/appearance'
import { claimLegacyIdentities } from '@/lib/auth/claims'
import type { AuthOutcome, ResendOutcome } from '@/lib/auth/email-request'
import { forgetAddress, rememberAddress } from '@/lib/auth/known-address'
import { MIN_PASSWORD_LENGTH, newPasswordSchema } from '@/lib/auth/password-policy'
import { profileSetupDestination } from '@/lib/auth/onboarding'
import { safeNextPath } from '@/lib/auth/redirect'
import { getRegistrationMode } from '@/lib/auth/registration.server'
import { appearanceCookie, appearanceCookieName } from '@/lib/theme-registry'
import { isUsernameGatedRequest, USERNAME_GATE_COOKIE, USERNAME_ONBOARDING_PATH, usernameGateCookie } from '@/lib/username-gate'
import { invitationRequired, oauthProviderSchema, oauthProviders, registrationClosed, registrationUnavailable } from '@/lib/auth/registration'

const emailField = z.string().trim().email().max(254)
const passwordField = z.string().min(1)
const invitationToken = z.string().regex(/^[a-f0-9]{64}$/)

/** Demo Mode (TD-01b): visitors use the demo's fictional accounts; no password, sign-up, email or OAuth flow runs. */
const demoAccountsOnly = 'The demo has no sign-up or password sign-in. Choose a demo account on the sign-in page.'

function nextPath(form: FormData) {
  const next = form.get('next')
  return safeNextPath(typeof next === 'string' ? next : null)
}

type ServerSupabase = Awaited<ReturnType<typeof createSupabaseServerClient>>

/**
 * The username step (MAINT-01, DEC-139) for redirects issued by a server action. Such a redirect renders the next page
 * inside the same POST, which the page gate in the proxy (GET only) never sees, so it is applied here: a member without a
 * username goes to choose one first, keeping the destination. A failed read sends them on unchanged (the proxy asks on
 * the next page), as the proxy does. Onboarding pages are left alone (profile setup asks for the username itself).
 */
async function withUsernameStep(supabase: ServerSupabase, userId: string, destination: string): Promise<string> {
  const pathname = new URL(destination, 'http://local').pathname
  if (!isUsernameGatedRequest('GET', pathname)) return destination
  const { data, error } = await supabase.from('profiles').select('username').eq('id', userId).maybeSingle()
  if (error || !data) return destination
  if (!data.username) return USERNAME_ONBOARDING_PATH + '?' + new URLSearchParams({ next: destination })
  const marker = usernameGateCookie(userId)
  ;(await cookies()).set(marker.name, marker.value, marker.options)
  return destination
}

export async function login(_: AuthOutcome, form: FormData): Promise<AuthOutcome> {
  if (isDemoMode()) return demoAccountsOnly
  const email = emailField.safeParse(form.get('email'))
  const password = passwordField.safeParse(form.get('password'))
  if (!email.success || !password.success) return 'Enter your email and password.'
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.auth.signInWithPassword({ email: email.data, password: password.data })
  // Auth says so only after the right password, so this tells nobody else that the account exists.
  if (error?.code === 'email_not_confirmed') return { unconfirmed: email.data }
  if (error) return 'Sign-in failed. Check your email and password and try again.'
  await forgetAddress()
  await claimLegacyIdentities(supabase)
  // Apply this member's preferences before the next page renders, replacing any other member's (MAINT-02, SEC-022).
  const cookieStore = await cookies()
  const preferences = await fetchAppearancePreferences(supabase, data.user.id)
  if (preferences) {
    const cookie = appearanceCookie(data.user.id, preferences)
    cookieStore.set(cookie.name, cookie.value, cookie.options)
  } else {
    cookieStore.delete(appearanceCookieName)
  }
  // Replace, so Back does not return a signed-in member to the sign-in form.
  redirect(await withUsernameStep(supabase, data.user.id, profileSetupDestination(data.user, nextPath(form))), 'replace')
}

export async function signOut() {
  const { supabase, user } = await getAuthenticatedUser()
  // Scope 'local' ends this device's session only. Auth's default is 'global', which also signed the member out of every other device (FT-0354).
  if (user) {
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    if (error) return 'Could not sign out. Try again.'
  } else {
    // A leftover session that is not a member session (for example one from before the primary-credential rule) is still removed from this browser.
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
  }
  // The next member to sign in on this device must not inherit these preferences (SEC-022).
  const cookieStore = await cookies()
  cookieStore.delete(appearanceCookieName)
  cookieStore.delete(USERNAME_GATE_COOKIE)
  redirect('/auth/login')
}

export async function signup(_: AuthOutcome, form: FormData): Promise<AuthOutcome> {
  if (isDemoMode()) return demoAccountsOnly
  const email = emailField.safeParse(form.get('email'))
  const password = newPasswordSchema.safeParse(form.get('password'))
  const token = invitationToken.safeParse(form.get('token'))
  if (!email.success || !password.success) return `Enter a valid email and a password of at least ${MIN_PASSWORD_LENGTH} characters.`
  const supabase = await createSupabaseServerClient()
  const mode = await getRegistrationMode(supabase)
  if (!mode) return registrationUnavailable
  if (mode === 'closed') return registrationClosed
  if (mode === 'invite_only' && !token.success) return 'Open the signup link from your invitation.'
  const { error } = await supabase.auth.signUp({
    email: email.data,
    password: password.data,
    // Sent in open mode too: an account created with its invitation's token may receive the history approved on it (MIG-065).
    options: token.success ? { data: { invite_token: token.data } } : undefined,
  })
  if (error) {
    const currentMode = await getRegistrationMode(supabase)
    if (!currentMode) return registrationUnavailable
    if (currentMode === 'closed') return registrationClosed
    if (error.code === 'signup_disabled') return registrationUnavailable
    if (currentMode === 'invite_only') return `${invitationRequired} Check that your invitation is still valid for this email.`
    return 'Registration could not be completed. Check your details and try again.'
  }
  return { sent: email.data }
}

export async function startOAuth(_: string, form: FormData) {
  if (isDemoMode()) return demoAccountsOnly
  const provider = oauthProviderSchema.safeParse(form.get('provider'))
  if (!provider.success) return 'Choose an available sign-in provider.'
  const origin = (await headers()).get('origin')
  if (!origin || !/^https?:\/\//.test(origin)) return 'Open the sign-in page in your browser and try again.'
  const callback = new URL('/auth/callback', origin)
  const next = nextPath(form)
  const cookieStore = await cookies()
  cookieStore.set('oauth_return_to', next, {
    path: '/auth/callback', httpOnly: true, sameSite: 'lax',
    secure: callback.protocol === 'https:', maxAge: 600,
  })
  const supabase = await createSupabaseServerClient()
  // Supabase requests Discord's identify and email scopes by default.
  const { data, error } = await supabase.auth.signInWithOAuth({ provider: provider.data, options: { redirectTo: callback.href } })
  if (error || !data.url) return `${oauthProviders[provider.data]} sign-in is unavailable. Try again later.`
  redirect(data.url)
}

export async function forgotPassword(_: AuthOutcome, form: FormData): Promise<AuthOutcome> {
  if (isDemoMode()) return demoAccountsOnly
  const email = emailField.safeParse(form.get('email'))
  if (!email.success) return 'Enter a valid email address.'
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.auth.resetPasswordForEmail(email.data)
  if (error && error.status !== 400) return 'Could not request a reset email. Try again later.'
  return { sent: email.data }
}

/**
 * Sends the confirmation or the reset email again (FT-0380): a confirmation expires after an hour and the invitation is used at sign-up,
 * so without this an account could never be finished. Auth decides whether the address has anything to send and limits how often; an
 * address it does not know gets the same answer as one it does.
 */
export async function resendEmail(_: ResendOutcome | null, form: FormData): Promise<ResendOutcome> {
  if (isDemoMode()) return { ok: false, message: demoAccountsOnly }
  const email = emailField.safeParse(form.get('email'))
  if (!email.success) return { ok: false, message: 'Enter a valid email address.' }
  const { auth } = await createSupabaseServerClient()
  const { error } = form.get('purpose') === 'recovery'
    ? await auth.resetPasswordForEmail(email.data)
    : await auth.resend({ type: 'signup', email: email.data })
  if (!error) return { ok: true, message: 'New link sent.' }
  return { ok: false, message: error.status === 429
    ? 'An email was sent a moment ago. Wait a minute, then try again.'
    : 'Could not send the email. Try again later.' }
}

export async function resetPassword(_: AuthOutcome, form: FormData): Promise<AuthOutcome> {
  if (isDemoMode()) return demoAccountsOnly
  const password = newPasswordSchema.safeParse(form.get('password'))
  if (!password.success) return `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`
  if (password.data !== form.get('confirmation')) return 'The passwords do not match.'
  // Only the recovery session (AUTH-D02) may set a password here, never an ordinary signed-in session.
  const { supabase, user } = await getRecoverySession()
  if (!user) return 'Your reset link has expired. Request a new one.'
  const { error } = await supabase.auth.updateUser({ password: password.data })
  if (error) return resetFailure(error)
  // The reset is complete. End the recovery session now (it would otherwise stay valid) and make the member sign in:
  // a reset link never doubles as a sign-in.
  await endRecoverySession(supabase)
  await rememberAddress(user.email)
  redirect('/auth/login?notice=password_updated')
}

/** The Back control on the reset form: end the recovery session (this one only), then return to sign-in without any access. */
export async function cancelRecovery() {
  await endRecoverySession()
  redirect('/auth/login')
}

/** What the member can act on, from the Auth server's reason. Nothing from the error text is shown. */
function resetFailure(error: { code?: string; status?: number }): string {
  if (error.code === 'same_password') return 'Choose a password that is different from your current one.'
  if (error.code === 'weak_password') return 'That password is too easy to guess. Choose a longer or less common one.'
  if (error.status === 401 || error.status === 403 || error.code === 'session_expired' || error.code === 'session_not_found') {
    return 'Your reset link has expired. Request a new one.'
  }
  return 'Could not update the password. Try a different password or request a new reset link.'
}
