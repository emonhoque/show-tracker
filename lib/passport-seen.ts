// Which stamps a member has already seen being stamped. Kept in this browser only, never in the account, one record per account (the key
// carries the account id, so a shared device never mixes two members); sign-out removes every record (lib/sign-out-client.ts). It decides
// only what is animated: a lost or unreadable record means every stamp simply appears.

export const SEEN_KEY_PREFIX = 'st:passport-seen:v1:'
/** At most this many stamps are pressed in a row when a page is shown; any others on it are just there. */
export const STAMPS_IN_A_ROW = 3

/** null: this member has never opened the booklet here. 'unknown': there is a record that cannot be read, or no storage. */
export type SeenRecord = ReadonlySet<string> | null | 'unknown'

export function parseSeen(raw: string | null): SeenRecord {
  if (raw === null) return null
  try {
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value) && value.every((key) => typeof key === 'string') ? new Set(value as string[]) : 'unknown'
  } catch { return 'unknown' }
}

export interface StampMoments {
  /** Stamps that are still to be pressed: their page shows them only then. */
  waiting: Set<string>
  /** The first ever opening: the booklet turns to this one by itself. */
  turnTo: string | null
}

/** `keys` are the member's venues, `newest` the last one they first visited. */
export function planMoments(record: SeenRecord, keys: readonly string[], newest: string | null): StampMoments {
  if (record === 'unknown') return { waiting: new Set(), turnTo: null }
  if (record === null) return { waiting: new Set(newest ? [newest] : []), turnTo: newest }
  return { waiting: new Set(keys.filter((key) => !record.has(key))), turnTo: null }
}

/** Of the waiting stamps on the pages now shown (in page order): the ones to press, and the ones that simply appear. */
export function splitDue(shown: readonly string[], waiting: ReadonlySet<string>): { press: string[]; appear: string[] } {
  const due = shown.filter((key) => waiting.has(key))
  return { press: due.slice(0, STAMPS_IN_A_ROW), appear: due.slice(STAMPS_IN_A_ROW) }
}

export function readSeen(accountId: string): SeenRecord {
  try { return parseSeen(window.localStorage.getItem(SEEN_KEY_PREFIX + accountId)) } catch { return 'unknown' }
}

export function writeSeen(accountId: string, seen: Iterable<string>): void {
  try { window.localStorage.setItem(SEEN_KEY_PREFIX + accountId, JSON.stringify([...seen])) } catch { /* blocked or full: the stamps appear without the moment */ }
}

/** Removes every account's record from this browser (sign-out). */
export function clearAllPassportSeen(): void {
  try {
    const { localStorage } = window
    for (const key of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))) if (key?.startsWith(SEEN_KEY_PREFIX)) localStorage.removeItem(key)
  } catch { /* nothing is stored where storage is blocked */ }
}
