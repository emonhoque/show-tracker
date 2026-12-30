import 'server-only'
import { createHmac, randomUUID } from 'node:crypto'
import { cookies, headers } from 'next/headers'
import { z } from 'zod'
import { sha256 } from '@/lib/accounts/codes.server'
import { getSupabaseServerEnv } from '@/lib/supabase/project-guard'

/**
 * What a suspended member holds instead of a session, after a code from their email: for 30 minutes it shows the state of their account and takes an
 * appeal, nothing else. Sent to that page only and unreadable by scripts; the database keeps its hash.
 */
const NAME = 'st-account-pass'
const options = { path: '/auth/suspended', httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' } as const

export const givePass = async (pass: string): Promise<void> => { (await cookies()).set(NAME, pass, { ...options, maxAge: 30 * 60 }) }
export const takePassAway = async (): Promise<void> => { (await cookies()).set(NAME, '', { ...options, maxAge: 0 }) }
export const passHash = async (): Promise<string | null> => { const pass = (await cookies()).get(NAME)?.value; return pass ? sha256(pass) : null }

/**
 * Before the pass: which browser asked for a code. Only that one can use the code or use up its attempts, so nobody else can keep a member from appealing by
 * asking or guessing too.
 */
const ASKER = 'st-account-asker'
export const readAsker = async (): Promise<string | null> => z.uuid().safeParse((await cookies()).get(ASKER)?.value).data ?? null
export async function giveAsker(): Promise<string> {
  const asker = (await readAsker()) ?? randomUUID()
  ;(await cookies()).set(ASKER, asker, { ...options, maxAge: 15 * 60 })
  return asker
}

/** Where a request came from, for the limit on codes: unreadable without this server's key, and forgotten after a day. One home is one network, also with IPv6. */
export async function networkOfRequest(): Promise<string> {
  const from = await headers(), address = (from.get('x-real-ip') ?? from.get('x-forwarded-for')?.split(',')[0] ?? '').trim().toLowerCase()
  const network = address.includes(':') && !address.includes('.') ? address.split(':').slice(0, 4).join(':') : address
  return createHmac('sha256', getSupabaseServerEnv().secretKey).update(`appeal-network:${network}`).digest('hex')
}
