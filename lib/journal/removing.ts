import { codeOf, type ErrorCode, type JournalApi } from './client'
import { dropDraft } from './drafts'
import { forgetCard } from './open'
import { unshelveCard } from './shelf'

// Deleting a card. For a few seconds it is only hidden, and Undo brings it back; the server is asked after that, or when the page closes.

export const UNDO_MS = 5000

export interface Removing { hidden: ReadonlySet<string>; /** Raised when a card is gone for good. */ done: number }
let now: Removing = { hidden: new Set(), done: 0 }
const listeners = new Set<() => void>(), waiting = new Map<string, () => Promise<void>>()
const tell = (next: Removing) => { now = next; for (const listener of listeners) listener() }
const without = (id: string) => new Set([...now.hidden].filter((other) => other !== id))

export const onRemoving = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const readRemoving = () => now

/** Hides the card and deletes it a little later. The answer is Undo. */
export function removeLater(card: { id: string; revision: number }, api: JournalApi, onFailed: (why: ErrorCode) => void): () => void {
  const { id, revision } = card
  const carryOut = async () => {
    if (!waiting.delete(id)) return
    clearTimeout(timer)
    try {
      await api.remove(id, revision).catch((error) => { if (codeOf(error) !== 'not_found') throw error })
      await dropDraft(id).catch(() => {})
      forgetCard()
      unshelveCard()
      tell({ hidden: without(id), done: now.done + 1 })
    } catch (error) {
      forgetCard()
      tell({ ...now, hidden: without(id) })
      onFailed(codeOf(error))
    }
  }
  const timer = setTimeout(() => void carryOut(), UNDO_MS)
  waiting.set(id, carryOut)
  tell({ ...now, hidden: new Set([...now.hidden, id]) })
  if (waiting.size === 1) window.addEventListener('pagehide', () => { for (const run of [...waiting.values()]) void run() }, { once: true })
  return () => { if (waiting.delete(id)) { clearTimeout(timer); tell({ ...now, hidden: without(id) }) } }
}
