'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CheckboxField, FieldError } from '@/components/ui/form'
import { SearchField } from '@/components/ui/search-field'
import { formatUserTime } from '@/lib/time'

interface Candidate {
  id: string
  title: string
  date_time: string
  venue: string
  city: string
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  seriesId: string
  seriesName: string
  onAdded: () => void
}

/**
 * Adds existing shows that belong to no series to this one. Lists at most 30 matches at a time (newest first);
 * narrow the search to find an older show. Only the shows' series changes.
 */
export function SeriesAddShowsDialog(props: Props) {
  return <Form key={String(props.open)} {...props} />
}

function Form({ open, onOpenChange, seriesId, seriesName, onAdded }: Props) {
  const [query, setQuery] = useState('')
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    const request = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/series/${seriesId}/candidates?q=${encodeURIComponent(query)}`, { signal: request.signal })
        if (!response.ok) throw new Error('search failed')
        const body = await response.json()
        setCandidates(body.shows ?? [])
        setLoadFailed(false)
      } catch {
        if (!request.signal.aborted) setLoadFailed(true)
      }
    }, query ? 250 : 0)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [open, query, seriesId])

  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current)
    if (!next.delete(id)) next.add(id)
    return next
  })

  const save = async () => {
    setError('')
    setSaving(true)
    try {
      const response = await fetch(`/api/series/${seriesId}/shows`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ show_ids: [...selected] }),
      })
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not add the shows')
      onAdded()
      onOpenChange(false)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not add the shows')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-md mx-auto max-h-[90vh] flex flex-col">
        <DialogHeader className="flex-shrink-0">
          <DialogTitle className="text-lg">Add existing shows</DialogTitle>
          <DialogDescription className="text-sm">Shows that are not in a series yet can join “{seriesName}”.</DialogDescription>
        </DialogHeader>
        <SearchField value={query} onValueChange={setQuery} label="Search shows to add" placeholder="Title, venue or city" />
        <div className="flex-1 min-h-0 overflow-y-auto" aria-live="polite">
          {loadFailed ? (
            <p role="alert" className="text-sm text-muted-foreground">Could not load shows. Change the search to try again.</p>
          ) : candidates === null ? (
            <p className="text-sm text-muted-foreground">Loading shows…</p>
          ) : candidates.length === 0 ? (
            <p className="text-sm text-muted-foreground">{query ? 'No shows without a series match that search.' : 'Every show already belongs to a series.'}</p>
          ) : (
            <ul className="grid gap-0.5">
              {candidates.map((show) => (
                <li key={show.id}>
                  <CheckboxField checked={selected.has(show.id)} onChange={() => toggle(show.id)}
                    label={show.title}
                    description={`${formatUserTime(show.date_time, '')} · ${show.venue}, ${show.city}`} />
                </li>
              ))}
            </ul>
          )}
        </div>
        {error && <FieldError>{error}</FieldError>}
        <DialogFooter className="flex flex-col sm:flex-row gap-2 flex-shrink-0">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving} className="w-full sm:w-auto">Cancel</Button>
          <Button type="button" onClick={() => void save()} disabled={saving || selected.size === 0} className="w-full sm:w-auto">
            {saving ? 'Adding...' : selected.size > 0 ? `Add ${selected.size} show${selected.size === 1 ? '' : 's'}` : 'Add shows'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
