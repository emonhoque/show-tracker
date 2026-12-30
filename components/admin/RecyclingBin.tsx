'use client'

import { useCallback, useEffect, useState } from 'react'
import { ArchiveRestore, CalendarDays, Trash2 } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { DirectoryPager } from '@/components/admin/EntitySearchFilter'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CheckboxField, Field } from '@/components/ui/form'
import { IdentityList, IdentityRow } from '@/components/ui/identity-row'
import { Input } from '@/components/ui/input'
import { SearchField } from '@/components/ui/search-field'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { DIRECTORY_PAGE_SIZE, countLabel } from '@/lib/admin-directories'
import { failureText } from '@/lib/failure-text'
import { PURGE_CONFIRMATION, dependencySummary, sumDependencies, type RecycledPage, type RecycledShow } from '@/lib/show-recycling'
import { formatBostonDate } from '@/lib/time'
import './admin-directories.css'
import '@/components/settings/admin-directory.css'

// FT-0304: the recycling bin. Every show an administrator deleted waits here with everything it held. Restoring puts the show
// back exactly as it was (a possible duplicate is flagged, never merged). Deleting for good is a separate, explicit step that
// needs the typed word DELETE, and is only possible for a show that is in the bin.

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; page: RecycledPage }

export function RecyclingBin() {
  const { showToast } = useToast()
  const administrator = useAdminStatus().profile?.is_admin ?? false
  const [query, setQuery] = useState('')
  const [text, setText] = useState('')
  const [offset, setOffset] = useState(0)
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [purging, setPurging] = useState<RecycledShow[] | null>(null)
  const reload = useCallback(() => setAttempt((value) => value + 1), [])

  useEffect(() => {
    if (text === query) return
    const timer = setTimeout(() => { setQuery(text); setOffset(0) }, 300)
    return () => clearTimeout(timer)
  }, [text, query])

  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ offset: String(offset), limit: String(DIRECTORY_PAGE_SIZE) })
    if (query.trim()) params.set('q', query.trim())
    fetch(`/api/shows/recycling?${params}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !Array.isArray(data?.shows)) throw new Error('load')
        // The page the administrator was on emptied (everything on it was restored or deleted): go back to the last page that has rows.
        if (data.shows.length === 0 && data.total > 0 && offset > 0) {
          setOffset(Math.max(0, Math.floor((data.total - 1) / DIRECTORY_PAGE_SIZE) * DIRECTORY_PAGE_SIZE))
          return
        }
        setLoad({ phase: 'ready', page: data as RecycledPage })
        setSelected((current) => new Set([...current].filter((id) => (data as RecycledPage).shows.some((show) => show.id === id))))
      })
      .catch(() => { if (!controller.signal.aborted) setLoad({ phase: 'error' }) })
    return () => controller.abort()
  }, [query, offset, attempt])

  const page = load.phase === 'ready' ? load.page : null
  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current)
    if (!next.delete(id)) next.add(id)
    return next
  })

  const restore = async (shows: RecycledShow[]) => {
    setBusy(true)
    try {
      const response = await fetch('/api/shows/recycling', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', ids: shows.map((show) => show.id) }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        showToast({ title: 'Could not restore', description: data.error || 'Nothing was changed.', type: 'error', duration: 6000 })
        if (response.status === 409) reload()
        return
      }
      const duplicates = Array.isArray(data.possible_duplicates) ? data.possible_duplicates.length : 0
      showToast({
        title: `${countLabel(shows.length, 'show')} restored`,
        description: duplicates > 0 ? `${countLabel(duplicates, 'restored show')} ${duplicates === 1 ? 'looks' : 'look'} like another show on the same date. Review it in Show Management.` : 'Members can see it again, with everything it held.',
        type: duplicates > 0 ? 'info' : 'success', duration: 6000,
      })
      setSelected(new Set())
      reload()
    } catch {
      showToast({ title: 'Could not restore', description: 'Check your connection. Nothing was changed.', type: 'error', duration: 6000 })
    } finally {
      setBusy(false)
    }
  }

  const chosen = page?.shows.filter((show) => selected.has(show.id)) ?? []

  return (
    <div className="admin-directory-page">
      <div className="admin-toolbar">
        <SearchField label="Search the recycling bin" placeholder="Title, venue or city" value={text} maxLength={100}
          onValueChange={setText} onClear={() => { setText(''); setQuery(''); setOffset(0) }} />
      </div>
      <p className="admin-directory-count" role="status">
        {page ? (query.trim() ? `${countLabel(page.total, 'recycled show')} ${page.total === 1 ? 'matches' : 'match'}` : countLabel(page.total, 'recycled show')) : 'Loading the recycling bin'}
      </p>

      {load.phase === 'loading' && <AdminRecordsLoading label="Loading the recycling bin" />}
      {load.phase === 'error' && <ErrorState title="Could not load the recycling bin" description="Check your connection and try again." onRetry={() => { setLoad({ phase: 'loading' }); reload() }} />}
      {page && page.shows.length === 0 && (
        query.trim()
          ? <EmptyState plain icon={CalendarDays} title="No recycled shows match" description="Try a different search." actionLabel="Clear search" onAction={() => { setText(''); setQuery('') }} />
          : <EmptyState icon={ArchiveRestore} title="The recycling bin is empty" description="Shows an administrator deletes wait here until they are restored or deleted for good." />
      )}
      {page && page.shows.length > 0 && (
        <>
          <IdentityList className="admin-directory admin-show-list admin-bin-list">
            {page.shows.map((show) => <BinRow key={show.id} show={show} selected={selected.has(show.id)} busy={busy} onToggle={() => toggle(show.id)}
              onRestore={() => void restore([show])} onPurge={administrator ? () => setPurging([show]) : undefined} />)}
          </IdentityList>
          <DirectoryPager offset={page.offset} limit={page.limit} total={page.total} noun="Recycled show" onPage={setOffset} />
        </>
      )}
      {chosen.length > 0 && (
        <div className="admin-selection" role="region" aria-label="Selected shows">
          <p role="status">{countLabel(chosen.length, 'show')} selected</p>
          <Button variant="outline" disabled={busy} onClick={() => void restore(chosen)}><ArchiveRestore aria-hidden="true" />Restore</Button>
          {administrator && <Button variant="outline" disabled={busy} onClick={() => setPurging(chosen)}><Trash2 aria-hidden="true" />Delete permanently</Button>}
          <Button variant="ghost" onClick={() => setSelected(new Set())}>Clear selection</Button>
        </div>
      )}

      {purging && (
        <PurgeDialog shows={purging} onClose={() => setPurging(null)}
          onStale={() => { setPurging(null); setSelected(new Set()); reload() }}
          onDone={(count) => {
            setPurging(null); setSelected(new Set()); reload()
            showToast({ title: `${countLabel(count, 'show')} deleted permanently`, type: 'success', duration: 5000 })
          }} />
      )}
    </div>
  )
}

function BinRow({ show, selected, busy, onToggle, onRestore, onPurge }: {
  show: RecycledShow; selected: boolean; busy: boolean; onToggle: () => void; onRestore: () => void
  /** Full administrators. */
  onPurge?: () => void
}) {
  const kept = dependencySummary(show)
  const who = show.recycled_by?.name || show.recycled_by?.username
  return (
    <IdentityRow
      thumb={(
        <span className="admin-row-lead">
          <CheckboxField className="admin-row-check" checked={selected} onChange={onToggle} label={<span className="sr-only">Select {show.title}</span>} />
        </span>
      )}
      title={show.title}
      meta={(
        <>
          <span className="admin-row-line">
            {formatBostonDate(show.date_time)} · {show.venue}, {show.city}
          </span>
          {show.lineup.length > 0 && <span className="admin-row-line admin-row-lineup">{show.lineup.join(' · ')}</span>}
          <span className="admin-row-line">
            Recycled {formatBostonDate(show.recycled_at)}{who ? ` by ${who}` : ''}{show.recycle_note ? ` · “${show.recycle_note}”` : ''}
          </span>
          <span className="admin-row-flags">
            {kept.length > 0 ? <Badge variant="outline" className="h-auto max-w-full min-w-0 whitespace-normal [overflow-wrap:anywhere]">{kept.join(' · ')}</Badge> : <Badge variant="outline">Holds no other records</Badge>}
            {show.possible_duplicate && <Badge variant="warning">Another show has this title and date</Badge>}
          </span>
        </>
      )}
      actions={(
        <>
          <Button variant="outline" disabled={busy} aria-label={`Restore ${show.title}`} onClick={onRestore}><ArchiveRestore aria-hidden="true" />Restore</Button>
          {onPurge && <Button variant="outline" disabled={busy} aria-label={`Delete ${show.title} permanently`} onClick={onPurge}><Trash2 aria-hidden="true" />Delete permanently</Button>}
        </>
      )}
    />
  )
}

/** Permanent deletion: shows what disappears with the shows, and needs the word DELETE typed. */
function PurgeDialog({ shows, onClose, onDone, onStale }: { shows: RecycledShow[]; onClose: () => void; onDone: (count: number) => void; onStale: () => void }) {
  const { showToast } = useToast()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lost = dependencySummary(sumDependencies(shows))
  const one = shows.length === 1

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/shows/recycling', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'purge', ids: shows.map((show) => show.id), confirm: PURGE_CONFIRMATION }),
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 409) {
        // The bin changed under the administrator (a show was restored or deleted elsewhere): show it as it is now.
        showToast({ title: 'The recycling bin changed', description: data.error || 'Nothing was deleted. The list has been refreshed.', type: 'error', duration: 6000 })
        onStale()
        return
      }
      if (!response.ok) throw new Error(data.error || 'The shows could not be deleted. Nothing was changed.')
      onDone(data.count ?? shows.length)
    } catch (caught) {
      setError(failureText(caught, 'The shows could not be deleted. Nothing was changed.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy}>
        <DialogHeader>
          <DialogTitle>Delete {countLabel(shows.length, 'show')} permanently</DialogTitle>
          <DialogDescription>This cannot be undone. {one ? 'The show' : 'The shows'} cannot be restored afterwards.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="admin-merge-summary">
            {shows.slice(0, 6).map((show) => <li key={show.id}>{show.title}</li>)}
            {shows.length > 6 && <li>and {countLabel(shows.length - 6, 'more show')}</li>}
          </ul>
          <Alert tone="danger">
            {lost.length > 0 ? `This deletes everything the ${one ? 'show holds' : 'shows hold'}: ${lost.join(', ')}.` : one ? 'This show holds no other records.' : 'These shows hold no other records.'} The audit log keeps a record of each deletion. Private Journal cards and ticket stubs that members made stay with them.
          </Alert>
          <Field label={`Type ${PURGE_CONFIRMATION} to confirm`}>
            <Input value={typed} autoComplete="off" disabled={busy} onChange={(event) => setTyped(event.target.value)} />
          </Field>
        </DialogBody>
        <DialogFooter error={error}>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={typed.trim() !== PURGE_CONFIRMATION} loading={busy} onClick={() => void submit()}>
            {busy ? 'Deleting…' : 'Delete permanently'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
