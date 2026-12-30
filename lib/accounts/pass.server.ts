import 'server-only'
import { cookies } from 'next/headers'
import { sha256 } from '@/lib/accounts/codes.server'

/**
 * What a suspended member holds instead of a session, after a code from their email: for 30 minutes it shows the state of their account and takes an
 * appeal, nothing else. Sent to that page only and unreadable by scripts; the database keeps its hash.
 */
const NAME = 'st-account-pass'
const options = { path: '/auth/suspended', httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' } as const

export const givePass = async (pass: string): Promise<void> => { (await cookies()).set(NAME, pass, { ...options, maxAge: 30 * 60 }) }
export const takePassAway = async (): Promise<void> => { (await cookies()).set(NAME, '', { ...options, maxAge: 0 }) }
export const passHash = async (): Promise<string | null> => { const pass = (await cookies()).get(NAME)?.value; return pass ? sha256(pass) : null }
