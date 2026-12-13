import 'server-only'
// Demo Mode only (TD-01b). Binds the demo Supabase fetch to the current request's cookies: the visitor's workspace and
// journal are read once per request and every change is written back to the visitor's cookies. In a Server Component,
// where cookies are read-only, a change lasts for that render only (nothing the application renders writes data).
import { cookies } from 'next/headers'
import { fitJournal, emptyJournal, type Journal } from './journal'
import {
  JOURNAL_MAX_CHUNKS, WORKSPACE_COOKIE, decodeJournal, decodeWorkspace, demoCookieOptions, encodeJournal, encodeWorkspace,
  journalCookieName, journalFits, workspaceExpiry, type Workspace,
} from './session'
import { createDemoFetch, type VisitorContext } from './supabase-fetch'
import * as engine from './engine'

/** Audit history may be forgotten oldest-first when a visitor's journal reaches its budget; nothing references it. */
const EVICTABLE = new Set(['private.audit_events', 'private.audit_changes'])

type CookieStore = Awaited<ReturnType<typeof cookies>>
const contexts = new WeakMap<CookieStore, VisitorContext>()

const remainingSeconds = (workspace: Workspace) => Math.max(0, Math.floor((workspaceExpiry(workspace).getTime() - Date.now()) / 1000))

export function writeJournalCookies(store: CookieStore, workspace: Workspace, journal: Journal) {
  const chunks = encodeJournal(workspace, journal) ?? []
  const options = demoCookieOptions(remainingSeconds(workspace))
  for (let i = 0; i < JOURNAL_MAX_CHUNKS; i++) {
    const name = journalCookieName(i)
    if (i < chunks.length) store.set(name, chunks[i], options)
    else if (store.has(name)) store.delete(name)
  }
}

export function writeWorkspaceCookie(store: CookieStore, workspace: Workspace) {
  store.set(WORKSPACE_COOKIE, encodeWorkspace(workspace), demoCookieOptions(remainingSeconds(workspace)))
}

export function readJournal(store: { get(name: string): { value: string } | undefined }, workspace: Workspace | null): Journal {
  if (!workspace) return emptyJournal()
  return decodeJournal(workspace, Array.from({ length: JOURNAL_MAX_CHUNKS }, (_, i) => store.get(journalCookieName(i))?.value))
}

/** The visitor context for this request (one per request; later writes in the same request see earlier ones). */
export async function serverVisitorContext(): Promise<VisitorContext> {
  const store = await cookies()
  const existing = contexts.get(store)
  if (existing) return existing
  const workspace = decodeWorkspace(store.get(WORKSPACE_COOKIE)?.value)
  const context: VisitorContext = {
    workspace,
    journal: readJournal(store, workspace),
    saveJournal(next) {
      if (!context.workspace) return false
      const fitted = fitJournal(next, EVICTABLE, (j) => journalFits(context.workspace!, j))
      if (!fitted) return false
      context.journal = fitted
      try { writeJournalCookies(store, context.workspace, fitted) } catch { /* Server Component: read-only cookies */ }
      return true
    },
    saveWorkspace(next) {
      context.workspace = next
      try { writeWorkspaceCookie(store, next) } catch { /* Server Component: read-only cookies */ }
    },
    database: engine,
  }
  contexts.set(store, context)
  return context
}

export const demoServerFetch = createDemoFetch(serverVisitorContext)
