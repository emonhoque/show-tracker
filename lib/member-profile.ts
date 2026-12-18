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

// Pronouns (V2.1 Task 8): optional, in the member's own words, one line of plain text shown beside their name on their community profile.
// Nothing is predefined, inferred or interpreted, so the wording, capitalization, punctuation, order and Unicode are kept as typed; only
// leading and trailing whitespace goes, and an empty value is no value (null). The database repeats the limits (profiles_pronouns_format:
// 1 to 50 characters, no control characters, no line or paragraph separator).

export const PRONOUNS_MAX = 50

export const pronounsSchema = z.union([z.string(), z.null()], { error: 'Pronouns must be text.' }).transform((value, context) => {
  const text = (value ?? '').trim()
  if (!text) return null
  if ([...text].length > PRONOUNS_MAX) {
    context.addIssue({ code: 'custom', message: `Keep your pronouns to ${PRONOUNS_MAX} characters.` })
    return z.NEVER
  }
  // Control characters include tab and line breaks, so a value that runs over more than one line is refused rather than reshaped.
  if (/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/.test(text)) {
    context.addIssue({ code: 'custom', message: 'Pronouns must be a single line of text.' })
    return z.NEVER
  }
  return text
})

/** The message a value would be refused with, or null when it is fine (empty is fine). For live guidance in forms. */
export function pronounsProblem(value: string): string | null {
  const parsed = pronounsSchema.safeParse(value)
  return parsed.success ? null : parsed.error.issues[0]?.message ?? 'Check your pronouns.'
}
