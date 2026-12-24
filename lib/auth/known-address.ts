import 'server-only'
import { cookies } from 'next/headers'

/**
 * The address a member has just confirmed, or just reset the password of, on this device: the sign-in page that follows fills it in.
 * Sent to the sign-in page only, unreadable by scripts, gone after ten minutes and at the next sign-in. It comes from the account Auth
 * verified, never from the form, and it opens nothing: the password is still asked.
 */
const NAME = 'st-known-address'
const options = { path: '/auth/login', httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' } as const

export async function rememberAddress(email: string | undefined): Promise<void> {
  if (email) (await cookies()).set(NAME, email, { ...options, maxAge: 10 * 60 })
}

export async function readKnownAddress(): Promise<string> {
  return (await cookies()).get(NAME)?.value ?? ''
}

export async function forgetAddress(): Promise<void> {
  const store = await cookies()
  if (store.get(NAME)) store.set(NAME, '', { ...options, maxAge: 0 })
}
