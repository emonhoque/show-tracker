import 'server-only'
import { createHash, randomBytes } from 'crypto'

/**
 * A new single-use invitation token (DEC-007, MIG-008): 32 random bytes as hex. Only its SHA-256 hash is stored; the
 * plaintext goes into the signup link once and is never logged or persisted.
 */
export function newInvitationToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('hex')
  return { token, tokenHash: createHash('sha256').update(token).digest('hex') }
}
