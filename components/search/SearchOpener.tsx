'use client'

// What opens the global search (GlobalSearch.tsx). Every page carries this part, so it stays small: the dialog itself comes after the page
// has loaded, or with the first press.
//   GlobalSearchProvider  mounted once by the application shell: owns the dialog and Ctrl+K / Command+K.
//   GlobalSearchButton    a trigger, placed wherever an entry point belongs.

import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Search } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import type { SearchGroup } from '@/lib/global-search'
import { loadLater } from '@/lib/load-later'
import { cn } from '@/lib/utils'

export type SearchLoader = (query: string, signal: AbortSignal) => Promise<SearchGroup[]>

const { Part: SearchDialog, load: loadSearch } = loadLater(() => import('@/components/GlobalSearch').then((module) => module.GlobalSearchDialog))

const OpenSearch = createContext<() => void>(() => {})

export function GlobalSearchProvider({ children, load }: { children: React.ReactNode; load?: SearchLoader }) {
  const pathname = usePathname()
  const [state, setState] = useState({ open: false, pathname })
  // Arriving anywhere else closes the search, including when a guard held the link and let it go later.
  if (state.pathname !== pathname) setState({ open: false, pathname })
  const open = useCallback(() => {
    setState((previous) => ({ ...previous, open: true }))
    // Pressed before it was there: it opens as soon as it is, and a failed load leaves the page as it was.
    loadSearch().catch(() => setState((previous) => ({ ...previous, open: false })))
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return
      // Never over another dialog: following a result from there would drop what is being edited.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      event.preventDefault()
      open()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  return (
    <OpenSearch.Provider value={open}>
      {children}
      <SearchDialog open={state.open} onOpenChange={(next) => setState({ open: next, pathname })} load={load} />
    </OpenSearch.Provider>
  )
}

/** An entry point to the search. Place it anywhere inside the application shell. */
export function GlobalSearchButton({ className, responsiveLabel = false }: { className?: string; responsiveLabel?: boolean }) {
  const open = useContext(OpenSearch)
  if (responsiveLabel) {
    return (
      <Button
        variant="ghost"
        aria-label="Search everything"
        title="Search everything (Ctrl+K or ⌘K)"
        aria-haspopup="dialog"
        type="button"
        onClick={open}
        className={cn(
          'size-[var(--control-height)] px-0 md:w-auto md:gap-2 md:px-2.5',
          className,
        )}
      >
        <Search aria-hidden="true" className="size-5 md:size-[17px]" />
        <span className="hidden text-[0.8125rem] font-bold md:inline">Search</span>
      </Button>
    )
  }
  return (
    <IconButton label="Search everything" title="Search everything (Ctrl+K or ⌘K)" aria-haspopup="dialog" type="button" onClick={open} className={className}>
      <Search />
    </IconButton>
  )
}
