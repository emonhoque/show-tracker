'use client'

import { useState } from 'react'
import { ErrorState } from '@/components/ui/state-panel'
import { defaultThemeId, themeStyleSheet } from '@/lib/theme-registry'
import './globals.css'

/** When the frame around the pages fails there is no layout left, so this draws its own document, in the look the member had. */
export default function GlobalError({ retry }: { retry: () => void }) {
  const [look] = useState(() => {
    const { colorTheme, appearance } = typeof document === 'undefined' ? {} as DOMStringMap : document.documentElement.dataset
    return { theme: colorTheme ?? defaultThemeId, appearance: appearance ?? 'system' }
  })
  return (
    <html lang="en" data-color-theme={look.theme} data-appearance={look.appearance} suppressHydrationWarning>
      <head>
        <title>Something went wrong - Show Tracker</title>
        <style>{themeStyleSheet()}</style>
      </head>
      <body className="font-sans antialiased">
        <main id="main-content" tabIndex={-1} className="mx-auto flex min-h-dvh max-w-[var(--app-content-width)] flex-col items-center justify-center px-4 py-8">
          <ErrorState title="Show Tracker could not be shown" titleAs="h1" description="Something went wrong while loading it."
            onRetry={() => retry()} className="w-full max-w-lg" />
        </main>
      </body>
    </html>
  )
}
