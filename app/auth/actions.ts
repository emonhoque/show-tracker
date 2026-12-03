'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { createSupabaseServerClient, getAuthenticatedUser } from '@/lib/supabase/server'
import { claimLegacyIdentities } from '@/lib/auth/claims'
import { profileSetupDestination } from '@/lib/auth/onboarding'
import { safeNextPath } from '@/lib/auth/redirect'

const emailField = z.string().trim().email().max(254)
const passwordField = z.string().min(1)
const newPassword = z.string().min(8, 'Use at least 8 characters.')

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
  redirect(profileSetupDestination(data.user, nextPath(form)))
}

export async function signOut() {
  const { supabase, user } = await getAuthenticatedUser()
  if (user) {
    const { error } = await supabase.auth.signOut()
    if (error) return 'Could not sign out. Please try again.'
  }
  redirect('/auth/login')
}

export async function signup(_: string, form: FormData) {
  const email = emailField.safeParse(form.get('email'))
  const password = newPassword.safeParse(form.get('password'))
  const token = form.get('token')
  if (!email.success || !password.success) return 'Enter a valid email and a password of at least 8 characters.'
  if (typeof token !== 'string' || !token.trim()) return 'Open the signup link from your invitation.'
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.auth.signUp({
    email: email.data, password: password.data, options: { data: { invite_token: token } },
  })
  if (error) return 'Registration failed. Check that registrations are open and your invitation is still valid for this email.'
  redirect('/auth/verify-email')
}

export async function google(_: string, form: FormData) {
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
  const { data, error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: callback.href } })
  if (error || !data.url) return 'Google sign-in is unavailable. Please try again later.'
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
