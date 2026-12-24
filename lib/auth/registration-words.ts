// Without zod, so the pages that show or check this in the browser do not load it (tests/infrastructure/layout-bundle-weight.test.mjs).
export const registrationModeIds = ['invite_only', 'open', 'closed'] as const
export type RegistrationMode = (typeof registrationModeIds)[number]

export const registrationModes = {
  invite_only: { label: 'Invite only', description: 'New members need a valid invitation for their email address.' },
  open: { label: 'Open registration', description: 'Anyone with a verified email address can create a member account.' },
  closed: { label: 'Registration closed', description: 'New accounts are blocked, including invited accounts. Existing members can still sign in.' },
} satisfies Record<RegistrationMode, { label: string; description: string }>

export const registrationUnavailable = 'Registration is temporarily unavailable.'
export const registrationClosed = 'Registration is currently closed.'
export const invitationRequired = 'Registration requires a valid invitation.'
export const verifiedEmailRequired = 'Use a Google or Discord account with a verified email address.'
