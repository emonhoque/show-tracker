// The browser side of temporary Settings drafts (lib/settings-drafts.ts holds the rules): this tab's sessionStorage for the drafts and
// localStorage only for the sign-out timestamp. Every function is a no-op on the server and where storage is unavailable.
import {
  SIGNED_OUT_KEY, clearAllDrafts, clearDraft, markSignedOut, purgeDrafts, readDraft, readSignedOutAt, writeDraft,
  type DraftFields, type DraftScope, type DraftStorage,
} from '@/lib/settings-drafts'

// The one thing kept in localStorage besides the sign-out time: an unfinished import review. It goes with the session like the drafts.
import { dropSavedReview } from '@/lib/show-import/recovery'

const area = (name: 'sessionStorage' | 'localStorage'): DraftStorage | null => {
  try { return typeof window === 'undefined' ? null : window[name] } catch { return null }
}

/** Set when another tab signed out: this tab's editors keep their text on screen but stop storing it. */
let signedOutElsewhere = false

/** This account's draft for one editor, or null. */
export function readSettingsDraft<S extends DraftScope>(accountId: string | null | undefined, scope: S): DraftFields<S> | null {
  const session = area('sessionStorage')
  const shared = area('localStorage')
  return session ? readDraft(session, accountId, scope, Date.now(), shared ? readSignedOutAt(shared) : 0) : null
}

/** Keeps what the member has typed so far. Called on each edit, so the lifetime counts from the latest change. */
export function saveSettingsDraft<S extends DraftScope>(accountId: string | null | undefined, scope: S, fields: DraftFields<S>): void {
  const session = area('sessionStorage')
  if (session && !signedOutElsewhere) writeDraft(session, accountId, scope, fields, Date.now())
}

/** Saved, cancelled or discarded: nothing is left to recover. */
export function discardSettingsDraft(accountId: string | null | undefined, scope: DraftScope): void {
  const session = area('sessionStorage')
  if (session) clearDraft(session, accountId, scope)
}

/** Sign-out, a lost session or a demo reset: every draft of every account goes, and other tabs are told. */
export function discardAllSettingsDrafts(): void {
  const session = area('sessionStorage')
  const shared = area('localStorage')
  if (session) clearAllDrafts(session)
  if (shared) markSignedOut(shared, Date.now())
  dropSavedReview(shared)
}

/** Opening Settings: drop other accounts' drafts and expired ones, and start listening for a sign-out in another tab. Returns the cleanup. */
export function startSettingsDrafts(accountId: string | null | undefined): () => void {
  const session = area('sessionStorage')
  const shared = area('localStorage')
  signedOutElsewhere = false // Settings opening means a session exists here
  if (session) purgeDrafts(session, accountId, Date.now(), shared ? readSignedOutAt(shared) : 0)
  if (typeof window === 'undefined') return () => {}
  const storage = (event: StorageEvent) => {
    if (event.key !== SIGNED_OUT_KEY) return
    signedOutElsewhere = true
    if (session) clearAllDrafts(session)
  }
  window.addEventListener('storage', storage)
  return () => window.removeEventListener('storage', storage)
}
