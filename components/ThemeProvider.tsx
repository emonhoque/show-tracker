'use client'

import { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from 'react'

type Theme = 'dark' | 'light'

type ThemeProviderProps = {
  children: React.ReactNode
  defaultTheme?: Theme
  storageKey?: string
}

type ThemeProviderState = {
  theme: Theme
  setTheme: (theme: Theme) => void
}

const initialState: ThemeProviderState = {
  theme: 'light',
  setTheme: () => null,
}

const ThemeProviderContext = createContext<ThemeProviderState>(initialState)

// The stored theme is external state (localStorage). Reading it through
// useSyncExternalStore keeps SSR/hydration on the default theme and switches
// to the stored theme right after hydration, as the previous effect did.
const themeListeners = new Set<() => void>()
function subscribeToTheme(onChange: () => void) {
  themeListeners.add(onChange)
  return () => {
    themeListeners.delete(onChange)
  }
}
function readStoredTheme(storageKey: string): Theme | null {
  const stored = localStorage.getItem(storageKey)
  return stored === 'light' || stored === 'dark' ? stored : null
}

export function ThemeProvider({
  children,
  defaultTheme = 'light',
  storageKey = 'show-tracker-theme',
  ...props
}: ThemeProviderProps) {
  const theme = useSyncExternalStore(
    subscribeToTheme,
    useCallback(() => readStoredTheme(storageKey) ?? defaultTheme, [storageKey, defaultTheme]),
    () => defaultTheme,
  )

  useEffect(() => {
    const root = window.document.documentElement

    root.classList.remove('light', 'dark')
    root.classList.add(theme)
  }, [theme])

  const value = {
    theme,
    setTheme: (theme: Theme) => {
      localStorage.setItem(storageKey, theme)
      themeListeners.forEach((listener) => listener())
    },
  }

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  )
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext)

  if (context === undefined) {
    // Return default values instead of throwing error during SSR
    return {
      theme: 'light' as Theme,
      setTheme: () => {}
    }
  }

  return context
}
