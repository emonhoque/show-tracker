'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import dynamic from 'next/dynamic'
import Link from '@/components/PressLink'
import { CalendarDays, CircleCheck, ExternalLink, GitMerge, MapPin, MoreHorizontal, Navigation, Pencil, Plus, Tags, Trash2, X } from 'lucide-react'
import { AdminPageActions, AdminPageViews, AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { HeldBadges } from '@/components/admin/HeldBadges'
import { AdminFilters } from '@/components/admin/AdminFilters'
import { DirectoryPager, EntitySearchFilter, type EntityOption } from '@/components/admin/EntitySearchFilter'
import { CorrectionWorkCard } from '@/components/corrections/ReportCorrection'
import { useCorrectionWork, type CorrectionWork } from '@/components/corrections/useCorrectionWork'
import { VenueEditDialog } from '@/components/EntityDialogs'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, focusDialogTitle } from '@/components/ui/dialog'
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
import type { GuideTopic } from '@/lib/corrections'
import { isTrustedArtworkUrl, venuePath, type VenueIdentity } from '@/lib/entities'
import { failureText } from '@/lib/failure-text'
import { useAdminStatus, useMay } from '@/lib/hooks/use-admin-status'
import { useStartAddress } from '@/lib/hooks/use-start-address'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { useRememberedIn } from '@/lib/page-memory'
import { formatBostonDate } from '@/lib/time'
import { placeLabel } from '@/lib/place-label'
import {
  MISSING_FILTERS, MISSING_FILTER_LABELS, firstMissingField, missingDetails, namedIn, missingLabel, venueStart, type MissingFilter,
  type VenueField, type VenueMissingPage, type VenueView,
} from '@/lib/venue-details'
import './admin-directories.css'
import '@/components/settings/admin-directory.css'

// MAINT-22 (22B): Venue Management over the canonical venues table. The server pages, searches, filters and counts
// (GET /api/venues/directory → public.admin_venue_directory). Adding and editing use the existing venue form and routes;
// deleting uses the existing route, which refuses a venue any show uses. Alternative names and merging go through the
// database functions, which ask for the permission (MIG-162), refuse ambiguity and write the audit log. Duplicate suggestions
// are only suggestions: nothing is merged without a preview and an explicit confirmation.

type Load<T> = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; data: T }
/** What the merge dialog needs to describe one side. */
type MergeVenue = Pick<DuplicateVenue, 'id' | 'slug' | 'name' | 'city' | 'address' | 'aliases' | 'show_count'>

/** What each quick filter of Missing details found, for the line above the list. */
const MISSING_COUNT_TEXT: Record<MissingFilter, string> = {
  any: 'with details missing', location: 'without a full location', address: 'without a street address', time_zone: 'without a time zone', zone_unknown: 'with an unknown time zone', coordinates: 'without coordinates, or with doubtful ones', artwork: 'without artwork',
}

const MISSING_EMPTY_TEXT: Record<MissingFilter, string> = {
  any: 'Every venue has a location, a street address and a time zone.', location: 'Every venue has a location.', address: 'Every venue has a street address.',
  time_zone: 'Every venue has a time zone.', zone_unknown: 'Every time zone is one the application knows.', coordinates: 'Every venue has coordinates, and none look wrong.', artwork: 'Every venue has artwork.',
}

/** "Possible duplicates" is a view of its own: the pairs, why each is suggested and the merge. As a filter it listed the same venues without their other half. */
const LIST_FILTERS = VENUE_FILTERS.filter((value) => value !== 'duplicates')

const VenueGuideDialog = dynamic(() => import('@/components/admin/VenueGuideDialog').then((module) => module.VenueGuideDialog), { ssr: false })
// The drawings and lettering of the stamps are fetched with their view.
const VenueStamps = dynamic(() => import('@/components/admin/VenueStamps').then((module) => module.VenueStamps), { ssr: false, loading: () => <AdminRecordsLoading label="Loading stamps" /> })

const VenueGuides = dynamic(() => import('@/components/admin/VenueGuides').then((module) => module.VenueGuides), { ssr: false, loading: () => <AdminRecordsLoading label="Loading guides" /> })

/** Time zones, held badges and who is shown the guides are for full administrators (MIG-162). */
const useFullAdministrator = () => useAdminStatus().profile?.is_admin ?? false

const EMPTY_VENUE: VenueIdentity = { id: '', name: '', city: '', address: null, image_url: null }

export default function VenueManagement() {
  return (
    <AdminWorkspaceLayout section="venue-management" title="Venue Management">
      <Workspace />
    </AdminWorkspaceLayout>
  )
}

const noChanges = () => () => {}

/** The address chooses the view and only the browser knows it, so the workspace starts there: rendering "All venues" on the server first did not match. */
function Workspace() {
  const inBrowser = useSyncExternalStore(noChanges, () => true, () => false)
  return inBrowser ? <VenueWorkspace /> : <AdminRecordsLoading label="Loading venues" />
}

function VenueWorkspace() {
  const address = useStartAddress()
  const [start] = useState(() => venueStart(address()))
  const { profile } = useAdminStatus(), administrator = profile?.is_admin ?? false, mayMerge = useMay('venues.merge')
  const [chosen, setView] = useState<VenueView>(start.view)
  const view = chosen === 'guides' && profile && !administrator ? 'directory' : chosen
  const [missing, setMissing] = useState<MissingFilter>(start.missing)
  const [adding, setAdding] = useState(false)
  const [merge, setMerge] = useState<{ source: MergeVenue; target: MergeVenue | null; pair: boolean } | null>(null)
  const [version, setVersion] = useState(0)
  const [saved, setSaved] = useState(0)
  const { showToast } = useToast()
  const work = useCorrectionWork()

  useEffect(() => {
    const url = new URL(window.location.href)
    if (view === 'directory') url.searchParams.delete('view')
    else { url.searchParams.set('view', view); url.searchParams.delete('filter') }
    if (view === 'missing' && missing !== 'any') url.searchParams.set('missing', missing)
    else url.searchParams.delete('missing')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`)
  }, [view, missing])

  return (
    <div className="admin-directory-page">
      <AdminPageViews>
        <SegmentedControl className="shrink-0" label="Venue view" value={view} onValueChange={setView}
          options={[{ value: 'directory', ariaLabel: 'All venues', label: <>All<span className="max-[22.4rem]:hidden"> venues</span></> }, { value: 'missing', ariaLabel: 'Missing details', label: <>Missing<span className="max-[26rem]:hidden"> details</span></> }, {
            value: 'duplicates', ariaLabel: 'Possible duplicates',
            label: <><span className="max-[26rem]:hidden">Possible duplicates</span><span className="min-[26rem]:hidden">Duplicates</span></>,
          }, { value: 'stamps', label: 'Stamps' }, ...(administrator ? [{ value: 'guides' as const, label: 'Guides' }] : [])]} />
      </AdminPageViews>
      <AdminPageActions>
        <Button type="button" onClick={() => setAdding(true)}><Plus aria-hidden="true" />Add venue</Button>
      </AdminPageActions>
      <VenueCorrection work={work} onMerge={(source, target) => setMerge({ source, target, pair: target !== null })} onSaved={() => { setSaved((value) => value + 1); setVersion((value) => value + 1) }} />
      {administrator && <HeldBadges key={`h${saved}`} />}
      {view === 'stamps' && <VenueStamps key={`s${version}`} />}
      {view === 'guides' && administrator && <VenueGuides onMissing={() => { setMissing('coordinates'); setView('missing') }} />}
      {view === 'directory' || view === 'missing'
        ? <Directory key={`${view}${version}`} missing={view === 'missing' ? missing : null} onMissing={setMissing} onVenueSaved={() => setSaved((value) => value + 1)}
            onAdd={() => setAdding(true)} onMerge={mayMerge ? (source) => setMerge({ source, target: null, pair: false }) : undefined} />
        : view === 'duplicates' && <Duplicates key={`p${version}`} onMerge={mayMerge ? (a, b) => setMerge({ source: a, target: b, pair: true }) : undefined} />}
      {adding && (
        <VenueEditDialog mayManage canSetTimeZone={administrator} open value={EMPTY_VENUE} onOpenChange={(open) => { if (!open) setAdding(false) }}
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
            void work.saved()
          }} />
      )}
    </div>
  )
}

// ---- Directory -----------------------------------------------------------------------------------------------------

/** All venues, or (with `missing`) the ones whose record lacks a detail: the same search, order, rows and actions, with one row of quick filters. */
function Directory({ missing, onMissing, onVenueSaved, onAdd, onMerge }: {
  missing: MissingFilter | null
  onMissing: (filter: MissingFilter) => void
  onVenueSaved: () => void
  onAdd: () => void
  /** Without it the person may neither merge nor delete. */
  onMerge?: (venue: MergeVenue) => void
}) {
  const administrator = useFullAdministrator(), maySeeShows = useMay('shows.manage')
  const { showToast } = useToast()
  const memory = useReturnMemory(`admin:venues:${missing ? 'missing' : 'all'}`)
  const address = useStartAddress()
  const [q, setQ] = useRememberedIn(memory, 'q', '')
  const [query, setQuery] = useState(q)
  const [sort, setSort] = useRememberedIn<VenueSort>(memory, 'sort', missing ? 'shows' : 'name')
  // FT-0239: Data Management links here with the queue it counted (?filter=unused).
  const [filter, setFilter] = useRememberedIn<VenueFilter | null>(memory, 'filter', () => {
    if (missing) return null
    const wanted = address().get('filter')
    return LIST_FILTERS.find((value) => value === wanted) ?? null
  })
  const [offset, setOffset] = useRememberedIn(memory, 'offset', 0)
  const [attempt, setAttempt] = useState(0)
  const [load, setLoad] = useState<Load<VenueDirectoryPage & Partial<Pick<VenueMissingPage, 'counts'>> & { missing: MissingFilter | null }>>({ phase: 'loading' })
  const [editing, setEditing] = useState<{ venue: VenueIdentity; startOn?: VenueField } | null>(null)
  const [aliasesOf, setAliasesOf] = useState<DirectoryVenue | null>(null)
  const [guideOf, setGuideOf] = useState<DirectoryVenue | null>(null)
  const [deleting, setDeleting] = useState<DirectoryVenue | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const listTop = useRef<HTMLDivElement>(null)
  useReturnedScroll(memory, load.phase === 'ready')
  /** The place in the list of a venue just saved: if it leaves the list, the keyboard goes on from there. */
  const savedAt = useRef<number | null>(null)
  const reload = useCallback(() => setAttempt((value) => value + 1), [])

  useEffect(() => {
    if (query === q) return
    const timer = setTimeout(() => { setQ(query); setOffset(0) }, 300)
    return () => clearTimeout(timer)
  }, [query, q, setQ, setOffset])

  // The filter stays in the address, so a reload, a shared link or Back opens the same list.
  useEffect(() => {
    const url = new URL(window.location.href)
    if (filter) url.searchParams.set('filter', filter)
    else url.searchParams.delete('filter')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`)
  }, [filter])

  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ sort, offset: String(offset), limit: String(DIRECTORY_PAGE_SIZE) })
    if (q.trim()) params.set('q', q.trim())
    if (missing) { params.set('view', 'missing'); params.set('missing', missing) }
    else if (filter) params.set('filter', filter)
    fetch(`/api/venues/directory?${params}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !Array.isArray(data?.venues)) throw new Error('load')
        // The last venue of the last page is gone: the page before it, with the list on screen until it arrives.
        if (data.venues.length === 0 && data.total > 0 && offset > 0) { setOffset(Math.floor((data.total - 1) / DIRECTORY_PAGE_SIZE) * DIRECTORY_PAGE_SIZE); return }
        setLoad({ phase: 'ready', data: { ...data, missing } })
      })
      .catch(() => { if (!controller.signal.aborted) setLoad({ phase: 'error' }) })
    return () => controller.abort()
  }, [q, sort, filter, missing, offset, setOffset, attempt])

  const page = load.phase === 'ready' ? load.data : null
  // What the list on screen was read for: until the next answer arrives, its words belong to the filter before.
  const listed = page?.missing ?? missing
  // A saved venue that is complete leaves the list and takes its Edit button, and the focus, with it. The page stays where it is.
  useEffect(() => {
    const at = savedAt.current
    if (!page || at === null) return
    savedAt.current = null
    if (document.activeElement && document.activeElement !== document.body) return
    const region = listTop.current?.parentElement
    const buttons = region?.querySelectorAll<HTMLElement>('.admin-directory .admin-fix') ?? []
    const next = buttons[Math.min(at, buttons.length - 1)] ?? region?.querySelector<HTMLElement>('.admin-missing-filters [aria-pressed="true"]')
    next?.focus({ preventScroll: true })
  }, [page])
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
      setDeleteError(failureText(caught, 'Could not delete the venue.'))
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
        {!missing && <AdminFilters active={filter ? [{ key: filter, label: VENUE_FILTER_LABELS[filter], clear: () => { setFilter(null); setOffset(0) } }] : []}>
        <ChipGroup label="Show only">
          {LIST_FILTERS.map((value) => (
            <FilterChip key={value} selected={filter === value} onClick={() => { setFilter(filter === value ? null : value); setOffset(0) }}>{VENUE_FILTER_LABELS[value]}</FilterChip>
          ))}
        </ChipGroup>
        </AdminFilters>}
      </div>
      {missing && (
        <ChipGroup label="Missing" className="admin-missing-filters">
          {/* A time zone that cannot be read is a fault, not a gap: it is offered only where there is one. */}
          {MISSING_FILTERS.filter((value) => value !== 'zone_unknown' || missing === value || Boolean(page?.counts?.zone_unknown)).map((value) => (
            <FilterChip key={value} selected={missing === value} count={page?.counts?.[value]} onClick={() => { onMissing(value); setOffset(0) }}>{MISSING_FILTER_LABELS[value]}</FilterChip>
          ))}
        </ChipGroup>
      )}
      <p className="admin-directory-count" role="status">
        {!page ? 'Loading venues' : [countLabel(page.total, 'venue'), listed ? MISSING_COUNT_TEXT[listed] : filtered ? (page.total === 1 ? 'matches' : 'match') : ''].filter(Boolean).join(' ')}
      </p>

      {load.phase === 'loading' && <AdminRecordsLoading label="Loading venues" />}
      {load.phase === 'error' && <ErrorState title="Could not load venues" description="Check your connection and try again." onRetry={() => { setLoad({ phase: 'loading' }); reload() }} />}
      {page && page.venues.length === 0 && (
        filtered
          ? <EmptyState plain icon={MapPin} title="No venues match" description="Try a different search or filter." actionLabel="Clear search and filters" onAction={clearAll} />
          : listed ? <EmptyState plain icon={CircleCheck} title="Everything is filled in" description={MISSING_EMPTY_TEXT[listed]} />
          : <EmptyState icon={MapPin} title="No venues yet" description="Venues are added from a show or with Add venue." actionLabel="Add venue" onAction={onAdd} />
      )}
      {page && page.venues.length > 0 && (
        <>
          <IdentityList className="admin-directory">
            {page.venues.map((venue) => (
              <VenueRow key={venue.id} venue={venue} missing={listed} maySeeShows={maySeeShows}
                onEdit={() => setEditing({ venue: { id: venue.id, name: venue.name, city: venue.city, address: venue.address, image_url: venue.image_url, region: venue.region ?? null, country: venue.country ?? null, time_zone: venue.time_zone }, startOn: listed ? firstMissingField(venue, listed) : undefined })}
                onGuide={() => setGuideOf(venue)}
                onAliases={() => setAliasesOf(venue)}
                onMerge={onMerge && (() => onMerge(venue))}
                onDelete={onMerge && (() => { setDeleteError(''); setDeleting(venue) })} />
            ))}
          </IdentityList>
          <DirectoryPager offset={page.offset} limit={page.limit} total={page.total} noun="Venue"
            onPage={setOffset} />
        </>
      )}

      {editing && (
        <VenueEditDialog mayManage canSetTimeZone={administrator} open value={editing.venue} startOn={editing.startOn} onOpenChange={(open) => { if (!open) setEditing(null) }}
          onSaved={(saved) => {
            showToast({ title: 'Venue saved', description: `${saved.name}, ${placeLabel(saved)}`, type: 'success', duration: 4000 })
            onVenueSaved()
            if (missing) savedAt.current = page?.venues.findIndex((venue) => venue.id === saved.id) ?? null
            reload()
          }} />
      )}
      {guideOf && (
        <VenueGuideDialog venue={guideOf} onClose={() => setGuideOf(null)}
          onSaved={(saved) => {
            setGuideOf(null)
            showToast({ title: 'Guide saved', description: `${saved.name}, ${placeLabel(saved)}`, type: 'success', duration: 4000 })
            if (missing) savedAt.current = page?.venues.findIndex((venue) => venue.id === saved.id) ?? null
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

function VenueRow({ venue, missing, maySeeShows, onEdit, onGuide, onAliases, onMerge, onDelete }: {
  venue: DirectoryVenue
  missing: MissingFilter | null
  maySeeShows: boolean
  onEdit: () => void
  onGuide: () => void
  onAliases: () => void
  onMerge?: () => void
  onDelete?: () => void
}) {
  const art = venue.image_url && isTrustedArtworkUrl(venue.image_url) ? venue.image_url : null
  // All venues says only that the address is missing. Artwork and coordinates are optional, so they are named where they were asked for.
  const lacking = missingDetails(venue).filter((detail) => (missing ? namedIn(missing, detail, venue) : detail === 'address'))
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
            {lacking.map((detail) => <Badge key={detail} variant="outline">{missingLabel(venue, detail)}</Badge>)}
          </span>
        </>
      )}
      actions={(
        <>
          {/* Filling in what is missing is what that view is for, so its Edit does not fold into the menu on a phone. */}
          <Button variant="outline" className={missing ? 'admin-fix' : 'admin-quick'} aria-label={`Edit ${venue.name}`} onClick={missing === 'coordinates' ? onGuide : onEdit}><Pencil aria-hidden="true" /><span className="admin-fix-label">Edit</span></Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton type="button" label={`More actions for ${venue.name}, ${placeLabel(venue)}`} variant="outline"><MoreHorizontal aria-hidden="true" /></IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-w-72">
              <DropdownMenuItem asChild><Link href={venuePath(venue)}><ExternalLink aria-hidden="true" />Open venue page</Link></DropdownMenuItem>
              {maySeeShows && venue.show_count > 0 && <DropdownMenuItem asChild><Link href={showsHref}><CalendarDays aria-hidden="true" />View its shows</Link></DropdownMenuItem>}
              <DropdownMenuItem onSelect={onEdit}><Pencil aria-hidden="true" />Edit venue</DropdownMenuItem>
              <DropdownMenuItem onSelect={onGuide}><Navigation aria-hidden="true" />Getting there</DropdownMenuItem>
              <DropdownMenuItem onSelect={onAliases}><Tags aria-hidden="true" />Other names</DropdownMenuItem>
              {onMerge && <DropdownMenuItem onSelect={onMerge}><GitMerge aria-hidden="true" />Merge into another venue</DropdownMenuItem>}
              {onDelete && <DropdownMenuSeparator />}
              {!onDelete ? null : venue.show_count === 0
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

function AliasDialog({ venue, proposed, onClose, onChanged }: { venue: DirectoryVenue; /** What a correction proposes. */ proposed?: string | null; onClose: () => void; onChanged: () => void }) {
  const [aliases, setAliases] = useState(venue.aliases)
  const [text, setText] = useState(proposed ?? '')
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
      setError(failureText(caught, 'Could not save the change.'))
    } finally {
      setBusy(null)
    }
  }

  const close = () => { if (busy) return; if (changed.current) onChanged(); onClose() }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent size="form" busy={busy !== null} onOpenAutoFocus={focusDialogTitle}>
        <DialogHeader>
          <DialogTitle tabIndex={-1}>Other names</DialogTitle>
          <DialogDescription>{venue.name}, {venue.city}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {aliases.length === 0
            ? <p className="admin-card-lede">No other names yet. Search and the AI Importer use them to suggest this venue.</p>
            : (
              <ul className="admin-alias-list" aria-label="Other names">
                {aliases.map((alias) => (
                  <li key={alias} className="admin-alias-item">
                    <span>{alias}</span>
                    <IconButton type="button" variant="ghost" size="icon-sm" label={`Remove ${alias}`} disabled={busy !== null} onClick={() => void send('DELETE', alias)}>
                      <X aria-hidden="true" />
                    </IconButton>
                  </li>
                ))}
              </ul>
            )}
          <form className="admin-alias-form" onSubmit={(event) => { event.preventDefault(); if (text.trim()) void send('POST', text.trim()) }}>
            <Field label="Add a name" description={proposed && text === proposed ? 'From the correction' : undefined}>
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

function Duplicates({ onMerge }: { onMerge?: (source: MergeVenue, target: MergeVenue) => void }) {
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
              {onMerge && <Button variant="outline" onClick={() => onMerge(pair.a, pair.b)}><GitMerge aria-hidden="true" />Review merge</Button>}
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
      setError(failureText(caught, 'The venues could not be merged. Nothing was changed.'))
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

/** One venue as the directory lists it; null when it is gone. */
async function readVenue(id: string, name: string): Promise<DirectoryVenue | null> {
  const response = await fetch(`/api/venues/directory?${new URLSearchParams({ q: name, limit: '100' })}`, { cache: 'no-store' })
  const data = await response.json().catch(() => null)
  if (!response.ok || !Array.isArray(data?.venues)) throw new Error('This venue could not be read. Try again.')
  return (data.venues as DirectoryVenue[]).find((venue) => venue.id === id) ?? null
}

/** The workspace opened from a correction (V2.3.6): what is asked, and its window once with the value the member proposed. */
function VenueCorrection({ work, onMerge, onSaved }: { work: CorrectionWork; onMerge: (source: MergeVenue, target: MergeVenue | null) => void; onSaved: () => void }) {
  const { correction, state } = work
  const { showToast } = useToast()
  const administrator = useFullAdministrator(), mayMerge = useMay('venues.merge')
  const [venue, setVenue] = useState<DirectoryVenue | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const merge = useRef(onMerge)
  useEffect(() => { merge.current = onMerge })
  // What the correction asks for beyond managing venues.
  const beyond = correction?.topic === 'duplicate' && !mayMerge ? 'You don’t have permission to merge venues.'
    : correction?.topic === 'time_zone' && !administrator ? 'Only full administrators can change a time zone, because it affects the times of past shows.' : null
  const open = useCallback(async () => {
    if (!correction?.record || beyond) return
    setReading(true)
    setError('')
    try {
      const { record, other, topic } = correction
      const [found, second] = await Promise.all([readVenue(record.id, record.label), topic === 'duplicate' && other ? readVenue(other.id, other.label) : null])
      if (!found) throw new Error('This venue no longer exists.')
      if (topic === 'duplicate') merge.current(found, second)
      else setVenue(found)
    } catch (caught) { setError(failureText(caught, 'This venue could not be read. Try again.')) } finally { setReading(false) }
  }, [correction, beyond])
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || state !== 'open') return
    opened.current = true
    void open()
  }, [state, open])
  const done = (text: string) => { showToast({ title: text, type: 'success', duration: 4000 }); onSaved(); void work.saved() }
  const { topic, proposed } = correction ?? {}
  return (
    <>
      <CorrectionWorkCard work={{ ...work, error: work.error || error }} automatic={Boolean(proposed)}>
        {beyond && <p>{beyond}</p>}
        {correction?.record && !beyond && <Button type="button" variant="outline" loading={reading} onClick={() => void open()}>{topic === 'alias' ? 'Edit names' : topic === 'arrival' ? 'Edit getting there' : topic === 'duplicate' ? 'Merge venues' : 'Edit venue'}</Button>}
      </CorrectionWorkCard>
      {venue && topic === 'alias' && <AliasDialog venue={venue} proposed={proposed?.value} onClose={() => setVenue(null)} onChanged={() => done('Other names saved')} />}
      {venue && topic === 'arrival' && (
        <VenueGuideDialog venue={venue} proposed={proposed?.field ? { field: proposed.field as GuideTopic, value: proposed.value ?? '' } : null} onClose={() => setVenue(null)} onSaved={() => { setVenue(null); done('Guide saved') }} />
      )}
      {venue && (topic === 'region' || topic === 'time_zone') && (
        <VenueEditDialog mayManage canSetTimeZone={administrator} open value={{ id: venue.id, name: venue.name, city: venue.city, address: venue.address, image_url: venue.image_url }} startOn={topic}
          proposed={topic === 'region' ? { country: proposed?.country, region: proposed?.region } : { time_zone: proposed?.value }}
          onOpenChange={(next) => { if (!next) setVenue(null) }} onSaved={() => done('Venue saved')} />
      )}
    </>
  )
}
