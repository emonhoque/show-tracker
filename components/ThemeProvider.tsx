'use client'

import { createContext, useContext, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'
import { useIsClient, useMediaQuery } from '@/lib/hooks/browser-state'
import { isUiKitPath } from '@/lib/supabase/public-paths'
import { appearanceStorageKey, defaultThemeId, normalizeThemePreferences, themeStorageKey, uiKitPreferenceSuffix, type ThemePreferences } from '@/lib/theme-registry'

const preferencesPath = '/api/profile/preferences'
const listeners = new Set<() => void>()
const sessionPreferences = new Map<string, string>()

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  window.addEventListener('storage', onChange)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener('storage', onChange)
  }
}

function readPreference(key: string) {
  const sessionValue = sessionPreferences.get(key)
  if (sessionValue !== undefined) return sessionValue
  try {
    return window.localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

function cachePreferences(preferences: Partial<ThemePreferences>, suffix = '') {
  for (const [key, value] of [
    [themeStorageKey, preferences.theme_id === null ? '' : preferences.theme_id],
    [appearanceStorageKey, preferences.appearance_mode],
  ] as const) {
    if (value === undefined) continue
    try {
      window.localStorage.setItem(key + suffix, value)
      sessionPreferences.delete(key + suffix)
    } catch {
      sessionPreferences.set(key + suffix, value)
    }
  }
  listeners.forEach((listener) => listener())
}

type AccountStatus = 'loading' | 'ready' | 'unavailable'
type ThemeContextValue = {
  theme: 'light' | 'dark'
  preferences: ThemePreferences
  accountStatus: AccountStatus
  savePreferences: (patch: Partial<ThemePreferences>) => Promise<boolean>
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'light',
  preferences: { theme_id: null, appearance_mode: 'system' },
  accountStatus: 'unavailable',
  savePreferences: async () => false,
})

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const path = usePathname()
  const preview = isUiKitPath(path)
  // Every /auth/* route is a pre-authentication page except setup-profile, which only an
  // already-signed-in member reaches and which offers its own appearance selection (P2-15).
  const accountPage = path === '/auth/setup-profile' || (path !== '/auth' && !path.startsWith('/auth/') && !path.startsWith('/dev/'))
  return (
    <PreferencesProvider key={preview ? 'preview' : accountPage ? 'account' : 'auth'} accountPage={accountPage} preview={preview}>
      {children}
    </PreferencesProvider>
  )
}

function PreferencesProvider({ children, accountPage, preview }: { children: React.ReactNode; accountPage: boolean; preview: boolean }) {
  const isClient = useIsClient()
  const suffix = preview ? uiKitPreferenceSuffix : ''
  const storedAppearance = useSyncExternalStore(subscribe, () => readPreference(appearanceStorageKey + suffix), () => '')
  const storedColorTheme = useSyncExternalStore(subscribe, () => readPreference(themeStorageKey + suffix), () => '')
  const [account, setAccount] = useState<ThemePreferences | null>(null)
  const [accountStatus, setAccountStatus] = useState<AccountStatus>(accountPage ? 'loading' : 'unavailable')
  const prefersDark = useMediaQuery('(prefers-color-scheme: dark)')

  const preferences = account ?? normalizeThemePreferences({ theme_id: storedColorTheme, appearance_mode: storedAppearance })
  const theme = preferences.appearance_mode === 'system' ? (prefersDark ? 'dark' : 'light') : preferences.appearance_mode
  const colorTheme = preferences.theme_id ?? defaultThemeId

  useEffect(() => {
    if (!accountPage) return
    const abort = new AbortController()
    fetch(preferencesPath, { signal: abort.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Account preferences unavailable')
        const value = normalizeThemePreferences(await response.json())
        if (abort.signal.aborted) return
        setAccount(value)
        setAccountStatus('ready')
        cachePreferences(value)
      })
      .catch(() => {
        if (!abort.signal.aborted) setAccountStatus('unavailable')
      })
    return () => abort.abort()
  }, [accountPage])

  useLayoutEffect(() => {
    if (!isClient) return
    const root = document.documentElement
    root.dataset.colorTheme = colorTheme
    root.classList.toggle('dark', theme === 'dark')
    root.classList.toggle('light', theme === 'light')
  }, [colorTheme, isClient, theme])

  async function savePreferences(patch: Partial<ThemePreferences>) {
    if (accountStatus === 'loading') return false
    if (!account) {
      cachePreferences(patch, suffix)
      return true
    }
    setAccount({ ...account, ...patch })
    try {
      const response = await fetch(preferencesPath, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!response.ok) throw new Error('Account preferences could not be saved')
      const saved = normalizeThemePreferences(await response.json())
      setAccount(saved)
      cachePreferences(saved)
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
