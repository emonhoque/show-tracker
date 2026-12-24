// MAINT-01 username rules (DEC-137). The database enforces every rule (MIG-020: format, reserved names, single
// ownership of every name ever held, 10 usernames per account); this module gives the form the same answers first.
// RESERVED_USERNAMES must equal private.is_reserved_username in the migration (tests/community/identities-profiles.test.mjs).

export const USERNAME_PATTERN = /^[a-z0-9_]{3,24}$/

export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  'about', 'abuse', 'account', 'accounts', 'admin', 'admins', 'administrator', 'administrators', 'anonymous', 'api',
  'app', 'artist', 'artists', 'auth', 'billing', 'bot', 'calendar', 'callback', 'contact', 'dashboard', 'deleted',
  'dev', 'discord', 'edit', 'everyone', 'guest', 'help', 'home', 'info', 'login', 'logout', 'me', 'member', 'members',
  'merch', 'mod', 'moderator', 'moderators', 'music', 'new', 'no_reply', 'noreply', 'null', 'official', 'owner',
  'postmaster', 'privacy', 'profile', 'profiles', 'recap', 'register', 'root', 'security', 'series', 'service',
  'settings', 'setup', 'show', 'shows', 'show_tracker', 'showtracker', 'signin', 'signout', 'signup', 'spotify',
  'staff', 'superuser', 'support', 'sysadmin', 'system', 'team', 'terms', 'undefined', 'unknown', 'user', 'username',
  'users', 'venue', 'venues', 'webmaster', 'www',
])

export const USERNAME_HELP = '3 to 24 letters, numbers or underscores. Not case-sensitive.'

export type UsernameCheck =
  | { ok: true; username: string }
  | { ok: false; reason: 'invalid' | 'reserved'; message: string }

/** Trims and lower-cases (the stored form), then checks format and the reserved list. */
export function normalizeUsername(input: unknown): UsernameCheck {
  const username = typeof input === 'string' ? input.trim().toLowerCase() : ''
  if (!USERNAME_PATTERN.test(username)) {
    if (/\s/.test(username)) return { ok: false, reason: 'invalid', message: 'Usernames cannot contain spaces.' }
    if (username.length > 0 && username.length < 3) return { ok: false, reason: 'invalid', message: 'Usernames are at least 3 characters.' }
    if (username.length > 24) return { ok: false, reason: 'invalid', message: 'Usernames are at most 24 characters.' }
    return { ok: false, reason: 'invalid', message: 'Use only letters, numbers and underscores (3 to 24).' }
  }
  if (RESERVED_USERNAMES.has(username)) return { ok: false, reason: 'reserved', message: 'That username is reserved. Choose another.' }
  return { ok: true, username }
}

/**
 * A username made from a display name, offered during setup until the member types their own. Accents are dropped and
 * everything else that is not allowed becomes an underscore. Empty when the name leaves too little to use.
 */
export function suggestUsername(name: string): string {
  const username = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+/, '').slice(0, 24).replace(/_+$/, '')
  return username.length < 3 ? '' : username
}

export type UsernameAvailability = 'available' | 'current' | 'taken' | 'reserved' | 'invalid'

/** Message for a failed set_my_username call (PostgREST error), never revealing who holds a name. */
export function usernameSaveError(error: { code?: string; hint?: string | null } | null | undefined): string {
  if (error?.code === '23505' || error?.hint === 'taken') return 'That username is taken. Choose another.'
  if (error?.hint === 'reserved') return 'That username is reserved. Choose another.'
  if (error?.code === '22023' || error?.code === '23514') return 'Use only letters, numbers and underscores (3 to 24).'
  if (error?.code === '54000' || error?.hint === 'limit') return 'You have used all 10 usernames this account can hold. Ask an administrator for help.'
  if (error?.code === '40001') return 'Your username changed at the same moment elsewhere. Try again.'
  return 'Could not save your username. Try again.'
}

/**
 * The page a member returns to after onboarding: a same-origin path that is not part of authentication itself, so the
 * onboarding page can never redirect back to itself (no loop).
 */
export function onboardingReturnPath(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\') || /[\u0000-\u001f]/.test(next)) return '/'
  if (next === '/auth' || next.startsWith('/auth/') || next.startsWith('/auth?') || next.startsWith('/api/')) return '/'
  return next
}
