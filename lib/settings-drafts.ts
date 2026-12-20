// Temporary recovery of unsaved profile and Settings text (FT-0263). A draft is what a member typed into an editor and has not saved yet.
// It is kept only so that an accidental Back, Forward, reload or link click does not lose it, and it is thrown away by every normal exit.
//
// What is stored, and why it is safe:
//  - Only the fields named in DRAFT_FIELDS, per editor ("scope"). Nothing else can be written: a value for any other name is ignored on write
//    and dropped on read. No password, token, email address, email-change or sign-in code, invitation, link or other secret is a field.
//  - In sessionStorage, which belongs to one browser tab and ends with it. A draft is never shared with another tab, another browser or the server.
//  - One entry per account and editor (the key carries the account id), so a shared device never offers one member's text to another.
//  - For DRAFT_TTL_MS after the last edit. Older drafts are ignored and removed.
//  - Removed on save, on Cancel/Discard, on sign-out (this tab, or another tab through a timestamp), when the session is gone, and when
//    Settings opens for a different account.
// What is read back is validated as untrusted input (a stale, hand-edited or foreign value is dropped, never used).

export const DRAFT_KEY_PREFIX = 'st:settings-draft:v1:'
/** Shared, by every tab of this browser: the moment of the latest sign-out. A timestamp only, never account data. */
export const SIGNED_OUT_KEY = 'st:settings-draft-signed-out:v1'
export const DRAFT_TTL_MS = 30 * 60 * 1000

/** The allow-list. The three editors of the Account page and, for each, the only fields that may be stored. */
export const DRAFT_FIELDS = {
  username: ['username'],
  bio: ['bio'],
  profile: ['displayName', 'pronouns'],
} as const

export type DraftScope = keyof typeof DRAFT_FIELDS
export type DraftFields<S extends DraftScope> = { [F in (typeof DRAFT_FIELDS)[S][number]]: string }

/** Longest value kept for each field; longer text is cut when stored and a longer stored value is refused when read. */
export const DRAFT_LIMITS: Record<(typeof DRAFT_FIELDS)[DraftScope][number], number> = { username: 64, bio: 1000, displayName: 100, pronouns: 100 }

/** The minimum of Web Storage the drafts need, so tests and the browser use the same code. */
export interface DraftStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  readonly length: number
  key(index: number): string | null
}

const ACCOUNT_ID = /^[A-Za-z0-9-]{1,64}$/
const scopes = Object.keys(DRAFT_FIELDS) as DraftScope[]

export function draftKey(accountId: string | null | undefined, scope: DraftScope): string | null {
  return typeof accountId === 'string' && ACCOUNT_ID.test(accountId) && scopes.includes(scope) ? `${DRAFT_KEY_PREFIX}${accountId}:${scope}` : null
}

/** The stored text for one editor, or null when it is missing, malformed, over the limits, expired, or older than the latest sign-out. */
function validRaw(raw: string | null, scope: DraftScope, now: number, signedOutAt: number): string | null {
  if (!raw) return null
  try {
    const entry: unknown = JSON.parse(raw)
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
    const { v, savedAt, fields } = entry as { v?: unknown; savedAt?: unknown; fields?: unknown }
    if (v !== 1 || typeof savedAt !== 'number' || !Number.isFinite(savedAt)) return null
    if (now - savedAt > DRAFT_TTL_MS || savedAt > now + 60_000 || savedAt <= signedOutAt) return null
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return null
    const names = Object.keys(fields)
    const allowed: readonly string[] = DRAFT_FIELDS[scope]
    if (names.length !== allowed.length || names.some((name) => !allowed.includes(name))) return null
    for (const name of names) {
      const value = (fields as Record<string, unknown>)[name]
      if (typeof value !== 'string' || value.length > DRAFT_LIMITS[name as keyof typeof DRAFT_LIMITS]) return null
    }
    return raw
  } catch {
    return null
  }
}

function parseFields<S extends DraftScope>(raw: string | null): DraftFields<S> | null {
  if (!raw) return null
  const { fields } = JSON.parse(raw) as { fields: DraftFields<S> }
  return fields
}

/** Reads one editor's draft. Only the allow-listed fields come back. */
export function readDraft<S extends DraftScope>(store: DraftStorage, accountId: string | null | undefined, scope: S, now: number, signedOutAt = 0): DraftFields<S> | null {
  const key = draftKey(accountId, scope)
  if (!key) return null
  try {
    return parseFields<S>(validRaw(store.getItem(key), scope, now, signedOutAt))
  } catch {
    return null
  }
}

/** Stores one editor's draft, copying only its allow-listed fields (anything else in `fields` is ignored). Returns whether it was stored. */
export function writeDraft<S extends DraftScope>(store: DraftStorage, accountId: string | null | undefined, scope: S, fields: DraftFields<S>, now: number): boolean {
  const key = draftKey(accountId, scope)
  if (!key) return false
  const kept: Record<string, string> = {}
  for (const name of DRAFT_FIELDS[scope]) {
    const value = (fields as Record<string, unknown>)[name]
    if (typeof value !== 'string') return false
    kept[name] = value.slice(0, DRAFT_LIMITS[name])
  }
  try {
    store.setItem(key, JSON.stringify({ v: 1, savedAt: now, fields: kept }))
    return true
  } catch {
    return false // storage full or refused: recovery is a convenience
  }
}

export function clearDraft(store: DraftStorage, accountId: string | null | undefined, scope: DraftScope): void {
  const key = draftKey(accountId, scope)
  if (!key) return
  try { store.removeItem(key) } catch { /* nothing to clear */ }
}

function draftKeys(store: DraftStorage): string[] {
  const keys: string[] = []
  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index)
    if (key?.startsWith(DRAFT_KEY_PREFIX)) keys.push(key)
  }
  return keys
}

/** Removes every draft of every account (sign-out, session gone, demo reset). */
export function clearAllDrafts(store: DraftStorage): void {
  try { for (const key of draftKeys(store)) store.removeItem(key) } catch { /* nothing to clear */ }
}

/** Removes drafts that belong to another account, are expired, or are malformed. Keeps this account's current ones. */
export function purgeDrafts(store: DraftStorage, accountId: string | null | undefined, now: number, signedOutAt = 0): void {
  try {
    for (const key of draftKeys(store)) {
      const rest = key.slice(DRAFT_KEY_PREFIX.length)
      const separator = rest.lastIndexOf(':')
      const owner = rest.slice(0, separator)
      const scope = rest.slice(separator + 1) as DraftScope
      if (separator < 1 || !scopes.includes(scope) || owner !== accountId || !validRaw(store.getItem(key), scope, now, signedOutAt)) store.removeItem(key)
    }
  } catch { /* storage refused: nothing to purge */ }
}

/** Records a sign-out in shared storage, so a tab that is still open drops its drafts and never offers them again. */
export function markSignedOut(shared: Pick<DraftStorage, 'setItem'>, now: number): void {
  try { shared.setItem(SIGNED_OUT_KEY, String(now)) } catch { /* storage refused */ }
}

export function readSignedOutAt(shared: Pick<DraftStorage, 'getItem'>): number {
  try {
    const value = Number(shared.getItem(SIGNED_OUT_KEY))
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}
