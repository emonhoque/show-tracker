'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CalendarDays, ExternalLink, GitMerge, MapPin, MoreHorizontal, Pencil, Plus, Tags, Trash2, X } from 'lucide-react'
import { AdminPageActions, AdminPageViews, AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { AdminFilters } from '@/components/admin/AdminFilters'
import { DirectoryPager, EntitySearchFilter, type EntityOption } from '@/components/admin/EntitySearchFilter'
import { VenueEditDialog } from '@/components/EntityDialogs'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { CheckboxField, Field } from '@/components/ui/form'
import { IdentityList, IdentityRow, IdentityThumb } from '@/components/ui/identity-row'
import { Input } from '@/components/ui/input'
import { SearchField } from '@/components/ui/search-field'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import {
  DIRECTORY_PAGE_SIZE, DUPLICATE_REASON_LABELS, VENUE_FILTERS, VENUE_FILTER_LABELS, VENUE_SORTS, VENUE_SORT_LABELS,
  countLabel, type DirectoryVenue, type DuplicatePair, type DuplicateVenue, type VenueDirectoryPage, type VenueFilter,
  type VenueSort,
} from '@/lib/admin-directories'
import { isTrustedArtworkUrl, venuePath, type VenueIdentity } from '@/lib/entities'
import { formatBostonDate } from '@/lib/time'
import { placeLabel } from '@/lib/place-label'
import './admin-directories.css'
import '@/components/settings/admin-directory.css'

// MAINT-22 (22B): Venue Management over the canonical venues table. The server pages, searches, filters and counts
// (GET /api/venues/directory → public.admin_venue_directory). Adding and editing use the existing venue form and routes;
// deleting uses the existing route, which refuses a venue any show uses. Alternative names and merging go through the
// MIG-052 functions, which check administrator rights, refuse ambiguity and write the audit log. Duplicate suggestions
// are only suggestions: nothing is merged without a preview and an explicit confirmation.

type View = 'directory' | 'duplicates'
type Load<T> = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; data: T }
/** What the merge dialog needs to describe one side. */
type MergeVenue = Pick<DuplicateVenue, 'id' | 'slug' | 'name' | 'city' | 'address' | 'aliases' | 'show_count'>

/** "Possible duplicates" is a view of its own: the pairs, why each is suggested and the merge. As a filter it listed the same venues without their other half. */
const LIST_FILTERS = VENUE_FILTERS.filter((value) => value !== 'duplicates')

const EMPTY_VENUE: VenueIdentity = { id: '', name: '', city: '', address: null, image_url: null }

export default function VenueManagement() {
  return (
    <AdminWorkspaceLayout section="venue-management" title="Venue Management">
      <Workspace />
    </AdminWorkspaceLayout>
  )
}

function Workspace() {
  const [view, setView] = useState<View>(() => {
    if (typeof window === 'undefined') return 'directory'
    const params = new URLSearchParams(window.location.search)
    return params.get('view') === 'duplicates' || params.get('filter') === 'duplicates' ? 'duplicates' : 'directory'
  })
  const [adding, setAdding] = useState(false)
  const [merge, setMerge] = useState<{ source: MergeVenue; target: MergeVenue | null; pair: boolean } | null>(null)
  const [version, setVersion] = useState(0)
  const { showToast } = useToast()

  useEffect(() => {
    const url = new URL(window.location.href)
    if (view === 'duplicates') url.searchParams.set('view', 'duplicates')
    else url.searchParams.delete('view')
    if (url.searchParams.get('filter') === 'duplicates') url.searchParams.delete('filter')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`)
  }, [view])

  return (
    <div className="admin-directory-page">
      <AdminPageViews>
        <SegmentedControl className="shrink-0" label="Venue view" value={view} onValueChange={setView}
          options={[{ value: 'directory', label: 'All venues' }, { value: 'duplicates', label: 'Possible duplicates' }]} />
      </AdminPageViews>
      <AdminPageActions>
        <Button type="button" onClick={() => setAdding(true)}><Plus aria-hidden="true" />Add venue</Button>
      </AdminPageActions>
      {view === 'directory'
        ? <Directory key={`d${version}`} onAdd={() => setAdding(true)} onMerge={(source) => setMerge({ source, target: null, pair: false })} />
        : <Duplicates key={`p${version}`} onMerge={(a, b) => setMerge({ source: a, target: b, pair: true })} />}
      {adding && (
        <VenueEditDialog canSetTimeZone open value={EMPTY_VENUE} onOpenChange={(open) => { if (!open) setAdding(false) }}
          onSaved={(saved) => {
            showToast({ title: 'Venue added', description: `${saved.name}, ${placeLabel(saved)}`, type: 'success', duration: 4000 })
            setView('directory')
            setVersion((value) => value + 1)
          }} />
      )}
      {merge && (
        <MergeDialog key={`${merge.source.id}-${merge.target?.id ?? ''}`} source={merge.source} target={merge.target} pair={merge.pair}
          onClose={() => setMerge(null)}
          onMerged={(kept, moved) => {
            setMerge(null)
            setVersion((value) => value + 1)
            showToast({ title: 'Venues merged', description: `${countLabel(moved, 'show')} now use ${kept.name}, ${kept.city}.`, type: 'success', duration: 5000 })
          }} />
      )}
    </div>
  )
}

// ---- Directory -----------------------------------------------------------------------------------------------------

function Directory({ onAdd, onMerge }: { onAdd: () => void; onMerge: (venue: MergeVenue) => void }) {
  const { showToast } = useToast()
  const [query, setQuery] = useState('')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<VenueSort>('name')
  // FT-0239: Data Management links here with the queue it counted (?filter=unused).
  const [filter, setFilter] = useState<VenueFilter | null>(() => {
    if (typeof window === 'undefined') return null
    const wanted = new URLSearchParams(window.location.search).get('filter')
    return LIST_FILTERS.find((value) => value === wanted) ?? null
  })
  const [offset, setOffset] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [load, setLoad] = useState<Load<VenueDirectoryPage>>({ phase: 'loading' })
  const [editing, setEditing] = useState<VenueIdentity | null>(null)
  const [aliasesOf, setAliasesOf] = useState<DirectoryVenue | null>(null)
  const [deleting, setDeleting] = useState<DirectoryVenue | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const listTop = useRef<HTMLDivElement>(null)
  const reload = useCallback(() => setAttempt((value) => value + 1), [])

  useEffect(() => {
    if (query === q) return
    const timer = setTimeout(() => { setQ(query); setOffset(0) }, 300)
    return () => clearTimeout(timer)
  }, [query, q])

  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ sort, offset: String(offset), limit: String(DIRECTORY_PAGE_SIZE) })
    if (q.trim()) params.set('q', q.trim())
    if (filter) params.set('filter', filter)
    fetch(`/api/venues/directory?${params}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !Array.isArray(data?.venues)) throw new Error('load')
        setLoad({ phase: 'ready', data: data as VenueDirectoryPage })
      })
      .catch(() => { if (!controller.signal.aborted) setLoad({ phase: 'error' }) })
    return () => controller.abort()
  }, [q, sort, filter, offset, attempt])

  const page = load.phase === 'ready' ? load.data : null
  const filtered = Boolean(q.trim() || filter)
  const clearAll = () => { setQuery(''); setQ(''); setFilter(null); setOffset(0) }

  const remove = async () => {
    if (!deleting) return
    setDeleteBusy(true)
    setDeleteError('')
    try {
      const response = await fetch(`/api/venues/${deleting.id}`, { method: 'DELETE' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not delete the venue.')
      showToast({ title: 'Venue deleted', description: `${deleting.name}, ${placeLabel(deleting)}`, type: 'success', duration: 4000 })
      setDeleting(null)
      reload()
    } catch (caught) {
      setDeleteError(caught instanceof Error ? caught.message : 'Could not delete the venue.')
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <>
      <div ref={listTop} className="admin-toolbar">
        <SearchField label="Search venues" placeholder="Name, other name, city or address" value={query} maxLength={100}
          onValueChange={setQuery} onClear={() => { setQuery(''); setQ(''); setOffset(0) }} />
        <NativeSelect aria-label="Sort venues" value={sort} onChange={(event) => { setSort(event.target.value as VenueSort); setOffset(0) }}>
          {VENUE_SORTS.map((value) => <option key={value} value={value}>{VENUE_SORT_LABELS[value]}</option>)}
        </NativeSelect>
        <AdminFilters active={filter ? 1 : 0}>
        <ChipGroup label="Show only">
          {LIST_FILTERS.map((value) => (
            <FilterChip key={value} selected={filter === value} onClick={() => { setFilter(filter === value ? null : value); setOffset(0) }}>{VENUE_FILTER_LABELS[value]}</FilterChip>
          ))}
        </ChipGroup>
        </AdminFilters>
      </div>
      <p className="admin-directory-count" role="status">
        {page ? (filtered ? `${countLabel(page.total, 'venue')} match` : countLabel(page.total, 'venue')) : 'Loading venues'}
      </p>

      {load.phase === 'loading' && <AdminRecordsLoading label="Loading venues" />}
      {load.phase === 'error' && <ErrorState title="Could not load venues" description="Check your connection and try again." onRetry={() => { setLoad({ phase: 'loading' }); reload() }} />}
      {page && page.venues.length === 0 && (
        filtered
          ? <EmptyState plain icon={MapPin} title="No venues match" description="Try a different search or filter." actionLabel="Clear search and filters" onAction={clearAll} />
          : <EmptyState icon={MapPin} title="No venues yet" description="Venues are added from a show or with Add venue." actionLabel="Add venue" onAction={onAdd} />
      )}
      {page && page.venues.length > 0 && (
        <>
          <IdentityList className="admin-directory">
            {page.venues.map((venue) => (
              <VenueRow key={venue.id} venue={venue}
                onEdit={() => setEditing({ id: venue.id, name: venue.name, city: venue.city, address: venue.address, image_url: venue.image_url, region: venue.region ?? null, country: venue.country ?? null })}
                onAliases={() => setAliasesOf(venue)}
                onMerge={() => onMerge(venue)}
                onDelete={() => { setDeleteError(''); setDeleting(venue) }} />
            ))}
          </IdentityList>
          <DirectoryPager offset={page.offset} limit={page.limit} total={page.total} noun="Venue"
            onPage={(next) => { setOffset(next); listTop.current?.scrollIntoView({ block: 'start' }) }} />
        </>
      )}

      {editing && (
        <VenueEditDialog canSetTimeZone open value={editing} onOpenChange={(open) => { if (!open) setEditing(null) }}
          onSaved={(saved) => {
            showToast({ title: editing.id ? 'Venue saved' : 'Venue added', description: `${saved.name}, ${placeLabel(saved)}`, type: 'success', duration: 4000 })
            reload()
          }} />
      )}
      {aliasesOf && <AliasDialog venue={aliasesOf} onClose={() => setAliasesOf(null)} onChanged={reload} />}
      <ConfirmDialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null) }}
        title="Delete this venue?" confirmLabel="Delete venue" loadingLabel="Deleting…" loading={deleteBusy} error={deleteError}
        description={deleting ? `${deleting.name}, ${placeLabel(deleting)} is not used by any show. Deleting it removes the venue and its other names.` : ''}
        onConfirm={() => void remove()} />
    </>
  )
}

function VenueRow({ venue, onEdit, onAliases, onMerge, onDelete }: {
  venue: DirectoryVenue
  onEdit: () => void
  onAliases: () => void
  onMerge: () => void
  onDelete: () => void
}) {
  const art = venue.image_url && isTrustedArtworkUrl(venue.image_url) ? venue.image_url : null
  const showsHref = `/profile/settings/admin/shows?${new URLSearchParams({ venue: venue.id, venue_name: venue.name })}`
  const counts = venue.show_count === 0
    ? 'No shows'
    : [countLabel(venue.show_count, 'show'), venue.upcoming_count > 0 ? `${venue.upcoming_count} upcoming` : null, venue.last_show ? `latest ${formatBostonDate(venue.last_show)}` : null].filter(Boolean).join(' · ')
  return (
    <IdentityRow
      thumb={<IdentityThumb src={art} kind="venue" size={44} />}
      title={<Link href={venuePath(venue)} className="hover:underline">{venue.name}</Link>}
      meta={(
        <>
          <span className="admin-row-line">{[placeLabel(venue), venue.country && venue.country !== 'US' ? venue.region : null, venue.address].filter(Boolean).join(' · ')}</span>
          <span className="admin-row-line">{counts}</span>
          {venue.aliases.length > 0 && <span className="admin-row-line">Also called {venue.aliases.join(', ')}</span>}
          <span className="admin-row-flags">
            {venue.possible_duplicate && <Badge variant="warning">Possible duplicate</Badge>}
            {!venue.address && <Badge variant="outline">No address</Badge>}
          </span>
        </>
      )}
      actions={(
        <>
          <Button variant="outline" className="admin-quick" onClick={onEdit}><Pencil aria-hidden="true" />Edit</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton type="button" label={`More actions for ${venue.name}, ${placeLabel(venue)}`} variant="outline"><MoreHorizontal aria-hidden="true" /></IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-w-72">
              <DropdownMenuItem asChild><Link href={venuePath(venue)}><ExternalLink aria-hidden="true" />Open venue page</Link></DropdownMenuItem>
              {venue.show_count > 0 && <DropdownMenuItem asChild><Link href={showsHref}><CalendarDays aria-hidden="true" />View its shows</Link></DropdownMenuItem>}
              <DropdownMenuItem onSelect={onEdit}><Pencil aria-hidden="true" />Edit venue</DropdownMenuItem>
              <DropdownMenuItem onSelect={onAliases}><Tags aria-hidden="true" />Other names</DropdownMenuItem>
              <DropdownMenuItem onSelect={onMerge}><GitMerge aria-hidden="true" />Merge into another venue</DropdownMenuItem>
              <DropdownMenuSeparator />
              {venue.show_count === 0
                ? <DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 aria-hidden="true" />Delete venue</DropdownMenuItem>
                : <DropdownMenuItem disabled><Trash2 aria-hidden="true" />Used by shows: merge instead of deleting</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    />
  )
}

// ---- Alternative names ---------------------------------------------------------------------------------------------

function AliasDialog({ venue, onClose, onChanged }: { venue: DirectoryVenue; onClose: () => void; onChanged: () => void }) {
  const [aliases, setAliases] = useState(venue.aliases)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const changed = useRef(false)

  const send = async (method: 'POST' | 'DELETE', alias: string) => {
    setBusy(method === 'POST' ? '+' : alias)
    setError('')
    try {
      const response = await fetch(`/api/venues/${venue.id}/aliases`, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ alias }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not save the change.')
      if (Array.isArray(data.aliases)) setAliases(data.aliases)
      changed.current = true
      if (method === 'POST') setText('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save the change.')
    } finally {
      setBusy(null)
    }
  }

  const close = () => { if (busy) return; if (changed.current) onChanged(); onClose() }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent size="form" busy={busy !== null}>
        <DialogHeader>
          <DialogTitle>Other names for {venue.name}</DialogTitle>
          <DialogDescription>
            Names this venue also goes by in {venue.city}, such as a former or shortened name. Venue search and Bulk Import
            suggest the venue for them; nothing is linked automatically. A name another venue in {venue.city} uses is refused.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {aliases.length === 0
            ? <p className="admin-card-lede">No other names yet.</p>
            : (
              <ul className="admin-alias-list" aria-label="Other names">
                {aliases.map((alias) => (
                  <li key={alias} className="admin-alias-item">
                    {alias}
                    <IconButton type="button" variant="ghost" label={`Remove ${alias}`} disabled={busy !== null} onClick={() => void send('DELETE', alias)}>
                      <X aria-hidden="true" />
                    </IconButton>
                  </li>
                ))}
              </ul>
            )}
          <form className="admin-alias-form" onSubmit={(event) => { event.preventDefault(); if (text.trim()) void send('POST', text.trim()) }}>
            <Field label="Add another name">
              <Input value={text} maxLength={200} onChange={(event) => setText(event.target.value)} disabled={busy !== null} />
            </Field>
            <Button type="submit" variant="outline" loading={busy === '+'} disabled={!text.trim() || busy !== null}>Add</Button>
          </form>
        </DialogBody>
        <DialogFooter error={error}>
          <Button type="button" onClick={close} disabled={busy !== null}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---- Possible duplicates -------------------------------------------------------------------------------------------

function Duplicates({ onMerge }: { onMerge: (source: MergeVenue, target: MergeVenue) => void }) {
  const [load, setLoad] = useState<Load<{ total: number; pairs: DuplicatePair[] }>>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/venues/directory?view=duplicates', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !Array.isArray(data?.pairs)) throw new Error('load')
        setLoad({ phase: 'ready', data })
      })
      .catch(() => { if (!controller.signal.aborted) setLoad({ phase: 'error' }) })
    return () => controller.abort()
  }, [attempt])

  if (load.phase === 'loading') return <AdminRecordsLoading label="Looking for possible duplicates" />
  if (load.phase === 'error') return <ErrorState title="Could not check for duplicates" description="Check your connection and try again." onRetry={() => { setLoad({ phase: 'loading' }); setAttempt((value) => value + 1) }} />
  const { total, pairs } = load.data
  if (pairs.length === 0) return <EmptyState icon={MapPin} title="No possible duplicates" description="No two venues in the same city share a name, another name or an address." />

  return (
    <>
      <p className="admin-card-lede">
        Pairs of venues in the same city with the same or a similar name, a shared other name, or the same address. These
        are suggestions: two rooms can share a building. Review each pair before merging; nothing is merged automatically.
      </p>
      <p className="admin-directory-count" role="status">
        {total > pairs.length ? `Showing ${pairs.length} of ${countLabel(total, 'pair')}` : countLabel(total, 'pair')}
      </p>
      <ul className="admin-cards">
        {pairs.map((pair) => (
          <li key={`${pair.a.id}-${pair.b.id}`} className="admin-pair">
            <div className="admin-row-flags">{pair.reasons.map((reason) => <Badge key={reason} variant="warning">{DUPLICATE_REASON_LABELS[reason]}</Badge>)}</div>
            <div className="admin-pair-venues">
              {[pair.a, pair.b].map((venue) => (
                <div key={venue.id} className="admin-pair-venue">
                  <strong><Link href={venuePath(venue)} className="hover:underline">{venue.name}</Link></strong>
                  <span>{[venue.city, venue.address].filter(Boolean).join(' · ')}</span>
                  <span>{countLabel(venue.show_count, 'show')}{venue.aliases.length > 0 ? ` · also called ${venue.aliases.join(', ')}` : ''}</span>
                </div>
              ))}
            </div>
            <div className="admin-pair-actions">
              <span className="admin-directory-count">Review the pair to choose which venue to keep.</span>
              <Button variant="outline" onClick={() => onMerge(pair.a, pair.b)}><GitMerge aria-hidden="true" />Review merge</Button>
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}

// ---- Merge ---------------------------------------------------------------------------------------------------------

/**
 * Controlled consolidation (B6): choose which venue stays, read exactly what will happen, confirm, then one database
 * transaction does it. The number of shows shown in the preview is sent with the request; if it changed, nothing happens.
 */
function MergeDialog({ source: first, target: second, pair, onClose, onMerged }: {
  source: MergeVenue
  target: MergeVenue | null
  pair: boolean
  onClose: () => void
  onMerged: (kept: MergeVenue, moved: number) => void
}) {
  const [other, setOther] = useState<MergeVenue | null>(second)
  // For a suggested pair either may stay; from a venue's own menu, that venue is the one removed.
  const [keepFirst, setKeepFirst] = useState(pair ? first.show_count >= (second?.show_count ?? 0) : false)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [counts, setCounts] = useState<Record<string, number>>({})
  const results = useRef(new Map<string, MergeVenue>())

  const search = useCallback(async (text: string, signal: AbortSignal) => {
    const response = await fetch(`/api/venues/directory?${new URLSearchParams({ q: text, limit: '8' })}`, { signal })
    const data = await response.json()
    if (!response.ok) throw new Error('search')
    return (data.venues as DirectoryVenue[]).filter((venue) => venue.id !== first.id).map((venue) => {
      results.current.set(venue.id, venue)
      return { id: venue.id, label: venue.name, detail: `${venue.city} · ${countLabel(venue.show_count, 'show')}` }
    })
  }, [first.id])

  const source = other ? (keepFirst ? other : first) : first
  const target = other ? (keepFirst ? first : other) : null
  const sourceShows = counts[source.id] ?? source.show_count
  const differentCity = target ? target.city.trim().toLowerCase() !== source.city.trim().toLowerCase() : false
  const sameName = target ? target.name.trim().toLowerCase() === source.name.trim().toLowerCase() : false

  const submit = async () => {
    if (!target) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/venues/merge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_id: source.id, target_id: target.id, expected_shows: sourceShows }),
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 409 && typeof data.show_count === 'number') {
        setCounts((current) => ({ ...current, [source.id]: data.show_count }))
        setConfirmed(false)
      }
      if (!response.ok) throw new Error(data.error || 'The venues could not be merged. Nothing was changed.')
      onMerged(target, data.shows_moved ?? sourceShows)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The venues could not be merged. Nothing was changed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy}>
        <DialogHeader>
          <DialogTitle>Merge venues</DialogTitle>
          <DialogDescription>One venue stays; the other is removed and its shows and names move to the one that stays.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!other && (
            <EntitySearchFilter label={`Merge ${first.name} into`} placeholder="Venue that stays"
              search={search} onChoose={(option: EntityOption) => { const venue = results.current.get(option.id); if (venue) { setOther(venue); setConfirmed(false) } }} />
          )}
          {other && pair && (
            <Field label="Venue that stays">
              <NativeSelect value={keepFirst ? 'first' : 'second'} disabled={busy} onChange={(event) => { setKeepFirst(event.target.value === 'first'); setConfirmed(false) }}>
                <option value="first">{first.name}, {first.city} ({countLabel(first.show_count, 'show')})</option>
                <option value="second">{other.name}, {other.city} ({countLabel(other.show_count, 'show')})</option>
              </NativeSelect>
            </Field>
          )}
          {other && !pair && (
            <div className="admin-pair-actions">
              <span className="admin-card-lede">Stays: <strong>{other.name}, {other.city}</strong></span>
              <Button variant="ghost" disabled={busy} onClick={() => { setOther(null); setConfirmed(false) }}>Choose another</Button>
            </div>
          )}
          {target && (
            <>
              <p className="admin-section-title">What will happen</p>
              <ul className="admin-merge-summary">
                <li>
                  {sourceShows === 0
                    ? `${source.name} has no shows.`
                    : `${countLabel(sourceShows, 'show')} at ${source.name} will use ${target.name}. Each show keeps the venue and city text it was saved with.`}
                </li>
                <li>
                  {sameName
                    ? 'The names are the same, so no other name is added.'
                    : `“${source.name}” is kept as another name of ${target.name}, unless another venue in ${target.city} already uses it.`}
                </li>
                {source.aliases.length > 0 && <li>Its other names move too: {source.aliases.join(', ')}.</li>}
                <li>{source.name}, {source.city} is deleted. Its venue page link opens {target.name} instead.</li>
                <li>The audit log records the merge. It cannot be undone automatically.</li>
              </ul>
              {differentCity && (
                <Alert tone="warning">
                  These venues are in different cities ({source.city} and {target.city}). Merge only if one city is a mistake.
                </Alert>
              )}
              <CheckboxField checked={confirmed} disabled={busy} onChange={(event) => setConfirmed(event.target.checked)}
                label={`Merge ${source.name} into ${target.name}`} description="I have checked these are the same venue." />
            </>
          )}
        </DialogBody>
        <DialogFooter error={error}>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={!target || !confirmed} loading={busy} onClick={() => void submit()}>
            {busy ? 'Merging…' : 'Merge venues'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
