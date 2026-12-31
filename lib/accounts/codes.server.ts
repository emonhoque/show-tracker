import 'server-only'
import { createHash, randomBytes, randomInt } from 'node:crypto'
import { z } from 'zod'
import { EMAIL_CODE_LENGTH } from '@/lib/auth/email-request'

// The codes this application sends itself, before something about an account changes. The database keeps only a hash that holds the member, what they asked
// for and the code, so a code for one thing is nothing for another; it counts the attempts and lets each be used once (MIG-173).

export const accountCodeField = z.string().transform((value) => value.replace(/\D/g, '')).pipe(z.string().length(EMAIL_CODE_LENGTH))

export const newAccountCode = (): string => String(randomInt(0, 10 ** EMAIL_CODE_LENGTH)).padStart(EMAIL_CODE_LENGTH, '0')

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** `who` is the member's id; without a session, their address in lower case. */
export const codeHash = (who: string, purpose: string, code: string): string => sha256(`${who}:${purpose}:${code}`)

/** A secret of this server or of one cookie; the database gets its hash. */
export const newKey = (): string => randomBytes(32).toString('base64url')
