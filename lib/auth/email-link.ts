/**
 * The one-time link an Auth email carries: `/auth/confirm?token_hash=…&type=…`.
 *
 * Pure, so the confirmation page (which only shows a button) and its action (which verifies) read a link the same way.
 */
export const EMAIL_LINK_TYPES = ['signup', 'email', 'recovery', 'email_change'] as const

export type EmailLinkType = (typeof EMAIL_LINK_TYPES)[number]

/** A link this application can act on, or null. Nothing here says the token is still valid: only Auth can, by consuming it. */
export function parseEmailLink(tokenHash: unknown, type: unknown): { tokenHash: string; type: EmailLinkType } | null {
  if (typeof tokenHash !== 'string' || !tokenHash) return null
  if (!EMAIL_LINK_TYPES.includes(type as EmailLinkType)) return null
  return { tokenHash, type: type as EmailLinkType }
}
