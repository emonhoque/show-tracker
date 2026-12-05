'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { createSupabaseServerClient, getAuthenticatedUser } from '@/lib/supabase/server'
import { fetchAppearancePreferences } from '@/lib/auth/appearance'
import { claimLegacyIdentities } from '@/lib/auth/claims'
import { profileSetupDestination } from '@/lib/auth/onboarding'
import { safeNextPath } from '@/lib/auth/redirect'
import { getRegistrationMode } from '@/lib/auth/registration.server'
import { appearanceCookie, appearanceCookieName } from '@/lib/theme-registry'
import { invitationRequired, oauthProviderSchema, oauthProviders, registrationClosed, registrationUnavailable } from '@/lib/auth/registration'

const emailField = z.string().trim().email().max(254)
const passwordField = z.string().min(1)
const newPassword = z.string().min(8, 'Use at least 8 characters.')
const invitationToken = z.string().regex(/^[a-f0-9]{64}$/)

function nextPath(form: FormData) {
  const next = form.get('next')
  return safeNextPath(typeof next === 'string' ? next : null)
}

export async function login(_: string, form: FormData) {
  const email = emailField.safeParse(form.get('email'))
  const password = passwordField.safeParse(form.get('password'))
  if (!email.success || !password.success) return 'Enter your email and password.'
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.auth.signInWithPassword({ email: email.data, password: password.data })
  if (error) return error.code === 'email_not_confirmed'
    ? 'Confirm your email using the link in your inbox, then sign in.'
    : 'Sign-in failed. Check your email and password and try again.'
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
  redirect(profileSetupDestination(data.user, nextPath(form)))
}

export async function signOut() {
  const { supabase, user } = await getAuthenticatedUser()
  if (user) {
    const { error } = await supabase.auth.signOut()
    if (error) return 'Could not sign out. Please try again.'
  }
  // The next member to sign in on this device must not inherit these preferences (SEC-022).
  const cookieStore = await cookies()
  cookieStore.delete(appearanceCookieName)
  redirect('/auth/login')
}

export async function signup(_: string, form: FormData) {
  const email = emailField.safeParse(form.get('email'))
  const password = newPassword.safeParse(form.get('password'))
  const token = invitationToken.safeParse(form.get('token'))
  if (!email.success || !password.success) return 'Enter a valid email and a password of at least 8 characters.'
  const supabase = await createSupabaseServerClient()
  const mode = await getRegistrationMode(supabase)
  if (!mode) return registrationUnavailable
  if (mode === 'closed') return registrationClosed
  if (mode === 'invite_only' && !token.success) return 'Open the signup link from your invitation.'
  const { error } = await supabase.auth.signUp({
    email: email.data,
    password: password.data,
    options: mode === 'invite_only' && token.success ? { data: { invite_token: token.data } } : undefined,
  })
  if (error) {
    const currentMode = await getRegistrationMode(supabase)
    if (!currentMode) return registrationUnavailable
    if (currentMode === 'closed') return registrationClosed
    if (error.code === 'signup_disabled') return registrationUnavailable
    if (currentMode === 'invite_only') return `${invitationRequired} Check that your invitation is still valid for this email.`
    return 'Registration could not be completed. Check your details and try again.'
  }
  redirect('/auth/verify-email')
}

export async function startOAuth(_: string, form: FormData) {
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
  if (error || !data.url) return `${oauthProviders[provider.data]} sign-in is unavailable. Please try again later.`
  redirect(data.url)
}

export async function forgotPassword(_: string, form: FormData) {
  const email = emailField.safeParse(form.get('email'))
  if (!email.success) return 'Enter a valid email address.'
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.auth.resetPasswordForEmail(email.data)
  if (error && error.status !== 400) return 'Could not request a reset email. Please try again later.'
  redirect('/auth/verify-email?purpose=recovery')
}

export async function resetPassword(_: string, form: FormData) {
  const password = newPassword.safeParse(form.get('password'))
  if (!password.success) return 'Use a password of at least 8 characters.'
  if (password.data !== form.get('confirmation')) return 'The passwords do not match.'
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return 'Your reset link has expired. Request a new one.'
  const { error } = await supabase.auth.updateUser({ password: password.data })
  if (error) return 'Could not update the password. Try a different password or request a new reset link.'
  redirect(profileSetupDestination(user, '/'))
}
