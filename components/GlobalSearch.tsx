'use client'

// Global search (Phase 8A.1). Three separable parts, so the entry points can move (MAINT-13A) without touching search:
//   GlobalSearchProvider  mounted once by the application shell: owns the dialog and Ctrl+K / Command+K.
//   GlobalSearchButton    a trigger, placed wherever an entry point belongs.
//   SearchPanel           the field and results.

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { CalendarDays, Layers, MapPin, Mic2, Search, SearchX, X } from 'lucide-react'
import { GeneratedShowArt } from '@/components/artwork/GeneratedShowArt'
import { Avatar } from '@/components/ui/avatar'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { SearchField } from '@/components/ui/search-field'
import { useRecentlyViewed } from '@/components/search/RecentlyViewed'
import { Spinner } from '@/components/ui/spinner'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import type { SearchGroup, SearchGroupType, SearchResult } from '@/lib/global-search'
import { SEARCH_MAX, SEARCH_MIN } from '@/lib/global-search-limits'
import { cn } from '@/lib/utils'

const DEBOUNCE_MS = 250

export type SearchLoader = (query: string, signal: AbortSignal) => Promise<SearchGroup[]>

const fetchGroups: SearchLoader = async (query, signal) => {
  const response = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal })
  if (!response.ok) throw new Error('Search failed')
  return ((await response.json()) as { groups: SearchGroup[] }).groups
}

const FALLBACK_ICONS = { shows: CalendarDays, artists: Mic2, venues: MapPin, series: Layers } as const

function Thumbnail({ type, result }: { type: SearchGroupType; result: SearchResult }) {
  const [failed, setFailed] = useState(false)
  if (type === 'members') return <Avatar name={result.name} url={result.imageUrl} size={40} />
  const Icon = FALLBACK_ICONS[type]
  return (
    <span aria-hidden="true" className={cn(
      'grid size-10 shrink-0 place-items-center overflow-hidden bg-muted text-muted-foreground',
      type === 'artists' ? 'rounded-full' : 'rounded-chip',
    )}>
      {result.imageUrl && !failed
        ? <Image src={result.imageUrl} alt="" width={40} height={40} className="size-full object-cover" onError={() => setFailed(true)} />
        : type === 'shows'
          ? <GeneratedShowArt decorative id={result.id} title={result.name} />
          : <Icon className="size-4" />}
    </span>
  )
}

const RECENT_LABELS = { shows: 'Show', artists: 'Artist', venues: 'Venue' } as const

/** What the member opened last (FT-0336): up to five shows, artists and venues, kept on this device for this account. */
function RecentList({ onResultClick }: { onResultClick?: (event: React.MouseEvent<HTMLAnchorElement>, href: string) => void }) {
  const { items, clear } = useRecentlyViewed()
  if (items.length === 0) return null
  return (
    <section aria-labelledby="search-recent">
      <div className="flex items-center justify-between gap-2 px-2 pb-1">
        <h3 id="search-recent" className="text-xs font-semibold text-muted-foreground">Recently viewed</h3>
        <Button type="button" variant="link" className="text-xs" onClick={clear}>Clear<span className="sr-only"> recently viewed</span></Button>
      </div>
      <ul>
        {items.map((item) => (
          <li key={`${item.type}-${item.id}`}>
            <Link
              href={item.href}
              prefetch={false}
              data-search-result=""
              onClick={(event) => onResultClick?.(event, item.href)}
              className="flex min-h-[var(--control-height)] items-center gap-3 rounded-control px-2 py-1.5 hover:bg-accent"
            >
              <Thumbnail type={item.type} result={item} />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="block text-sm font-medium">{item.name}</span>
                <span className="block text-xs text-muted-foreground">{RECENT_LABELS[item.type]}{item.context && item.context !== RECENT_LABELS[item.type] ? ` · ${item.context}` : ''}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The search field and its grouped results. `onResultClick` hears a click on a result before the link acts. */
export function SearchPanel({ load = fetchGroups, onResultClick }: {
  load?: SearchLoader
  onResultClick?: (event: React.MouseEvent<HTMLAnchorElement>, href: string) => void
}) {
  const [text, setText] = useState('')
  const [attempt, setAttempt] = useState(0)
  /** The latest answer and the request it belongs to; `groups` is null when that request failed. */
  const [answer, setAnswer] = useState<{ query: string; attempt: number; groups: SearchGroup[] | null } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const query = text.trim()
  const ready = query.length >= SEARCH_MIN
  const current = ready && answer?.query === query && answer.attempt === attempt ? answer : null

  useEffect(() => {
    if (query.length < SEARCH_MIN) return
    // A newer query cancels this one, and a late answer to it is dropped.
    const controller = new AbortController()
    const settle = (groups: SearchGroup[] | null) => {
      if (!controller.signal.aborted) setAnswer({ query, attempt, groups })
    }
    const timer = setTimeout(() => load(query, controller.signal).then(settle, () => settle(null)), DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, attempt, load])

  // While the next answer is on its way, the previous results stay in place.
  const shown = !ready ? null : current ? current.groups : answer?.groups?.length ? answer.groups : null
  const total = current?.groups?.reduce((sum, group) => sum + group.results.length, 0)

  /** Arrow keys move between the field and the results; Enter in the field opens the first current result. */
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    const links = [...(root.current?.querySelectorAll<HTMLAnchorElement>('a[data-search-result]') ?? [])]
    const input = root.current?.querySelector('input')
    const index = links.indexOf(event.target as HTMLAnchorElement)
    if (event.target !== input && index < 0) return
    if (event.key === 'ArrowDown' && links.length) {
      event.preventDefault()
      links[Math.min(index + 1, links.length - 1)].focus()
    } else if (event.key === 'ArrowUp' && index >= 0) {
      event.preventDefault()
      if (index === 0) input?.focus()
      else links[index - 1].focus()
    } else if (event.key === 'Enter' && event.target === input && current?.groups?.length) {
      event.preventDefault()
      links[0]?.click()
    }
  }

  return (
    <div ref={root} onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col gap-2">
      <SearchField
        value={text}
        onValueChange={setText}
        label="Search everything"
        placeholder="Shows, artists, venues, groups, members…"
        maxLength={SEARCH_MAX}
        enterKeyHint="search"
      />
      <p role="status" className="sr-only">
        {total === undefined ? '' : total === 0 ? 'No matches' : total === 1 ? '1 result' : `${total} results`}
      </p>
      <DialogBody aria-busy={ready && !current} className="py-1">
        {!ready ? (
          <>
            {!query && <RecentList onResultClick={onResultClick} />}
            <p className="px-2 py-3 text-sm text-muted-foreground">
              Type at least {SEARCH_MIN} characters to find shows, artists, venues, groups and members.
            </p>
          </>
        ) : current && current.groups === null ? (
          <ErrorState title="Search didn’t work" description="Check your connection and try again." onRetry={() => setAttempt((value) => value + 1)} />
        ) : current?.groups?.length === 0 ? (
          <EmptyState plain icon={SearchX} title="No matches" description="Try a different name or fewer words." />
        ) : !shown ? (
          <p className="flex items-center gap-2 px-2 py-3 text-sm text-muted-foreground"><Spinner />Searching…</p>
        ) : (
          <div className="flex flex-col gap-4">
            {shown.map((group) => (
              <section key={group.type} aria-labelledby={`search-${group.type}`}>
                <h3 id={`search-${group.type}`} className="px-2 pb-1 text-xs font-semibold text-muted-foreground">{group.label}</h3>
                <ul>
                  {group.results.map((result) => (
                    <li key={result.id}>
                      <Link
                        href={result.href}
                        prefetch={false}
                        data-search-result=""
                        onClick={(event) => onResultClick?.(event, result.href)}
                        className="flex min-h-[var(--control-height)] items-center gap-3 rounded-control px-2 py-1.5 hover:bg-accent"
                      >
                        <Thumbnail type={group.type} result={result} />
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          <span className="block text-sm font-medium">{result.name}</span>
                          <span className="block text-xs text-muted-foreground">{result.context}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                {group.more && (
                  <p className="px-2 pt-1 text-xs text-muted-foreground">More {group.label.toLowerCase()} match. Add a word to narrow it down.</p>
                )}
              </section>
            ))}
          </div>
        )}
      </DialogBody>
    </div>
  )
}

const OpenSearch = createContext<() => void>(() => {})

/** Full screen on phones; a dialog near the top of the window from 640px. */
export function GlobalSearchProvider({ children, load }: { children: React.ReactNode; load?: SearchLoader }) {
  const pathname = usePathname()
  const [state, setState] = useState({ open: false, pathname })
  // Arriving anywhere else closes the search, including when a guard held the link and let it go later.
  if (state.pathname !== pathname) setState({ open: false, pathname })
  /** Set when a result is followed: focus then belongs to the new page, not to the button that opened the search. */
  const leaving = useRef(false)
  const open = useCallback(() => {
    leaving.current = false
    setState((previous) => ({ ...previous, open: true }))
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
      <Dialog open={state.open} onOpenChange={(next) => setState({ open: next, pathname })}>
        <DialogContent
          showCloseButton={false}
          // The field, not the close button before it.
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            ;(event.target as HTMLElement).querySelector('input')?.focus()
          }}
          onCloseAutoFocus={(event) => { if (leaving.current) event.preventDefault() }}
          // Escape empties a typed query first (the shared search field), then closes.
          onEscapeKeyDown={(event) => {
            if ((event.target as HTMLInputElement | null)?.value) event.preventDefault()
          }}
          className="top-0 left-0 flex h-[100dvh] max-w-none translate-x-0 translate-y-0 flex-col gap-2 rounded-none border-0 p-4 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-[env(safe-area-inset-bottom,0px)] sm:top-[10dvh] sm:left-[50%] sm:h-[min(36rem,80dvh)] sm:max-w-xl sm:translate-x-[-50%] sm:rounded-card sm:border sm:p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <DialogTitle>Search</DialogTitle>
            <DialogClose asChild><IconButton label="Close search" type="button"><X /></IconButton></DialogClose>
          </div>
          <DialogDescription className="sr-only">Find a show, artist, venue, group or member and open its page.</DialogDescription>
          <SearchPanel
            load={load}
            onResultClick={(event, href) => {
              // Opening in a new tab, or a link an unsaved-changes guard is holding, leaves the search as it is.
              if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
              leaving.current = true
              if (href === pathname) setState({ open: false, pathname })
            }}
          />
        </DialogContent>
      </Dialog>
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
