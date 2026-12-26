/**
 * The installation invitation's memory (FC-054, DEC-503): kept in this browser only (localStorage), never in the account,
 * so it is per device and browser, and nothing needs a migration. Pure apart from the storage passed in.
 *
 * - no record: never offered here. The next eligible moment may offer it once.
 * - `snoozed`: seen on screen and not answered, Not now, or the browser's dialog dismissed. No automatic invitation until
 *   `until` (90 days), and then only on a visit (a page load) that began after `until`: never part-way through a visit
 *   that was already open when the 90 days ended.
 * - `never`: Don't ask again. No automatic invitation in this browser again.
 * - `installed`: the browser confirmed installation from here (`appinstalled`). No automatic invitation again. Pressing
 *   Install, accepting the dialog or reading the steps does not count.
 *
 * Settings → This app always offers installation, whatever is recorded here.
 *
 * Storage that cannot be read means no automatic invitation (it could otherwise repeat on every visit); storage that cannot
 * be written means the invitation is not shown, for the same reason.
 */

export const INSTALL_PREFERENCE_KEY = 'show-tracker.install-invitation'
export const COOLDOWN_DAYS = 90
const DAY_MS = 24 * 60 * 60 * 1000
export const COOLDOWN_MS = COOLDOWN_DAYS * DAY_MS

export type InstallPreference =
  | { version: 1; status: 'snoozed'; since: number; until: number }
  | { version: 1; status: 'never'; since: number }
  | { version: 1; status: 'installed'; since: number }

export type PreferenceRead = { ok: true; preference: InstallPreference | null } | { ok: false }

type Readable = Pick<Storage, 'getItem'>
type Writable = Pick<Storage, 'setItem'>

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

function parse(raw: string | null): InstallPreference | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Record<string, unknown>
    if (value?.version !== 1 || !isTime(value.since)) return null
    if (value.status === 'snoozed' && isTime(value.until)) return { version: 1, status: 'snoozed', since: value.since, until: value.until }
    if (value.status === 'never' || value.status === 'installed') return { version: 1, status: value.status, since: value.since }
    return null
  } catch {
    return null // an unreadable record is replaced by the next answer
  }
}

/** Reads the record. `ok: false` when storage is unavailable or throws (private modes, blocked storage). */
export function readPreference(storage: Readable | null | undefined): PreferenceRead {
  if (!storage) return { ok: false }
  try {
    return { ok: true, preference: parse(storage.getItem(INSTALL_PREFERENCE_KEY)) }
  } catch {
    return { ok: false }
  }
}

/** Writes the record; false when storage refuses (quota, privacy settings). */
export function writePreference(storage: Writable | null | undefined, preference: InstallPreference): boolean {
  if (!storage) return false
  try {
    storage.setItem(INSTALL_PREFERENCE_KEY, JSON.stringify(preference))
    return true
  } catch {
    return false
  }
}

export const snoozed = (now: number): InstallPreference => ({ version: 1, status: 'snoozed', since: now, until: now + COOLDOWN_MS })
export const neverAgain = (now: number): InstallPreference => ({ version: 1, status: 'never', since: now })
export const installed = (now: number): InstallPreference => ({ version: 1, status: 'installed', since: now })

/** Whether the record allows an automatic invitation on a visit (page load) that began at `visitStartedAt`. */
export function recordAllowsInvitation(read: PreferenceRead, visitStartedAt: number): boolean {
  if (!read.ok) return false
  const preference = read.preference
  if (!preference) return true
  if (preference.status !== 'snoozed') return false
  return preference.until <= visitStartedAt
}
