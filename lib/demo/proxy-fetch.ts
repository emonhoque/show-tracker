// Demo Mode only (TD-01b). The demo Supabase fetch for the proxy (proxy.ts). The proxy verifies the session and refreshes
// it; it has no database here, so its few profile reads fail and the proxy's existing fallbacks apply (no onboarding
// redirect, appearance from the page). The demo's sign-in sets the onboarding and appearance cookies those reads replace.
import type { NextRequest } from 'next/server'
import { emptyJournal } from './journal'
import { WORKSPACE_COOKIE, decodeWorkspace } from './session'
import { createDemoFetch } from './supabase-fetch'

export function demoProxyFetch(request: NextRequest): typeof fetch {
  return createDemoFetch(async () => ({
    workspace: decodeWorkspace(request.cookies.get(WORKSPACE_COOKIE)?.value),
    journal: emptyJournal(),
    saveJournal: () => false,
    saveWorkspace: () => {},
    database: null,
  }))
}
