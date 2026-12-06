import { z } from 'zod'

// Phase 6A community profile fields (DEC-137). The biography is plain text written by its owner in Settings and shown
// to signed-in members on the profile page; it is rendered as text (never HTML or Markdown), so links and markup do
// nothing. The database enforces the same limits (MIG-026: 1 to 280 characters, no control characters except tab and
// line breaks).

export const BIO_MAX = 280

/** Character count as the database counts it (code points, not UTF-16 units). */
export const bioLength = (value: string) => [...value].length

export const bioSchema = z.union([z.string(), z.null()]).transform((value, context) => {
  const text = (value ?? '').replace(/\r\n?/g, '\n').trim()
  if (!text) return null
  if (bioLength(text) > BIO_MAX) {
    context.addIssue({ code: 'custom', message: `Keep your bio to ${BIO_MAX} characters.` })
    return z.NEVER
  }
  if (/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) {
    context.addIssue({ code: 'custom', message: 'Your bio contains characters that are not allowed.' })
    return z.NEVER
  }
  return text
})
