/** Auth sends one address at most one email in this many seconds (its own limit), so the page counts it down rather than letting a press fail. */
export const RESEND_WAIT_SECONDS = 60

/** The code in the email: its digits (Auth's email OTP length) and how long it works (Auth's email OTP expiry). */
export const EMAIL_CODE_LENGTH = 6
export const EMAIL_CODE_LIFE_MS = 60 * 60 * 1000

/** The one answer to a refused sign-in, whatever the reason: Auth says of a suspended account that it is, also after a wrong password. */
export const signInFailed = 'Sign-in failed. Check your email and password.'

export const codeMessages = {
  wrong: 'That code isn’t right. Check the email and try again.',
  expired: 'That code has expired. Send a new one below.',
  limit: 'Too many tries. Wait a minute, then send a new code.',
  later: 'We couldn’t check this code just now. Try again in a moment.',
} as const

/** Auth did not accept the code; anything else is a message to show. */
export type CodeOutcome = 'refused' | (string & {})

/** Why an email was sent: to finish creating an account, or to choose a new password. */
export type EmailPurpose = 'signup' | 'recovery'

/**
 * What a sign-in form's action answers: a message to show, or the step that follows on the same page. The address stays in the page's
 * own state (and the password in its field), so neither travels in a URL or is stored.
 */
export type AuthOutcome =
  | string
  /** An email is on its way to this address. */
  | { sent: string }
  /** The password was right, but the address has not been confirmed yet. */
  | { unconfirmed: string }

export type ResendOutcome = { ok: boolean; message: string }

/** Whole seconds as the countdown shows them: 0:58. */
export function countdown(seconds: number): string {
  const left = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
}
