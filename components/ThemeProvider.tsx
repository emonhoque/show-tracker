'use client'

import { createContext, useContext, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { isLegalPath, isUiKitPath } from '@/lib/supabase/public-paths'
import {
  appearanceStorageKey,
  defaultThemeId,
  defaultThemePreferences,
  isAppearanceMode,
  isThemeId,
  normalizeThemePreferences,
  themeStorageKey,
  uiKitPreferenceSuffix,
  type ThemePreferences,
} from '@/lib/theme-registry'

// The document is rendered with the right appearance by the server (app/layout.tsx, from the account-keyed
// cookie that the proxy maintains). This provider owns the live state after that: it confirms the account's
// preferences, saves changes, keeps <html> in step with client-side changes, and resolves "system" for
// components that need a concrete light or dark value.

const preferencesPath = '/api/profile/preferences'

// The dev-only UI Kit has no account. Its preview keeps a device-local choice that its frames share.
const previewListeners = new Set<() => void>()
const previewSession = new Map<string, string>()

function subscribePreview(onChange: () => void) {
  previewListeners.add(onChange)
  window.addEventListener('storage', onChange)
  return () => {
    previewListeners.delete(onChange)
    window.removeEventListener('storage', onChange)
  }
}

function readPreview(key: string) {
  const sessionValue = previewSession.get(key)
  if (sessionValue !== undefined) return sessionValue
  try {
    return window.localStorage.getItem(key + uiKitPreferenceSuffix) ?? ''
  } catch {
    return ''
  }
}

function writePreview(preferences: ThemePreferences) {
  for (const [key, value] of [
    [themeStorageKey, preferences.theme_id ?? ''],
    [appearanceStorageKey, preferences.appearance_mode],
  ] as const) {
    try {
      window.localStorage.setItem(key + uiKitPreferenceSuffix, value)
      previewSession.delete(key)
    } catch {
      previewSession.set(key, value)
    }
  }
  previewListeners.forEach((listener) => listener())
}

// A UI Kit theme-workshop frame pins one theme and appearance in its URL (?theme=…&appearance=…), so the kit can
// show every theme side by side. Only kit paths read it, and only a complete, valid pair counts.
const subscribeNever = () => () => {}
function pinnedPreview(search: string): ThemePreferences | null {
  const params = new URLSearchParams(search)
  const theme = params.get('theme')
  const mode = params.get('appearance')
  return isThemeId(theme) && isAppearanceMode(mode) ? { theme_id: theme, appearance_mode: mode } : null
}

type AccountStatus = 'loading' | 'ready' | 'unavailable'

// The root layout can confirm the account's preferences itself: it reads them with the account's own profile row on every full
// load (lib/auth/account.ts), and again whenever the page is refreshed. When that read matches the cookie the document was rendered from,
// the confirmation request below is unnecessary. Each such read is trusted once: a later remount (after a legal or sign-in page) has only
// the old one and asks the server, and so does a page on which a choice was saved, which a read under way at that moment may not have seen.
const layoutReadsUsed = new WeakSet<ThemePreferences>()
let savedHere = false
type ThemeContextValue = {
  theme: 'light' | 'dark'
  preferences: ThemePreferences
  accountStatus: AccountStatus
  savePreferences: (patch: Partial<ThemePreferences>) => Promise<boolean>
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'light',
  preferences: defaultThemePreferences,
  accountStatus: 'unavailable',
  savePreferences: async () => false,
})

export function ThemeProvider({ children, initialPreferences, accountConfirmed = false }: {
  children: React.ReactNode
  /** The signed-in member's preferences as rendered by the server, or null when there is no account cache. */
  initialPreferences: ThemePreferences | null
  /** The server read these preferences from the account itself on this load, and the cookie already says the same. */
  accountConfirmed?: boolean
}) {
  const path = usePathname()
  const preview = isUiKitPath(path)
  // Every /auth/* route is a pre-authentication page except the two onboarding screens, which only an
  // already-signed-in member reaches and which start with appearance selection (P2-15, MAINT-16). The public
  // privacy policy and terms of service are not account pages either: they keep the appearance the server rendered.
  const accountPage = path === '/auth/setup-profile' || path === '/auth/username'
    || (path !== '/auth' && !path.startsWith('/auth/') && !path.startsWith('/dev/') && !isLegalPath(path))
  return (
    <PreferencesProvider key={preview ? 'preview' : accountPage ? 'account' : 'auth'} accountPage={accountPage} preview={preview}
      initialPreferences={initialPreferences} accountConfirmed={accountConfirmed}>
      {children}
    </PreferencesProvider>
  )
}

function PreferencesProvider({ children, accountPage, preview, initialPreferences, accountConfirmed }: {
  children: React.ReactNode
  accountPage: boolean
  preview: boolean
  initialPreferences: ThemePreferences | null
  accountConfirmed: boolean
}) {
  const storedAppearance = useSyncExternalStore(subscribePreview, () => readPreview(appearanceStorageKey), () => '')
  const storedColorTheme = useSyncExternalStore(subscribePreview, () => readPreview(themeStorageKey), () => '')
  const [account, setAccount] = useState<ThemePreferences | null>(initialPreferences)
  // Session-only choice while the account's preferences are unavailable (not saved anywhere).
  const [unsynced, setUnsynced] = useState<ThemePreferences | null>(null)
  const [accountStatus, setAccountStatus] = useState<AccountStatus>(accountPage ? 'loading' : 'unavailable')
  const prefersDark = useMediaQuery('(prefers-color-scheme: dark)')
  const previewSearch = useSyncExternalStore(subscribeNever, () => (preview ? window.location.search : ''), () => '')
  const pinned = preview ? pinnedPreview(previewSearch) : null

  // The server re-rendered with different preferences (sign-in or account switch): follow it.
  const initialKey = initialPreferences ? `${initialPreferences.theme_id ?? ''}|${initialPreferences.appearance_mode}` : ''
  const [seenInitialKey, setSeenInitialKey] = useState(initialKey)
  if (seenInitialKey !== initialKey) {
    setSeenInitialKey(initialKey)
    setAccount(initialPreferences)
    setUnsynced(null)
  }

  const preferences = pinned
    ?? account
    ?? unsynced
    ?? (preview ? normalizeThemePreferences({ theme_id: storedColorTheme, appearance_mode: storedAppearance }) : defaultThemePreferences)
  const theme = preferences.appearance_mode === 'system' ? (prefersDark ? 'dark' : 'light') : preferences.appearance_mode
  const colorTheme = preferences.theme_id ?? defaultThemeId

  // Confirm with the account (other devices may have changed it). The response also refreshes the cookie.
  useEffect(() => {
    if (!accountPage) return
    // The layout already read these preferences from the account on this load: no request needed. Marked ready
    // after the first render, like the answer of the request it replaces, so that render matches the server's.
    if (accountConfirmed && initialPreferences && !savedHere && !layoutReadsUsed.has(initialPreferences)) {
      layoutReadsUsed.add(initialPreferences)
      let cancelled = false
      void Promise.resolve().then(() => {
        if (cancelled) return
        setAccount(initialPreferences)
        setAccountStatus('ready')
      })
      return () => { cancelled = true }
    }
    const abort = new AbortController()
    fetch(preferencesPath, { signal: abort.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Account preferences unavailable')
        const value = normalizeThemePreferences(await response.json())
        if (abort.signal.aborted) return
        setAccount(value)
        setAccountStatus('ready')
      })
      .catch(() => {
        if (!abort.signal.aborted) setAccountStatus('unavailable')
      })
    return () => abort.abort()
  }, [accountPage, accountConfirmed, initialPreferences])

  // Server-rendered values already match on first render; this only applies later, client-side changes.
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.colorTheme = colorTheme
    root.dataset.appearance = preferences.appearance_mode
  }, [colorTheme, preferences.appearance_mode])

  async function savePreferences(patch: Partial<ThemePreferences>) {
    if (accountStatus === 'loading') return false
    if (!account) {
      const next = { ...preferences, ...patch }
      if (preview) writePreview(next)
      else setUnsynced(next)
      return true
    }
    setAccount({ ...account, ...patch })
    savedHere = true
    try {
      const response = await fetch(preferencesPath, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!response.ok) throw new Error('Account preferences could not be saved')
      setAccount(normalizeThemePreferences(await response.json()))
      return true
    } catch {
      setAccount(account)
      return false
    }
  }

  return (
    <ThemeContext.Provider value={{ theme, preferences, accountStatus, savePreferences }}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme() {
  return useContext(ThemeContext)
}
