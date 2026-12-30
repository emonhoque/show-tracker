import { codeMessages } from '@/lib/auth/email-request'

/** What an account action answers. The pages show `error` as it is. */
export type AccountOutcome<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string }

export const accountErrors = {
  later: 'That didn’t work just now. Try again in a moment.',
  signedOut: 'You’re not signed in anymore. Reload the page and sign in again.',
  notSent: 'The email could not be sent. Try again in a moment.',
  gone: 'It’s too late: this account has already been deleted.',
  off: 'This isn’t available right now.',
  code: codeMessages.wrong,
  expired: 'That code doesn’t work anymore. Send a new one.',
} as const

const minutes = (seconds: number) => { const count = Math.max(1, Math.ceil(seconds / 60)); return `${count} ${count === 1 ? 'minute' : 'minutes'}` }

/** The words for a status of the database that is not the one hoped for. */
export function accountRefusal(status: unknown, seconds?: unknown): string {
  switch (status) {
    case 'off': return accountErrors.off
    case 'signed_out': return accountErrors.signedOut
    case 'wrong': return accountErrors.code
    case 'expired': return accountErrors.expired
    case 'wait': return `You asked for several codes. Try again in ${minutes(typeof seconds === 'number' ? seconds : 3600)}.`
    case 'administrator': return 'You’re an administrator. Another administrator has to remove that role first.'
    default: return accountErrors.later
  }
}
