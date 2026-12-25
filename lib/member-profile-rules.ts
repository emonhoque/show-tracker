// Without zod, so the pages that show or check this in the browser do not load it (tests/infrastructure/layout-bundle-weight.test.mjs).

// The limits of what a member writes about themselves, and what a form says about them. The schemas the server checks with are in
// lib/member-profile.ts and lib/profile.ts, and use these.

export const BIO_MAX = 280

/** Character count as the database counts it (code points, not UTF-16 units). */
export const bioLength = (value: string) => [...value].length

export const PRONOUNS_MAX = 50

/** Pronouns as they are stored: without the whitespace around them, and an empty value is none. */
export const pronounsText = (value: string | null): string | null => (value ?? '').trim() || null

/** The message a value would be refused with, or null when it is fine (empty is fine). For live guidance in forms. */
export function pronounsProblem(value: string | null): string | null {
  const text = pronounsText(value) ?? ''
  if ([...text].length > PRONOUNS_MAX) return `Keep your pronouns to ${PRONOUNS_MAX} characters.`
  // Control characters include tab and line breaks, so a value that runs over more than one line is refused rather than reshaped.
  if (/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/.test(text)) return 'Pronouns must be a single line of text.'
  return null
}

export const DISPLAY_NAME_MAX = 50

/** A display name as it is stored, or null when it is empty or too long. */
export function displayNameText(value: string): string | null {
  const text = value.trim()
  return text && text.length <= DISPLAY_NAME_MAX ? text : null
}
