/** Auth sends one address at most one email in this many seconds (its own limit), so the page counts it down rather than letting a press fail. */
export const RESEND_WAIT_SECONDS = 60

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
