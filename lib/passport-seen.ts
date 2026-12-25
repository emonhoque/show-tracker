// Which stamps a member has already seen being stamped. Kept on their account (FT-0381, DEC-892), so it follows them to every device
// and survives signing out. It decides only what is animated: a record that cannot be read means every stamp simply appears.

/** Where 2.2.0 kept the record, one per account in this browser. Nothing reads it now; sign-out still removes it. */
export const SEEN_KEY_PREFIX = 'st:passport-seen:v1:'
/** At most this many stamps are pressed in a row when a page is shown; any others on it are just there. */
export const STAMPS_IN_A_ROW = 3
const ROUTE = '/api/profile/passport-stamps'
/** A booklet waits no longer than this for its record. */
const READ_WAIT = 3000

/** The venue keys already pressed, empty for a member who has never watched one; 'unknown': the record could not be read. */
export type SeenRecord = ReadonlySet<string> | 'unknown'

/** What was pressed in this tab, so a page opened again before the account has answered presses nothing twice. */
let here: { accountId: string; keys: Set<string> } | null = null
let unsent: string[] = []

export function parseSeen(value: unknown): SeenRecord {
  return Array.isArray(value) && value.every((key) => typeof key === 'string') ? new Set(value as string[]) : 'unknown'
}

/** The stamps still to be pressed, of the member's venues: their page shows them only then. */
export function planMoments(record: SeenRecord, keys: readonly string[]): Set<string> {
  return record === 'unknown' ? new Set() : new Set(keys.filter((key) => !record.has(key)))
}

/** Of the waiting stamps on the pages now shown (in page order): the ones to press, and the ones that simply appear. */
export function splitDue(shown: readonly string[], waiting: ReadonlySet<string>): { press: string[]; appear: string[] } {
  const due = shown.filter((key) => waiting.has(key))
  return { press: due.slice(0, STAMPS_IN_A_ROW), appear: due.slice(STAMPS_IN_A_ROW) }
}

export async function readSeen(accountId: string): Promise<SeenRecord> {
  try {
    const response = await fetch(ROUTE, { cache: 'no-store', signal: AbortSignal.timeout(READ_WAIT) })
    if (!response.ok) return 'unknown'
    const record = parseSeen((await response.json()).stamped)
    if (record === 'unknown' || here?.accountId !== accountId) return record
    return new Set([...record, ...here.keys])
  } catch { return 'unknown' }
}

/** Records one pressed stamp. Those pressed together are sent together. */
export function writeSeen(accountId: string, key: string): void {
  if (here?.accountId !== accountId) here = { accountId, keys: new Set() }
  here.keys.add(key)
  if (!unsent.length) queueMicrotask(send)
  unsent.push(key)
}

function send() {
  const keys = unsent.splice(0, 500)
  if (unsent.length) queueMicrotask(send)
  // A lost write only means this stamp is pressed once more another time.
  void fetch(ROUTE, { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, body: JSON.stringify({ keys }) }).catch(() => {})
}

/** Removes what this browser holds about any account (sign-out). */
export function clearAllPassportSeen(): void {
  here = null
  unsent = []
  try {
    const { localStorage } = window
    for (const key of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))) if (key?.startsWith(SEEN_KEY_PREFIX)) localStorage.removeItem(key)
  } catch { /* nothing is stored where storage is blocked */ }
}
