'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from '@/components/PressLink'
import { CalendarClock, CalendarDays, ExternalLink, FileUp, Layers, MapPin, MoreHorizontal, Pencil, Plus, Ticket, Trash2, UserRound, X } from 'lucide-react'
import { AddShowDialog } from '@/components/ShowForms'
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import { AdminPageActions, AdminPageViews, AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { AdminFilters, type ActiveFilter } from '@/components/admin/AdminFilters'
import { DirectoryPager, EntitySearchFilter, type EntityOption } from '@/components/admin/EntitySearchFilter'
import { RecycleShowsDialog } from '@/components/admin/RecycleShowsDialog'
import { RecyclingBin } from '@/components/admin/RecyclingBin'
import { useShowManagement } from '@/components/ShowManagement'
import { ShowStatusBadge } from '@/components/ShowStatus'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { CheckboxField, Field } from '@/components/ui/form'
import { IdentityList, IdentityRow, IdentityThumb } from '@/components/ui/identity-row'
import { SearchField } from '@/components/ui/search-field'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import {
  DIRECTORY_PAGE_SIZE, RSVP_FLAGS, SHOW_FLAGS, SHOW_FLAG_LABELS, SHOW_GAP_TONES, SHOW_SORTS, SHOW_SORT_LABELS, SHOW_STATUSES, SHOW_STATUS_LABELS, SHOW_WHEN, SHOW_WHEN_LABELS, TICKET_LINK_FLAGS, isTicketLinkFlag,
  countLabel, showGaps, type DirectoryShow, type ShowDirectoryPage, type ShowFlag, type ShowSort, type ShowStatusFilter, type ShowWhen,
} from '@/lib/admin-directories'
import { artistPath, isTrustedArtworkUrl, venuePath } from '@/lib/entities'
import { failureText } from '@/lib/failure-text'
import { addedText, addShowsToGroup, type MoveQuestion, type MovingShow } from '@/lib/group-membership'
import { MoveShowsDialog } from '@/components/groups/MoveShowsDialog'
import { mayWith, profileAccess } from '@/lib/permissions'
import { useAdminStatus, useMay } from '@/lib/hooks/use-admin-status'
import { useStartAddress } from '@/lib/hooks/use-start-address'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { useRememberedIn } from '@/lib/page-memory'
import { settingsHref } from '@/lib/settings-sections'
import { seriesPath, showPath } from '@/lib/show-share'
import { formatUserTime } from '@/lib/time'
import type { Show } from '@/lib/types'
import './admin-directories.css'
import '@/components/settings/admin-directory.css'

// MAINT-22 (22A): Show Management, the directory of every show, for whoever may manage shows (MIG-164). The server pages, searches and filters
// (GET /api/shows/directory → public.admin_show_directory); the browser holds one page. Editing and deleting are the
// existing shared flows (useShowManagement: the same editor, validation, confirmation and recycling as the show
// page). The one multi-show action is the existing "add shows to a group". The member Shows page is unchanged.

interface Filters {
  q: string
  when: ShowWhen
  year: string
  sort: ShowSort
  flag: ShowFlag | null
  status: ShowStatusFilter | null
  venue: EntityOption | null
  artist: EntityOption | null
  group: EntityOption | null
}

const EMPTY: Filters = { q: '', when: 'all', year: '', sort: 'date_desc', flag: null, status: null, venue: null, artist: null, group: null }

const ENTITY_LABELS = { venue: 'Venue', artist: 'Artist', group: 'Group' } as const

type Load = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; page: ShowDirectoryPage }

/** Filters carried in the address (from Venue Management, Data Management, or a refresh). */
function initialFilters(params: URLSearchParams): Filters {
  const entity = (id: string | null, label: string | null): EntityOption | null => (id && /^[0-9a-f-]{36}$/i.test(id) ? { id, label: label || 'Selected' } : null)
  const flag = params.get('flag')
  const when = params.get('when')
  const status = params.get('status')
  return {
    ...EMPTY,
    q: params.get('q') ?? '',
    when: SHOW_WHEN.includes(when as ShowWhen) ? (when as ShowWhen) : 'all',
    year: /^\d{4}$/.test(params.get('year') ?? '') ? params.get('year')! : '',
    sort: SHOW_SORTS.includes(params.get('sort') as ShowSort) ? (params.get('sort') as ShowSort) : EMPTY.sort,
    flag: SHOW_FLAGS.includes(flag as ShowFlag) ? (flag as ShowFlag) : null,
    status: SHOW_STATUSES.includes(status as ShowStatusFilter) ? (status as ShowStatusFilter) : null,
    venue: entity(params.get('venue'), params.get('venue_name')),
    artist: entity(params.get('artist'), params.get('artist_name')),
    group: entity(params.get('group'), params.get('group_name')),
  }
}

function addressFor(filters: Filters) {
  const params = new URLSearchParams()
  if (filters.q.trim()) params.set('q', filters.q.trim())
  if (filters.when !== 'all') params.set('when', filters.when)
  if (filters.year) params.set('year', filters.year)
  if (filters.sort !== EMPTY.sort) params.set('sort', filters.sort)
  if (filters.flag) params.set('flag', filters.flag)
  if (filters.status) params.set('status', filters.status)
  for (const key of ['venue', 'artist', 'group'] as const) {
    const value = filters[key]
    if (value) { params.set(key, value.id); params.set(`${key}_name`, value.label) }
  }
  return `${window.location.pathname}${params.size ? `?${params}` : ''}`
}

type View = 'shows' | 'recycling'

/** FT-0304: the recycling bin is a second view of this page (?view=recycling), so the address can link straight to it. */
function initialView(params: URLSearchParams): View {
  return params.get('view') === 'recycling' ? 'recycling' : 'shows'
}

export default function ShowManagementDirectory() {
  const address = useStartAddress()
  const [view, setView] = useState<View>(() => initialView(address()))
  /** The list's own address while the recycling bin is open, so its search and filters are there on the way back. */
  const listAddress = useRef('')
  const choose = (next: View) => {
    if (next === 'recycling') listAddress.current = window.location.search
    setView(next)
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${next === 'recycling' ? '?view=recycling' : listAddress.current}`)
  }
  // Which view an address opens is known once it is known what the person may do.
  const access = profileAccess(useAdminStatus().profile), mayRecycle = mayWith(access, 'shows.recycle')
  return (
    <AdminWorkspaceLayout section="show-management" title="Show Management">
      {mayRecycle && <AdminPageViews>
        <SegmentedControl className="shrink-0" label="View" value={view} onValueChange={choose}
          options={[{ value: 'shows', label: 'Shows' }, { value: 'recycling', label: 'Recycling bin' }]} />
      </AdminPageViews>}
      {view === 'recycling' && !access ? <AdminRecordsLoading label="Loading the recycling bin" /> : view === 'recycling' && mayRecycle ? <RecyclingBin /> : <Directory />}
    </AdminWorkspaceLayout>
  )
}

function Directory() {
  const { showToast } = useToast()
  const memory = useReturnMemory('admin:shows')
  const address = useStartAddress()
  const [filters, setFilters] = useRememberedIn<Filters>(memory, 'filters', () => initialFilters(address()))
  const [query, setQuery] = useState(filters.q)
  const [offset, setOffset] = useRememberedIn(memory, 'offset', 0)
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [adding, setAdding] = useState(false)
  const addMounted = useOnceOpen(adding)
  const [addSession, setAddSession] = useState(0)
  const [grouping, setGrouping] = useState(false)
  /** The shows being moved to the recycling bin (FT-0310 bulk, or one from a row's menu), held so the dialog reads a stable list. */
  const [recycling, setRecycling] = useState<Array<{ id: string; title: string }> | null>(null)
  const [moreFilters, setMoreFilters] = useState(Boolean(filters.venue || filters.artist || filters.group))
  const [groups, setGroups] = useState<EntityOption[] | null>(null)
  const listTop = useRef<HTMLDivElement>(null)
  useReturnedScroll(memory, load.phase === 'ready')

  const reload = useCallback(() => setAttempt((value) => value + 1), [])
  const administrator = useAdminStatus().profile?.is_admin ?? false, mayGroup = useMay('groups.manage'), mayRecycle = useMay('shows.recycle')
  const management = useShowManagement({ onChanged: reload, mayRecycle, mayGroup })

  // Typing settles for a moment before the server is asked.
  useEffect(() => {
    if (query === filters.q) return
    const timer = setTimeout(() => { setFilters((current) => ({ ...current, q: query })); setOffset(0) }, 300)
    return () => clearTimeout(timer)
  }, [query, filters.q, setFilters, setOffset])

  useEffect(() => {
    window.history.replaceState(window.history.state, '', addressFor(filters))
  }, [filters])

  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ sort: filters.sort, when: filters.when, offset: String(offset), limit: String(DIRECTORY_PAGE_SIZE) })
    if (filters.q.trim()) params.set('q', filters.q.trim())
    if (filters.year) params.set('year', filters.year)
    if (filters.flag) params.set('flag', filters.flag)
    if (filters.status) params.set('status', filters.status)
    if (filters.venue) params.set('venue_id', filters.venue.id)
    if (filters.artist) params.set('artist_id', filters.artist.id)
    if (filters.group) params.set('group_id', filters.group.id)
    fetch(`/api/shows/directory?${params}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !data?.shows) throw new Error('load')
        setLoad({ phase: 'ready', page: data as ShowDirectoryPage })
        setSelected((current) => new Set([...current].filter((id) => (data as ShowDirectoryPage).shows.some((show) => show.id === id))))
      })
      .catch(() => { if (!controller.signal.aborted) setLoad({ phase: 'error' }) })
    return () => controller.abort()
  }, [filters, offset, attempt])

  // Groups are few: the filter and "Add to group" share one list, read when first needed.
  useEffect(() => {
    if (!(moreFilters || grouping) || groups) return
    fetch('/api/series', { cache: 'no-store' })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !Array.isArray(data?.series)) throw new Error('load')
        setGroups((data.series as Array<{ id: string; name: string; show_count: number }>).map((group) => ({ id: group.id, label: group.name, detail: countLabel(group.show_count, 'show') })))
      })
      .catch(() => setGroups([]))
  }, [moreFilters, grouping, groups])

  const change = (patch: Partial<Filters>) => { setFilters((current) => ({ ...current, ...patch })); setOffset(0) }
  const clearAll = () => { setQuery(''); setFilters(EMPTY); setOffset(0) }
  const page = load.phase === 'ready' ? load.page : null
  const filtered = Boolean(filters.q.trim() || filters.when !== 'all' || filters.year || filters.flag || filters.status || filters.venue || filters.artist || filters.group)

  const active: ActiveFilter[] = [
    ...(filters.when !== 'all' ? [{ key: 'when', label: SHOW_WHEN_LABELS[filters.when], clear: () => change({ when: 'all' }) }] : []),
    ...(filters.year ? [{ key: 'year', label: filters.year, clear: () => change({ year: '' }) }] : []),
    ...(filters.status ? [{ key: 'status', label: SHOW_STATUS_LABELS[filters.status], clear: () => change({ status: null }) }] : []),
    ...(filters.flag ? [{ key: 'flag', label: SHOW_FLAG_LABELS[filters.flag], clear: () => change({ flag: null }) }] : []),
    ...(['venue', 'artist', 'group'] as const).flatMap((key) => {
      const chosen = filters[key]
      return chosen ? [{ key, label: `${ENTITY_LABELS[key]}: ${chosen.label}`, clear: () => change({ [key]: null }) }] : []
    }),
  ]

  const searchVenues = useCallback(async (text: string, signal: AbortSignal) => {
    const response = await fetch(`/api/venues?q=${encodeURIComponent(text)}`, { signal })
    const data = await response.json()
    if (!response.ok) throw new Error('search')
    return (data.venues as Array<{ id: string; name: string; city: string; show_count: number }>).map((venue) => ({ id: venue.id, label: venue.name, detail: `${venue.city} · ${countLabel(venue.show_count, 'show')}` }))
  }, [])
  const searchArtists = useCallback(async (text: string, signal: AbortSignal) => {
    const response = await fetch(`/api/artists/identities?q=${encodeURIComponent(text)}`, { signal })
    const data = await response.json()
    if (!response.ok) throw new Error('search')
    return ((data.artists ?? []) as Array<{ id: string; artist_name: string; disambiguation: string | null; lineup_count?: number }>)
      .map((artist) => ({ id: artist.id, label: artist.artist_name, detail: [artist.disambiguation, typeof artist.lineup_count === 'number' ? countLabel(artist.lineup_count, 'show') : null].filter(Boolean).join(' · ') || undefined }))
  }, [])

  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current)
    if (!next.delete(id)) next.add(id)
    return next
  })

  const openAddShow = () => { setAddSession((value) => value + 1); setAdding(true) }

  return (
    <div className="admin-directory-page">
      <AdminPageActions>
        {administrator && <Button variant="outline" asChild className="admin-action-secondary">
          <Link href={settingsHref('bulk-import')} title="Import & Export"><FileUp aria-hidden="true" /><span className="admin-action-label">Import &amp; Export</span></Link>
        </Button>}
        <Button type="button" onClick={openAddShow}>
          <Plus aria-hidden="true" />Add show
        </Button>
      </AdminPageActions>
      <div ref={listTop} className="admin-toolbar">
        <SearchField label="Search shows" placeholder="Title, artist, venue, city or group" value={query} maxLength={100}
          onValueChange={setQuery} onClear={() => change({ q: '' })} />
        <NativeSelect aria-label="Sort shows" value={filters.sort} onChange={(event) => change({ sort: event.target.value as ShowSort })}>
          {SHOW_SORTS.map((value) => <option key={value} value={value}>{SHOW_SORT_LABELS[value]}</option>)}
        </NativeSelect>
      <AdminFilters active={active}>
      <div className="admin-show-filters">
        <SegmentedControl className="shrink-0" label="When" value={filters.when} onValueChange={(when) => change({ when })}
          options={SHOW_WHEN.map((value) => ({ value, label: SHOW_WHEN_LABELS[value] }))} />
        <NativeSelect aria-label="Year" value={filters.year} wrapperClassName="admin-year-select" onChange={(event) => change({ year: event.target.value })}>
          <option value="">Any year</option>
          {(page?.years ?? []).map((year) => <option key={year} value={String(year)}>{year}</option>)}
        </NativeSelect>
        <Button variant="outline" aria-expanded={moreFilters} aria-controls="show-more-filters" onClick={() => setMoreFilters(!moreFilters)}>
          {moreFilters ? 'Fewer filters' : 'Venue, artist or group'}
        </Button>
      </div>
      {moreFilters && (
        <div id="show-more-filters" className="admin-more-filters">
          <EntitySearchFilter label="Filter by venue" visibleLabel="Filter by venue" placeholder="Venue name" search={searchVenues} onChoose={(venue) => change({ venue })} />
          <EntitySearchFilter label="Filter by artist" visibleLabel="Filter by artist" placeholder="Artist name" search={searchArtists} onChoose={(artist) => change({ artist })} />
          <Field label="Filter by group">
            <NativeSelect value={filters.group?.id ?? ''} disabled={!groups}
              onChange={(event) => {
                const group = groups?.find((option) => option.id === event.target.value) ?? null
                change({ group })
              }}>
              <option value="">{groups ? 'Any group' : 'Loading groups…'}</option>
              {(groups ?? []).map((group) => <option key={group.id} value={group.id}>{group.label}</option>)}
            </NativeSelect>
          </Field>
        </div>
      )}
      {([['Completeness', SHOW_FLAGS.filter((flag) => !RSVP_FLAGS.includes(flag) && !isTicketLinkFlag(flag))], ['Ticket links', TICKET_LINK_FLAGS], ['RSVPs', RSVP_FLAGS]] as const).map(([label, flags]) => (
        <ChipGroup key={label} label={label}>
          {flags.map((flag) => (
            <FilterChip key={flag} selected={filters.flag === flag} onClick={() => change({ flag: filters.flag === flag ? null : flag })}>{SHOW_FLAG_LABELS[flag]}</FilterChip>
          ))}
        </ChipGroup>
      ))}
      <ChipGroup label="Status">
        {SHOW_STATUSES.map((status) => (
          <FilterChip key={status} selected={filters.status === status} onClick={() => change({ status: filters.status === status ? null : status })}>{SHOW_STATUS_LABELS[status]}</FilterChip>
        ))}
      </ChipGroup>
      {(filters.venue || filters.artist || filters.group) && (
        <ChipGroup label="Active filters">
          {(['venue', 'artist', 'group'] as const).map((key) => filters[key] && (
            <FilterChip key={key} selected onClick={() => change({ [key]: null })} aria-label={`Remove the ${key} filter ${filters[key]!.label}`}>
              {ENTITY_LABELS[key]}: {filters[key]!.label}<X aria-hidden="true" className="size-3.5" />
            </FilterChip>
          ))}
        </ChipGroup>
      )}
      </AdminFilters>
      </div>
      <p className="admin-directory-count" role="status">
        {page ? (filtered ? `${countLabel(page.total, 'show')} ${page.total === 1 ? 'matches' : 'match'}` : countLabel(page.total, 'show')) : 'Loading shows'}
      </p>

      {load.phase === 'loading' && <AdminRecordsLoading label="Loading shows" />}
      {load.phase === 'error' && <ErrorState title="Could not load shows" description="Check your connection and try again." onRetry={() => { setLoad({ phase: 'loading' }); reload() }} />}
      {page && page.shows.length === 0 && (
        filtered
          ? <EmptyState plain icon={CalendarDays} title="No shows match" description="Try a different search or filter." actionLabel="Clear search and filters" onAction={clearAll} />
          : <EmptyState icon={CalendarDays} title="No shows yet" description="Shows appear here once they are added." actionLabel="Add show" onAction={openAddShow} />
      )}
      {page && page.shows.length > 0 && (
        <>
          <IdentityList className="admin-directory admin-show-list">
            {page.shows.map((show) => (
              <ShowRow key={show.id} show={show} selected={selected.has(show.id)} onToggle={mayGroup || mayRecycle ? () => toggle(show.id) : undefined}
                onEdit={() => management.editShow({ id: show.id } as Show)}
                onChangeStatus={administrator ? () => management.changeStatus({ ...show, venue_time_zone: null }) : undefined}
                onDelete={mayRecycle ? () => management.requestDelete({ id: show.id, title: show.title }) : undefined}
                onFilter={(patch) => { change(patch); setMoreFilters(true); listTop.current?.scrollIntoView({ block: 'nearest' }) }} />
            ))}
          </IdentityList>
          <DirectoryPager offset={page.offset} limit={page.limit} total={page.total} noun="Show"
            onPage={setOffset} />
        </>
      )}

      {selected.size > 0 && (
        <div className="admin-selection" role="region" aria-label="Selected shows">
          <p role="status">{countLabel(selected.size, 'show')} selected</p>
          {mayGroup && <Button variant="outline" onClick={() => setGrouping(true)}><Layers aria-hidden="true" />Add to group</Button>}
          {mayRecycle && <Button variant="outline" onClick={() => setRecycling(page?.shows.filter((show) => selected.has(show.id)).map((show) => ({ id: show.id, title: show.title })) ?? [])}><Trash2 aria-hidden="true" />Move to recycling bin</Button>}
          <Button variant="ghost" onClick={() => setSelected(new Set())}>Clear selection</Button>
        </div>
      )}

      {addMounted && <AddShowDialog
        key={addSession}
        open={adding}
        onOpenChange={setAdding}
        onShowAdded={() => {
          showToast({ title: 'Show added', type: 'success', duration: 4000 })
          reload()
        }}
      />}
      {management.dialogs}
      {recycling && recycling.length > 0 && (
        <RecycleShowsDialog shows={recycling} onClose={() => setRecycling(null)}
          onDone={(count) => {
            setRecycling(null)
            setSelected(new Set())
            showToast({ title: `${countLabel(count, 'show')} moved to the recycling bin`, description: 'Restore them from the Recycling bin view.', type: 'success', duration: 5000 })
            reload()
          }} />
      )}
      <AddToGroup open={grouping} onOpenChange={setGrouping} groups={groups} showIds={[...selected]}
        onDone={(name, added) => {
          showToast({ title: addedText(added), description: added === 0 ? `Every selected show belongs to “${name}”.` : `To “${name}”.`, type: 'success', duration: 4000 })
          setSelected(new Set())
          reload()
        }} />
    </div>
  )
}

function ShowRow({ show, selected, onToggle, onEdit, onChangeStatus, onDelete, onFilter }: {
  show: DirectoryShow
  selected: boolean
  /** Each only when the person may do it. */
  onToggle?: () => void
  onEdit: () => void
  onChangeStatus?: () => void
  onDelete?: () => void
  onFilter: (patch: Partial<Filters>) => void
}) {
  const art = show.poster_url && isTrustedArtworkUrl(show.poster_url) ? show.poster_url : null
  const href = showPath({ id: show.id, slug: show.slug })
  const headliners = show.lineup.filter((entry) => entry.billing === 'Headliner')
  const others = show.lineup.filter((entry) => entry.billing !== 'Headliner')
  const more = show.lineup_count - show.lineup.length
  const gaps = showGaps(show)
  const linked = show.lineup.filter((entry) => entry.artist_id)
  return (
    <IdentityRow
      thumb={(
        <span className="admin-row-lead">
          {onToggle && <CheckboxField className="admin-row-check" checked={selected} onChange={onToggle}
            label={<span className="sr-only">Select {show.title}</span>} />}
          <IdentityThumb src={art} kind="show" size={44} />
        </span>
      )}
      title={<Link href={href} className="hover:underline">{show.title}</Link>}
      meta={(
        <>
          <span className="admin-row-line">
            {formatUserTime(show.date_time, show.time_local)} · {show.venue}, {show.city}
          </span>
          {show.group && <span className="admin-row-line">{show.group.name}</span>}
          {show.lineup_count > 0 && (
            <span className="admin-row-line admin-row-lineup">
              {headliners.map((entry, index) => <span key={`h${index}`} className="admin-lineup-head">{index > 0 && ' · '}{entry.name}</span>)}
              {others.length > 0 && <span>{headliners.length > 0 && ' · '}{others.map((entry) => entry.name).join(' · ')}</span>}
              {more > 0 && <span> · +{more} more</span>}
            </span>
          )}
          {show.ticket_link && (show.ticket_link.site || show.ticket_link.reasons.length > 0) && (
            <span className="admin-row-line">{[show.ticket_link.site, ...show.ticket_link.reasons].filter(Boolean).join(' · ')}</span>
          )}
          <span className="admin-row-flags">
            <ShowStatusBadge show={{ ...show, venue_time_zone: null }} />
            {gaps.map((gap) => <Badge key={gap} variant={SHOW_GAP_TONES[gap]}>{SHOW_FLAG_LABELS[gap]}</Badge>)}
          </span>
        </>
      )}
      actions={(
        <>
          <Button variant="outline" className="admin-quick" aria-label={`Edit ${show.title}`} onClick={onEdit}><Pencil aria-hidden="true" />Edit</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton type="button" label={`More actions for ${show.title}`} variant="outline"><MoreHorizontal aria-hidden="true" /></IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-w-72">
              <DropdownMenuItem asChild><Link href={href}><ExternalLink aria-hidden="true" />Open show page</Link></DropdownMenuItem>
              {show.ticket_link?.href && (
                <DropdownMenuItem asChild><a href={show.ticket_link.href} target="_blank" rel="noopener noreferrer"><Ticket aria-hidden="true" />Open ticket link</a></DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={onEdit}><Pencil aria-hidden="true" />Edit show</DropdownMenuItem>
              {onChangeStatus && <DropdownMenuItem onSelect={onChangeStatus}><CalendarClock aria-hidden="true" />{show.lifecycle_status ? 'Change status' : 'Postpone or cancel'}</DropdownMenuItem>}
              {show.venue_identity && (
                <>
                  <DropdownMenuItem onSelect={() => onFilter({ venue: { id: show.venue_identity!.id, label: show.venue_identity!.name } })}><MapPin aria-hidden="true" />Shows at this venue</DropdownMenuItem>
                  <DropdownMenuItem asChild><Link href={venuePath(show.venue_identity)}><MapPin aria-hidden="true" />Open venue</Link></DropdownMenuItem>
                </>
              )}
              {show.group && (
                <>
                  <DropdownMenuItem onSelect={() => onFilter({ group: { id: show.group!.id, label: show.group!.name } })}><Layers aria-hidden="true" />Shows in this group</DropdownMenuItem>
                  <DropdownMenuItem asChild><Link href={seriesPath(show.group)}><Layers aria-hidden="true" />Open group</Link></DropdownMenuItem>
                </>
              )}
              {linked.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>Artists</DropdownMenuLabel>
                  {linked.slice(0, 6).map((entry) => (
                    <DropdownMenuItem key={entry.artist_id} asChild>
                      <Link href={artistPath({ id: entry.artist_id!, slug: entry.artist_slug })}><UserRound aria-hidden="true" />{entry.name}</Link>
                    </DropdownMenuItem>
                  ))}
                </>
              )}
              {onDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 aria-hidden="true" />Move to recycling bin</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    />
  )
}

/** The existing "add shows to a group" (POST /api/series/[id]/shows) for the selected shows, after confirmation. */
function AddToGroup({ open, onOpenChange, groups, showIds, onDone }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  groups: EntityOption[] | null
  showIds: string[]
  onDone: (groupName: string, added: number) => void
}) {
  const [groupId, setGroupId] = useState('')
  const [moving, setMoving] = useState<MoveQuestion | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const group = useMemo(() => groups?.find((option) => option.id === groupId) ?? null, [groups, groupId])

  const submit = async (confirmed?: MovingShow[]) => {
    if (!group) { setError('Choose a group.'); return }
    setBusy(true)
    setError('')
    try {
      const result = await addShowsToGroup(group.id, showIds, (confirmed ?? []).map((show) => ({ show_id: show.id, from: show.group.id })))
      if (result.status === 'confirm') { setMoving(result.question); return }
      setMoving(null)
      onOpenChange(false)
      setGroupId('')
      onDone(group.label, result.added)
    } catch (caught) {
      setError(failureText(caught, 'Could not add the shows to the group.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) { onOpenChange(next); if (!next) setError('') } }}>
      <DialogContent size="form" busy={busy}>
        <DialogHeader>
          <DialogTitle>Add {countLabel(showIds.length, 'show')} to a group</DialogTitle>
          <DialogDescription>
            Only the group changes. If a selected show is in another group, you are asked before it moves.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Field label="Group" required>
            <NativeSelect value={groupId} disabled={!groups} onChange={(event) => setGroupId(event.target.value)}>
              <option value="">{groups ? 'Choose a group' : 'Loading groups…'}</option>
              {(groups ?? []).map((option) => <option key={option.id} value={option.id}>{option.label}{option.detail ? ` (${option.detail})` : ''}</option>)}
            </NativeSelect>
          </Field>
        </DialogBody>
        <DialogFooter error={moving ? undefined : error}>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button type="button" onClick={() => void submit()} loading={busy}>{busy ? 'Adding…' : 'Add to group'}</Button>
        </DialogFooter>
        {/* Inside, so that asking is not a press outside this dialog. */}
        {moving && (
          <MoveShowsDialog question={moving} others={showIds.length - moving.moving.length} busy={busy} error={error}
            onCancel={() => { setMoving(null); setError('') }} onConfirm={() => void submit(moving.moving)} />
        )}
      </DialogContent>
    </Dialog>
  )
}
