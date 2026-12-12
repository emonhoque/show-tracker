import { z } from 'zod'

/**
 * The rule for every password a member creates or changes: registration and the recovery reset (DEC-390). It equals the
 * Auth server's own minimum, so the form, the server action and Auth agree. No character-class rules.
 * Sign-in is never checked against it: a password set under an earlier, shorter rule keeps working.
 */
export const MIN_PASSWORD_LENGTH = 12

export const passwordRequirement = `At least ${MIN_PASSWORD_LENGTH} characters.`

export const newPasswordSchema = z.string().min(MIN_PASSWORD_LENGTH)
