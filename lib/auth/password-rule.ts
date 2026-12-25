// Without zod, so the pages that show or check this in the browser do not load it (tests/infrastructure/layout-bundle-weight.test.mjs).
/**
 * The rule for every password a member creates or changes: registration and the recovery reset (DEC-390). It equals the
 * Auth server's own minimum, so the form, the server action and Auth agree. No character-class rules.
 * Sign-in is never checked against it: a password set under an earlier, shorter rule keeps working.
 */
export const MIN_PASSWORD_LENGTH = 12

export const passwordRequirement = `At least ${MIN_PASSWORD_LENGTH} characters.`

/** Why Auth did not take a new password, by its own code; anything else is `not_saved`. */
export const passwordRefusals = {
  same_password: 'Choose a password that is different from your current one.',
  weak_password: 'That password is too easy to guess. Choose a longer or less common one.',
  not_saved: 'Could not update the password. Try a different password or request a new reset link.',
} as const
