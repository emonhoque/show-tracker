'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { z } from 'zod'
import { createSupabaseServerClient, getAuthenticatedUser } from '@/lib/supabase/server'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { createLinkOnlyClient, createRecoveryClient, endRecoverySession, getRecoverySession } from '@/lib/supabase/link-session'
import { fetchAppearancePreferences } from '@/lib/auth/appearance'
import { claimLegacyIdentities } from '@/lib/auth/claims'
import { codeMessages, EMAIL_CODE_LENGTH, signInFailed, type AuthOutcome, type CodeOutcome, type ResendOutcome } from '@/lib/auth/email-request'
import { forgetAddress, rememberAddress } from '@/lib/auth/known-address'
import { HELD_PATHS, isLeaving } from '@/lib/account-state'
import { MIN_PASSWORD_LENGTH, newPasswordSchema, passwordRefusals } from '@/lib/auth/password-policy'
import { profileSetupDestination } from '@/lib/auth/onboarding'
import { safeNextPath } from '@/lib/auth/redirect'
import { isLinkOnlySession } from '@/lib/auth/session-kind'
import { getRegistrationMode } from '@/lib/auth/registration.server'
import { appearanceCookie, appearanceCookieName } from '@/lib/theme-registry'
import { isUsernameGatedRequest, USERNAME_GATE_COOKIE, USERNAME_ONBOARDING_PATH, usernameGateCookie } from '@/lib/username-gate'
import { invitationRequired, invitationTokenSchema, oauthProviderSchema, oauthProviders, registrationClosed, registrationUnavailable } from '@/lib/auth/registration'

const emailField = z.string().trim().email().max(254)
const passwordField = z.string().min(1)
const emailCode = z.string().regex(new RegExp(`^[0-9]{${EMAIL_CODE_LENGTH}}$`))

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
 * the next page), as the proxy does. Onboarding pages are left alone (profile setup asks for the username itself): nothing is read for them.
 */
const readUsername = async (supabase: ServerSupabase, userId: string, destination: string) =>
  isUsernameGatedRequest('GET', new URL(destination, 'http://local').pathname) ? supabase.from('profiles').select('username').eq('id', userId).maybeSingle() : null

async function withUsernameStep(read: Awaited<ReturnType<typeof readUsername>>, userId: string, destination: string): Promise<string> {
  if (!read || read.error || !read.data) return destination
  const { data } = read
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
  // Auth says of a suspended account that it is suspended, also after a wrong password. Everybody gets the same answer, so it tells nobody that.
  if (error) return signInFailed
  // Scheduled to be deleted: signed in, but only for that page.
  if (isLeaving(data.user)) { await forgetAddress(); redirect(HELD_PATHS.leaving, 'replace') }
  return enter(supabase, data.user, nextPath(form))
}

/** What follows every password sign-in: the member's own history and appearance, then the page they asked for or what setup still needs. */
async function enter(supabase: ServerSupabase, user: User, next: string): Promise<never> {
  await forgetAddress()
  const destination = profileSetupDestination(user, next)
  // The session is stored. These three do not depend on each other (claiming history writes nothing of the member's profile), so they run
  // together; the next page is drawn after all of them, as before.
  const [preferences, username] = await Promise.all([
    fetchAppearancePreferences(supabase, user.id),
    readUsername(supabase, user.id, destination),
    claimLegacyIdentities(supabase),
  ])
  // Apply this member's preferences before the next page renders, replacing any other member's (MAINT-02, SEC-022).
  const cookieStore = await cookies()
  if (preferences) {
    const cookie = appearanceCookie(user.id, preferences)
    cookieStore.set(cookie.name, cookie.value, cookie.options)
  } else {
    cookieStore.delete(appearanceCookieName)
  }
  // Replace, so Back does not return a signed-in member to the sign-in form.
  redirect(await withUsernameStep(username, user.id, destination), 'replace')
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
  const token = invitationTokenSchema.safeParse(form.get('token'))
  if (!email.success || !password.success) return `Enter a valid email and a password of at least ${MIN_PASSWORD_LENGTH} characters.`
  const supabase = await createSupabaseServerClient()
  const mode = await getRegistrationMode(supabase)
  if (!mode) return registrationUnavailable
  if (mode === 'closed') return registrationClosed
  if (mode === 'invite_only' && !token.success) return 'Open the signup link from your invitation.'
  // The client that stores nothing: a cookie written here would make Next.js draw the page again, and read its invitation a second time.
  const { error } = await createLinkOnlyClient().auth.signUp({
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

/** What a refused code means to the member. Auth says the same of a wrong, an old and a used one; the page tells the first two apart. */
function codeFailure(error: { status?: number } | null): CodeOutcome {
  if (!error) return 'refused'
  if (error.status === 429) return codeMessages.limit
  return !error.status || error.status >= 500 ? codeMessages.later : 'refused'
}

/**
 * Confirms a new account's address with the code from its email, on the page that created it (FT-0380). The code proves the address and
 * nothing more (AUTH-D02): the session it opens is discarded at once, as the email link's is, and the member is signed in by the password
 * the same page still holds. Without that password, or if it is refused, the address stays confirmed and sign-in asks for it.
 */
export async function confirmSignupCode(_: unknown, form: FormData): Promise<CodeOutcome> {
  if (isDemoMode()) return demoAccountsOnly
  const email = emailField.safeParse(form.get('email'))
  const code = emailCode.safeParse(form.get('code'))
  if (!email.success || !code.success) return codeMessages.wrong
  const link = createLinkOnlyClient()
  const { data, error } = await link.auth.verifyOtp({ type: 'signup', email: email.data, token: code.data })
  if (error || !data.user) return codeFailure(error)
  await link.auth.signOut({ scope: 'local' })

  const password = passwordField.safeParse(form.get('password'))
  if (password.success) {
    const supabase = await createSupabaseServerClient()
    const signedIn = await supabase.auth.signInWithPassword({ email: email.data, password: password.data })
    if (!signedIn.error) return enter(supabase, signedIn.data.user, '/')
  }
  await rememberAddress(email.data)
  redirect('/auth/login?notice=email_confirmed', 'replace')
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
  // Back to the invitation if the account chosen there is not the invited one.
  const invitation = invitationTokenSchema.safeParse(form.get('token'))
  if (invitation.success) {
    cookieStore.set('oauth_invitation', invitation.data, {
      path: '/auth/callback', httpOnly: true, sameSite: 'lax',
      secure: callback.protocol === 'https:', maxAge: 600,
    })
  }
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
 * so without this an account could never be finished. Auth decides whether the address has anything to send and limits how often. A first
 * request gets the same answer for every address; a second one within Auth's minute is refused only where an email went out. Auth says so
 * to anyone who asks it directly, so hiding it here would protect nothing.
 */
export async function resendEmail(_: ResendOutcome | null, form: FormData): Promise<ResendOutcome> {
  if (isDemoMode()) return { ok: false, message: demoAccountsOnly }
  const email = emailField.safeParse(form.get('email'))
  if (!email.success) return { ok: false, message: 'Enter a valid email address.' }
  const { auth } = await createSupabaseServerClient()
  const { error } = form.get('purpose') === 'recovery'
    ? await auth.resetPasswordForEmail(email.data)
    : await auth.resend({ type: 'signup', email: email.data })
  if (!error) return { ok: true, message: 'New code sent.' }
  return { ok: false, message: error.status === 429
    ? 'An email was sent a moment ago. Wait a minute, then try again.'
    : 'Could not send the email. Try again later.' }
}

export async function resetPassword(_: AuthOutcome, form: FormData): Promise<AuthOutcome> {
  if (isDemoMode()) return demoAccountsOnly
  const password = chosenPassword(form)
  if (!password.ok) return password.message
  // Only the recovery session (AUTH-D02) may set a password here, never an ordinary signed-in session.
  const { supabase, user } = await getRecoverySession()
  if (!user) return 'Your reset link has expired. Request a new one.'
  const { error } = await supabase.auth.updateUser({ password: password.data })
  if (error) return resetFailure(error)
  return finishReset(supabase, user)
}

function chosenPassword(form: FormData): { ok: true; data: string } | { ok: false; message: string } {
  const password = newPasswordSchema.safeParse(form.get('password'))
  if (!password.success) return { ok: false, message: `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.` }
  if (password.data !== form.get('confirmation')) return { ok: false, message: 'The passwords do not match.' }
  return { ok: true, data: password.data }
}

/**
 * Chooses a new password with the code from the reset email (FT-0380), as its link does: the session the code opens lives only in the
 * isolated recovery cookie, sets this one password and is ended. Both passwords are checked first, because a code works once; if Auth
 * still refuses the new password, the reset page, which that session opens, asks for another.
 */
export async function resetWithCode(_: unknown, form: FormData): Promise<CodeOutcome> {
  if (isDemoMode()) return demoAccountsOnly
  const password = chosenPassword(form)
  if (!password.ok) return password.message
  const email = emailField.safeParse(form.get('email'))
  const code = emailCode.safeParse(form.get('code'))
  if (!email.success || !code.success) return codeMessages.wrong
  const supabase = await createRecoveryClient()
  const { data, error } = await supabase.auth.verifyOtp({ type: 'recovery', email: email.data, token: code.data })
  if (error || !data.user) return codeFailure(error)
  const { data: claims } = await supabase.auth.getClaims()
  if (!isLinkOnlySession(claims?.claims)) {
    await endRecoverySession(supabase)
    return 'refused'
  }
  const update = await supabase.auth.updateUser({ password: password.data })
  if (update.error) redirect(`/auth/reset-password?error=${update.error.code === 'same_password' || update.error.code === 'weak_password' ? update.error.code : 'not_saved'}`)
  return finishReset(supabase, data.user)
}

async function finishReset(supabase: SupabaseClient, user: User): Promise<never> {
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
  if (error.code === 'same_password') return passwordRefusals.same_password
  if (error.code === 'weak_password') return passwordRefusals.weak_password
  if (error.status === 401 || error.status === 403 || error.code === 'session_expired' || error.code === 'session_not_found') {
    return 'Your reset link has expired. Request a new one.'
  }
  return passwordRefusals.not_saved
}
