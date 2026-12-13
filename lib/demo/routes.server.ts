import 'server-only'
// Demo Mode only (TD-01b). Starting and resetting a visitor's demo. Used by app/auth/demo/route.ts and
// app/auth/demo/reset/route.ts, which return 404 outside Demo Mode.
import { cookies } from 'next/headers'
import { NextResponse, type NextRequest } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { DEMO_SUPABASE_URL } from '@/lib/supabase/project-guard'
import { fetchAppearancePreferences } from '@/lib/auth/appearance'
import { appearanceCookie, appearanceCookieName } from '@/lib/theme-registry'
import { USERNAME_GATE_COOKIE, usernameGateCookie } from '@/lib/username-gate'
import { safeNextPath } from '@/lib/auth/redirect'
import { DEMO_ROLES, type DemoRole } from './accounts'
import { emptyJournal } from './journal'
import { WORKSPACE_COOKIE, decodeWorkspace, issueSession, newWorkspace, userObject, type UserRecord } from './session'
import { readJournal, serverVisitorContext, writeJournalCookies, writeWorkspaceCookie } from './supabase.server'
import { readAuthUser } from './engine'

/**
 * The demo's CSRF check for its two form posts. A browser names the posting page's origin, or (the sign-in pages send
 * `Referrer-Policy: no-referrer`, so Chromium sends `Origin: null`) marks the request with `Sec-Fetch-Site`, which pages
 * cannot set. Anything cross-site, or without either signal, is refused.
 */
export function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin')
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host
  if (origin && origin !== 'null') {
    try { return new URL(origin).host === host } catch { return false }
  }
  return request.headers.get('sec-fetch-site') === 'same-origin'
}

const redirectTo = (request: NextRequest, path: string) => {
  const url = request.nextUrl.clone()
  const [pathname, search = ''] = path.split('?')
  url.pathname = pathname
  url.search = search ? `?${search}` : ''
  return NextResponse.redirect(url, 303)
}

/** Signs the visitor in as a demo account, creating their private workspace first if they have none (or it expired). */
export async function startDemo(request: NextRequest, role: DemoRole, next: string | null): Promise<NextResponse> {
  const store = await cookies()
  const context = await serverVisitorContext()
  let workspace = decodeWorkspace(store.get(WORKSPACE_COOKIE)?.value)
  if (!workspace) {
    workspace = newWorkspace()
    writeWorkspaceCookie(store, workspace)
    writeJournalCookies(store, workspace, emptyJournal())
    context.workspace = workspace
    context.journal = emptyJournal()
  } else {
    context.workspace = workspace
    context.journal = readJournal(store, workspace)
  }
  const account = DEMO_ROLES[role]
  const record = await readAuthUser(context.journal, account.id)
  if (!record) return redirectTo(request, '/auth/login?error=demo_unavailable')
  const session = issueSession(workspace, userObject(record as unknown as UserRecord), DEMO_SUPABASE_URL)
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token })
  if (error) return redirectTo(request, '/auth/login?error=demo_unavailable')
  await carryVisitorAppearance(supabase, workspace.last, account.id)
  if (workspace.last !== account.id) {
    workspace = { ...workspace, last: account.id }
    context.saveWorkspace(workspace)
  }
  // The cookies the proxy would otherwise set from database reads it cannot make in Demo Mode.
  const preferences = await fetchAppearancePreferences(supabase, account.id)
  if (preferences) {
    const cookie = appearanceCookie(account.id, preferences)
    store.set(cookie.name, cookie.value, cookie.options)
  } else store.delete(appearanceCookieName)
  const gate = usernameGateCookie(account.id)
  store.set(gate.name, gate.value, gate.options)
  return redirectTo(request, safeNextPath(next))
}

const isDemoAccountId = (id: unknown): id is string => Object.values(DEMO_ROLES).some((role) => role.id === id)

/**
 * Both demo accounts start without a chosen appearance, so a visitor's first visit opens the application's own
 * introduction with "Choose your look" (D-02). When the visitor then switches accounts, the account they used last
 * hands over its appearance, and the introduction they have already seen is claimed for this account too. Both writes
 * go through the signed-in account's own permissions (its own profile row, public.claim_introduction), into this
 * visitor's private copy only. Best effort: a failure leaves the defaults.
 */
async function carryVisitorAppearance(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, previous: string | undefined, current: string) {
  if (!isDemoAccountId(previous) || previous === current) return
  try {
    const { data: prior } = await supabase.from('profiles').select('theme_id, appearance_mode').eq('id', previous).maybeSingle()
    if (prior) await supabase.from('profiles').update({ theme_id: prior.theme_id, appearance_mode: prior.appearance_mode }).eq('id', current)
    await supabase.rpc('claim_introduction')
  } catch { /* the defaults stay */ }
}

/** Discards this visitor's changes and session (both accounts) and starts a fresh workspace on the next sign-in. */
export async function resetDemo(request: NextRequest): Promise<NextResponse> {
  const store = await cookies()
  const supabase = await createSupabaseServerClient()
  await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
  for (const cookie of store.getAll()) {
    if (cookie.name.startsWith('st-demo-') || cookie.name.startsWith('sb-')) store.delete(cookie.name)
  }
  store.delete(appearanceCookieName)
  store.delete(USERNAME_GATE_COOKIE)
  return redirectTo(request, '/auth/login?notice=demo_reset')
}
