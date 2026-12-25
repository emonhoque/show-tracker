'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { SearchField } from '@/components/ui/search-field'

export interface EntityOption { id: string; label: string; detail?: string }

/**
 * A small type-ahead used by the administrative directories to choose one venue or artist as a filter (MAINT-22). It
 * asks an existing member search route for at most a handful of matches; nothing is downloaded up front. Results are
 * ordinary buttons, so keyboard and screen reader use need nothing special.
 */
export function EntitySearchFilter({ label, visibleLabel, placeholder, search, onChoose }: {
  label: string
  /** Optional visible heading above the search field to align horizontally with labelled fields. */
  visibleLabel?: string
  placeholder: string
  /** Returns up to a few matches for a query of two or more characters. */
  search: (query: string, signal: AbortSignal) => Promise<EntityOption[]>
  onChoose: (option: EntityOption) => void
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<EntityOption[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const text = query.trim()
    if (text.length < 2) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      search(text, controller.signal)
        .then((options) => { setResults(options.slice(0, 8)); setFailed(false) })
        .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query, search])

  const short = query.trim().length < 2
  return (
    <div className="admin-entity-filter">
      {visibleLabel && <span aria-hidden="true" className="admin-entity-filter-heading">{visibleLabel}</span>}
      <SearchField label={label} placeholder={placeholder} value={query} maxLength={100}
        onValueChange={(value) => { setQuery(value); if (value.trim().length < 2) setResults(null) }} />
      {!short && failed && <p className="admin-entity-filter-note" role="status">Search is unavailable right now.</p>}
      {!short && !failed && results && results.length === 0 && <p className="admin-entity-filter-note" role="status">No matches.</p>}
      {!short && !failed && results && results.length > 0 && (
        <ul className="admin-entity-filter-results" aria-label={`${label} results`}>
          {results.map((option) => (
            <li key={option.id}>
              <Button type="button" variant="ghost" className="admin-entity-filter-option"
                onClick={() => { onChoose(option); setQuery(''); setResults(null) }}>
                <span className="admin-entity-filter-label">{option.label}</span>
                {option.detail && <span className="admin-entity-filter-detail">{option.detail}</span>}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** "Showing 26–50 of 312" with previous and next. */
export function DirectoryPager({ offset, limit, total, noun, onPage }: {
  offset: number
  limit: number
  total: number
  noun: string
  onPage: (offset: number) => void
}) {
  if (total <= limit) return null
  // The new page starts at the top of the list: its line says which rows these are, and takes the focus the button would keep below.
  const turn = (button: HTMLElement, next: number) => {
    onPage(next)
    const list = button.closest('.admin-directory-page')
    list?.querySelector('.admin-toolbar')?.scrollIntoView({ block: 'start' })
    const count = list?.querySelector<HTMLElement>('.admin-directory-count')
    if (count) { count.tabIndex = -1; count.focus({ preventScroll: true }) }
  }
  const from = offset + 1
  const to = Math.min(offset + limit, total)
  return (
    <nav className="admin-pager" aria-label={`${noun} pages`}>
      <Button type="button" variant="outline" disabled={offset === 0} onClick={(event) => turn(event.currentTarget, Math.max(0, offset - limit))}>Previous</Button>
      <span className="admin-pager-status" aria-live="polite">{from}–{to} of {total}</span>
      <Button type="button" variant="outline" disabled={to >= total} onClick={(event) => turn(event.currentTarget, offset + limit)}>Next</Button>
    </nav>
  )
}
