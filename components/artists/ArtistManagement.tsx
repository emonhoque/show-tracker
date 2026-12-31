'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useArtistIdentityChoice } from '@/components/ArtistIdentityChoice'
import Link from '@/components/PressLink'
import { GitMerge, Link2, MoreHorizontal, Music, Pencil, Play, RefreshCw, Square, UserRound } from 'lucide-react'
import { AddArtistModal } from '@/components/AddArtistModal'
import { AdminPageActions, AdminPageViews, AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { AdminFilters } from '@/components/admin/AdminFilters'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { AppleMusicMatcher } from '@/components/artists/AppleMusicMatcher'
import { ArtistAppleMusicDialog } from '@/components/ArtistAppleMusicDialog'
import { ArtistSoundCloudDialog } from '@/components/ArtistSoundCloudDialog'
import { ArtistMergeDialog } from '@/components/artists/ArtistMergeDialog'
import { ArtistSpotifyDialog } from '@/components/ArtistSpotifyDialog'
import { CorrectionWorkCard } from '@/components/corrections/ReportCorrection'
import { useCorrectionWork } from '@/components/corrections/useCorrectionWork'
import { ArtistEditDialog } from '@/components/EntityDialogs'
import { IdentityDecisions } from '@/components/artists/IdentityDecisions'
import { PlatformLinks, STREAMING_PLATFORMS } from '@/components/artists/PlatformLinks'
import { StreamingProfilesDialog } from '@/components/artists/StreamingProfiles'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { IdentityList, IdentityRow, IdentityThumb } from '@/components/ui/identity-row'
import { SearchField } from '@/components/ui/search-field'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useToast } from '@/components/ui/toast'
import {
  DIRECTORY_FILTER_LABELS, DIRECTORY_SORTS, DIRECTORY_SORT_LABELS, GENERAL_FILTERS, PLATFORM_FILTERS,
  countText, directoryStart, duplicateHints, filterArtists, hasStreamingLink, isNowhere, sortArtists,
  type DirectoryArtist, type DirectoryFilter, type DirectorySort, type DirectoryView, type PlatformState,
} from '@/lib/artist-directory'
import { failureText } from '@/lib/failure-text'
import { useMay } from '@/lib/hooks/use-admin-status'
import { useLoad } from '@/lib/hooks/use-load'
import { useStartAddress } from '@/lib/hooks/use-start-address'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { useRememberedIn } from '@/lib/page-memory'
import { readResponse } from '@/lib/read-response'
import { artistPath, isTrustedArtworkUrl, type ArtistIdentity } from '@/lib/entities'
import './artist-management.css'
import '@/components/settings/admin-directory.css'

// MAINT-18 (18D): the administrator's directory of every artist. The route and every action ask on the server whether the
// person may; this page only decides what is shown. Linking and refreshing go through the Spotify dialog (its own
// route); tracking uses the Music page's existing start and stop. Linking never turns tracking on.
// MAINT-20: Apple Music is a second, independent profile link (its own dialog and route, its own filters and bulk
// matching). It is a profile link only: it has no release tracking, artwork or metadata.

const PAGE_SIZE = 50

export default function ArtistManagement() {
  return (
    <AdminWorkspaceLayout section="artist-management" title="Artist Management">
      <Directory />
    </AdminWorkspaceLayout>
  )
}

type DirectoryData = { artists: DirectoryArtist[]; counts: boolean }

/** The tab, its state and the filters come from the address, e.g. ?view=spotify or ?filter=no-streaming&filter=in-lineup (FT-0239). */
const initialSearch = (address: URLSearchParams) => (address.get('q') ?? '').slice(0, 100)

async function readDirectory(signal?: AbortSignal): Promise<DirectoryData> {
  const data = await readResponse<{ artists?: DirectoryArtist[]; counts?: boolean } | null>(await fetch('/api/artists/directory', { cache: 'no-store', signal }), 'load')
  if (!data?.artists) throw new Error('load')
  return { artists: data.artists, counts: data.counts !== false }
}

function Directory() {
  const mayMerge = useMay('artists.merge')
  const { showToast } = useToast()
  const { submit: postWithChoice, dialog: choiceDialog } = useArtistIdentityChoice()
  const { load, reload, setData } = useLoad(readDirectory)
  const memory = useReturnMemory('admin:artists')
  const address = useStartAddress()
  useReturnedScroll(memory, load.phase === 'ready')
  const [search, setSearch] = useRememberedIn(memory, 'search', () => initialSearch(address()))
  const [start] = useState(() => directoryStart(address()))
  const [view, setView] = useState<DirectoryView>(start.view)
  const [links, setLinks] = useState<PlatformState>(start.links)
  const [filters, setFilters] = useState<ReadonlySet<DirectoryFilter>>(start.filters)
  const [sort, setSort] = useRememberedIn<DirectorySort>(memory, 'sort', 'name')
  const [visible, setVisible] = useRememberedIn(memory, 'visible', PAGE_SIZE)
  const [linking, setLinking] = useState<{ platform: Exclude<DirectoryView, 'all'>; artist: DirectoryArtist; proposed?: string | null } | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [profilesId, setProfilesId] = useState<string | null>(null)
  const [matching, setMatching] = useState(false)
  const [opening, setOpening] = useState(false)
  const [editing, setEditing] = useState<DirectoryArtist | null>(null)
  const [stopping, setStopping] = useState<DirectoryArtist | null>(null)
  const [merging, setMerging] = useState<{ artist: DirectoryArtist; other?: { id: string; name: string; disambiguation: string | null } } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [stopError, setStopError] = useState('')
  const [actionError, setActionError] = useState('')

  const artists = useMemo(() => (load.phase === 'ready' ? load.data.artists : []), [load])
  const hints = useMemo(() => duplicateHints(artists), [artists])

  // Opened from a correction: its window once, with the value the member proposed.
  const work = useCorrectionWork()
  const asked = work.correction
  const askedArtist = artists.find((artist) => artist.id === asked?.record?.id)
  const openAsked = () => {
    if (!asked || !askedArtist) return
    if (asked.topic === 'duplicate') { if (mayMerge) setMerging({ artist: askedArtist, other: asked.other ? { id: asked.other.id, name: asked.other.label, disambiguation: asked.other.detail } : undefined }) }
    else setLinking({ platform: asked.topic === 'apple_music' ? 'apple' : asked.topic === 'soundcloud' ? 'soundcloud' : 'spotify', artist: askedArtist, proposed: asked.proposed?.value })
  }
  const [askedOnce, setAskedOnce] = useState(false)
  if (!askedOnce && work.state === 'open' && askedArtist) { setAskedOnce(true); openAsked() }
  const duplicateIds = useMemo(() => new Set(hints.keys()), [hints])
  // On a platform's tab, its own state narrows the list together with the search and the filters.
  const shown = useMemo(() => {
    const applied = view === 'all' || links === 'everyone' ? filters : new Set([...filters, PLATFORM_FILTERS[view][links]])
    return sortArtists(filterArtists(artists, { search, filters: applied }, hints), sort)
  }, [artists, search, filters, hints, sort, view, links])

  // The tab stays in the address, so a reload or a shared link opens the same one.
  useEffect(() => {
    const url = new URL(window.location.href)
    url.searchParams.delete('view'); url.searchParams.delete('links'); url.searchParams.delete('filter')
    if (view !== 'all') { url.searchParams.set('view', view); if (links !== 'missing') url.searchParams.set('links', links) }
    for (const filter of filters) url.searchParams.append('filter', filter)
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`)
  }, [view, links, filters])

  const patch = useCallback((id: string, change: Partial<DirectoryArtist>) => {
    setData((current) => ({ ...current, artists: current.artists.map((artist) => (artist.id === id ? { ...artist, ...change } : artist)) }))
  }, [setData])
  const merge = (updated: ArtistIdentity) => patch(updated.id, {
    artist_name: updated.artist_name, disambiguation: updated.disambiguation, spotify_id: updated.spotify_id,
    spotify_url: updated.spotify_url, apple_music_artist_id: updated.apple_music_artist_id, apple_music_url: updated.apple_music_url,
    soundcloud_url: updated.soundcloud_url, spotify_absent: updated.spotify_absent, apple_music_absent: updated.apple_music_absent, soundcloud_absent: updated.soundcloud_absent, image_url: updated.image_url, is_active: updated.is_active,
  })

  const onLinked = (updated: ArtistIdentity, message: string) => {
    merge(updated)
    showToast({ title: 'Artist updated', description: message, type: 'success', duration: 6000 })
    void work.saved()
  }

  const toggleFilter = (filter: DirectoryFilter) => {
    setFilters((current) => {
      const next = new Set(current)
      if (!next.delete(filter)) next.add(filter)
      return next
    })
    setVisible(PAGE_SIZE)
  }
  const clear = () => { setSearch(''); setFilters(new Set()); setVisible(PAGE_SIZE) }

  const startTracking = async (artist: DirectoryArtist) => {
    if (!artist.spotify_id) return
    setBusyId(artist.id)
    setActionError('')
    try {
      const response = await postWithChoice('/api/artists', { spotifyId: artist.spotify_id })
      if (!response) return
      await readResponse(response, 'Could not start tracking.')
      patch(artist.id, { is_active: true })
      showToast({ title: 'Tracking started', description: `New releases by “${artist.artist_name}” will appear on Music.`, type: 'success', duration: 4000 })
    } catch (error) {
      setActionError(`${artist.artist_name}: ${failureText(error, 'Could not start tracking.')}`)
    } finally {
      setBusyId(null)
    }
  }

  const stopTracking = async () => {
    if (!stopping) return
    setBusyId(stopping.id)
    setStopError('')
    try {
      await readResponse(await fetch(`/api/artists/${stopping.id}/tracking`, { method: 'DELETE' }), 'Could not stop tracking.')
      patch(stopping.id, { is_active: false })
      showToast({ title: 'Tracking stopped', description: `“${stopping.artist_name}” keeps its shows and stored releases.`, type: 'success', duration: 4000 })
      setStopping(null)
    } catch (error) {
      setStopError(failureText(error, 'Could not stop tracking.'))
    } finally {
      setBusyId(null)
    }
  }

  // Entering bulk matching re-reads the directory first, so an artist linked elsewhere since this page loaded is not offered.
  const openMatcher = async () => {
    setOpening(true)
    setActionError('')
    try {
      const fresh = await readDirectory()
      setData(() => fresh)
      setMatching(true)
    } catch {
      setActionError('Could not refresh the artists before matching. Check your connection and try again.')
    } finally {
      setOpening(false)
    }
  }

  if (load.phase === 'loading') return <AdminRecordsLoading label="Loading artists" toolbar />
  if (load.phase === 'error') {
    return <ErrorState title="Could not load artists" description="Check your connection and try again." onRetry={reload} />
  }

  const filtered = Boolean(search.trim()) || filters.size > 0
  const page = shown.slice(0, visible)
  // Read from the list, so the open dialog shows each change as it is saved.
  const PlatformDialog = linking?.platform === 'apple' ? ArtistAppleMusicDialog : linking?.platform === 'soundcloud' ? ArtistSoundCloudDialog : ArtistSpotifyDialog
  const profilesArtist = profilesId ? artists.find((artist) => artist.id === profilesId) : undefined

  if (matching) {
    return (
      <div className="admin-directory-page">
        <AppleMusicMatcher artists={artists} duplicates={duplicateIds} onBack={() => setMatching(false)}
          onLinked={(id, apple) => patch(id, apple)} />
      </div>
    )
  }

  const platform = view === 'all' ? null : STREAMING_PLATFORMS.find(({ id }) => id === view)!
  const linkedCount = platform ? artists.filter(platform.linked).length : 0
  // The artists the choice lists: one marked as not being there is decided, not missing (FT-0383).
  const missingCount = platform ? filterArtists(artists, { search: '', filters: new Set([PLATFORM_FILTERS[platform.id].missing]) }, hints).length : 0

  return (
    <div className="admin-directory-page">
      <AdminPageViews>
        <Tabs value={view} onValueChange={(next) => { setView(next as DirectoryView); setLinks('missing'); setVisible(PAGE_SIZE) }}>
          <TabsList aria-label="Artists by streaming platform" className="artist-platform-tabs shrink-0">
            {/* One list below, filtered: there is no panel of its own for a tab to name. */}
            <TabsTrigger value="all" aria-controls={undefined}>All</TabsTrigger>
            {/* The names where they fit; on the narrowest phones the logos, with the name kept for assistive technology. */}
            {STREAMING_PLATFORMS.map(({ id, label, icon }) => (
              <TabsTrigger key={id} value={id} title={label} aria-controls={undefined}><span className="artist-platform-logo">{icon}</span><span className="artist-platform-name">{label}</span></TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </AdminPageViews>
      <AdminPageActions>
        {view === 'apple' && (
          <Button variant="outline" className="admin-action-secondary" title="Match Apple Music" onClick={() => void openMatcher()} loading={opening} disabled={artists.length === 0}>
            <AppleMusicIcon /><span className="admin-action-label">Match Apple Music</span>
          </Button>
        )}
        <AddArtistModal open={addOpen} onOpenChange={setAddOpen} onArtistAdded={reload} />
      </AdminPageActions>
      <CorrectionWorkCard work={work} automatic={Boolean(asked?.proposed)}>
        {askedArtist && (asked?.topic !== 'duplicate' || mayMerge) && <Button type="button" variant="outline" onClick={openAsked}>{asked?.topic === 'duplicate' ? 'Merge artists' : 'Edit links'}</Button>}
        {asked?.topic === 'duplicate' && !mayMerge && <p>You don’t have permission to merge artists. A full administrator can do this.</p>}
      </CorrectionWorkCard>
      {view === 'all' && <IdentityDecisions mayMerge={mayMerge} />}
      {!load.data.counts && <Alert tone="warning">Show and release counts could not be read right now, so they are not shown.</Alert>}
      {platform && artists.length > 0 && (
        <SegmentedControl className="artist-links-choice" label={`Artists by ${platform.label} link`} value={links} onValueChange={(next) => { setLinks(next); setVisible(PAGE_SIZE) }}
          options={[
            { value: 'missing', label: `Not linked (${missingCount})` },
            { value: 'linked', label: `Linked (${linkedCount})` },
            { value: 'everyone', label: 'Everyone' },
          ]} />
      )}
      <div className="admin-toolbar">
        <SearchField label="Search artists" placeholder="Artist name or note" value={search} maxLength={100}
          onValueChange={(value) => { setSearch(value); setVisible(PAGE_SIZE) }} />
        <NativeSelect aria-label="Sort artists" value={sort} onChange={(event) => setSort(event.target.value as DirectorySort)}>
          {DIRECTORY_SORTS.map((value) => <option key={value} value={value}>{DIRECTORY_SORT_LABELS[value]}</option>)}
        </NativeSelect>
      <AdminFilters active={[...filters].map((filter) => ({ key: filter, label: DIRECTORY_FILTER_LABELS[filter], clear: () => toggleFilter(filter) }))}>
        <ChipGroup label="Filter artists">
          {GENERAL_FILTERS.filter((filter) => view === 'all' || (filter !== 'no-streaming' && filter !== 'nowhere')).map((filter) => (
            <FilterChip key={filter} selected={filters.has(filter)} onClick={() => toggleFilter(filter)}>{DIRECTORY_FILTER_LABELS[filter]}</FilterChip>
          ))}
        </ChipGroup>
      </AdminFilters>
      </div>
      {actionError && <Alert tone="danger">{actionError}</Alert>}
      <p className="admin-directory-count" role="status">
        {shown.length === artists.length ? `${artists.length} ${artists.length === 1 ? 'artist' : 'artists'}` : `${shown.length} of ${artists.length} artists`}
      </p>

      {artists.length === 0 ? (
        <EmptyState icon={Music} title="No artists yet" description="Artists appear here once they are added to a show or tracked." actionLabel="Add artist" onAction={() => setAddOpen(true)} />
      ) : shown.length === 0 ? (
        <EmptyState plain icon={Music} title={platform && !filtered ? (links === 'missing' ? `Every artist is linked to ${platform.label}` : `No artist is linked to ${platform.label} yet`) : 'No artists match'} description={filtered ? 'Try a different search or filter.' : 'Choose another list above.'} actionLabel={filtered ? 'Clear search and filters' : undefined} onAction={filtered ? clear : undefined} />
      ) : (
        <>
          <IdentityList className="admin-directory">
            {page.map((artist) => (
              <ArtistRow key={artist.id} artist={artist} platform={platform} others={hints.get(artist.id) ?? []} busy={busyId === artist.id}
                onLink={(id) => setLinking({ platform: id, artist })} onProfiles={() => setProfilesId(artist.id)} onEdit={() => setEditing(artist)} onMerge={mayMerge ? () => setMerging({ artist }) : undefined}
                onStart={() => void startTracking(artist)} onStop={() => { setStopError(''); setStopping(artist) }} />
            ))}
          </IdentityList>
          {shown.length > page.length && (
            <Button variant="outline" className="justify-self-center" onClick={() => setVisible(visible + PAGE_SIZE)}>
              Show more ({shown.length - page.length} remaining)
            </Button>
          )}
        </>
      )}

      {linking && <PlatformDialog open onOpenChange={(open) => { if (!open) setLinking(null) }} artist={linking.artist} proposed={linking.proposed} onDone={onLinked} />}
      {profilesArtist && <StreamingProfilesDialog artist={profilesArtist} onClose={() => setProfilesId(null)} onChanged={onLinked} />}
      {editing && (
        <ArtistEditDialog mayManage open onOpenChange={(open) => { if (!open) setEditing(null) }} value={editing}
          onSaved={(saved) => {
            merge(saved)
            showToast({ title: 'Artist saved', description: `“${saved.artist_name}” was updated.`, type: 'success', duration: 3000 })
          }} />
      )}
      {merging && (
        <ArtistMergeDialog
          artist={{ id: merging.artist.id, name: merging.artist.artist_name, disambiguation: merging.artist.disambiguation }}
          proposed={merging.other}
          suggestions={(hints.get(merging.artist.id) ?? []).map((other) => ({ id: other.id, name: other.artist_name, disambiguation: other.disambiguation }))}
          onClose={() => setMerging(null)}
          onMerged={(kept, summary) => {
            setMerging(null)
            showToast({ title: `Merged into “${kept}”`, description: summary, type: 'success', duration: 6000 })
            reload()
            void work.saved()
          }} />
      )}
      <ConfirmDialog open={Boolean(stopping)} onOpenChange={(open) => { if (!open) setStopping(null) }}
        title={`Stop tracking ${stopping?.artist_name ?? 'this artist'}?`}
        description="The artist, its shows and its stored releases are kept. New releases stop being checked and leave Music as they age out."
        confirmLabel="Stop tracking" loadingLabel="Stopping…" loading={busyId === stopping?.id} error={stopError}
        onConfirm={() => void stopTracking()} />
      {choiceDialog}
    </div>
  )
}

function ArtistRow({ artist, platform, others, busy, onLink, onProfiles, onEdit, onMerge, onStart, onStop }: {
  artist: DirectoryArtist
  /** The platform whose tab is open; null on All. */
  platform: (typeof STREAMING_PLATFORMS)[number] | null
  others: DirectoryArtist[]
  busy: boolean
  onLink: (platform: Exclude<DirectoryView, 'all'>) => void
  onProfiles: () => void
  onEdit: () => void
  /** Left out for somebody who may not merge. */
  onMerge?: () => void
  onStart: () => void
  onStop: () => void
}) {
  const linked = Boolean(artist.spotify_id)
  const tracking = artist.is_active === true
  const art = artist.image_url && isTrustedArtworkUrl(artist.image_url) ? artist.image_url : null
  const profile = artistPath({ id: artist.id, slug: artist.slug })
  const absentPlatforms = (platform ? [platform] : STREAMING_PLATFORMS).filter(({ id }) =>
    id === 'spotify' ? artist.spotify_absent && !linked
      : id === 'apple' ? artist.apple_music_absent
        : artist.soundcloud_absent,
  )
  return (
    <IdentityRow
      thumb={<IdentityThumb src={art} kind="artist" size={44} />}
      title={<Link href={profile} className="hover:underline">{artist.artist_name}</Link>}
      meta={(
        <>
          {artist.disambiguation && <span>{artist.disambiguation} · </span>}
          <span className="artist-row-figures">{countText(artist.show_count, 'show')} · {countText(artist.release_count, 'release')}</span>
          <span className="artist-row-flags">
            {!platform && <PlatformLinks artist={artist} status className="admin-menu-only artist-row-platforms" />}
            {!platform && !hasStreamingLink(artist) && !isNowhere(artist) && <Badge variant="outline">No streaming link</Badge>}
            {(!platform || platform.id === 'spotify') && linked && !tracking && <Badge variant="outline">Tracking off</Badge>}
            {!platform && !artist.image_url && <Badge variant="outline">No artwork</Badge>}
            {absentPlatforms.length > 0 && (
              <Badge variant="outline" className={absentPlatforms.length > 1 ? 'artist-row-absent' : undefined}>
                Not on {absentPlatforms.map((item) => item.label).join(', ')}
              </Badge>
            )}
            {others.length > 0 && <Badge variant="warning">Possible duplicate</Badge>}
          </span>
          {others.length > 0 && (
            <span className="artist-row-hint">
              Same name as{' '}
              {others.slice(0, 3).map((other, index) => (
                <span key={other.id}>{index > 0 && ', '}<Link href={artistPath({ id: other.id, slug: other.slug })}>{other.disambiguation ? `${other.artist_name} (${other.disambiguation})` : other.artist_name}</Link></span>
              ))}
              {others.length > 3 && ` and ${others.length - 3} more`}. Check before linking; {onMerge ? 'nothing is merged unless you choose Merge.' : 'they may be different.'}
            </span>
          )}
        </>
      )}
      actions={(
        <>
          {/* FT-0363: the logos say where the artist is linked and open it; one button manages all three platforms. */}
          <PlatformLinks artist={artist} status only={platform?.id} className="admin-quick" />
          {platform ? (
            <Button variant="outline" onClick={() => onLink(platform.id)} disabled={busy}
              aria-label={platform.linked(artist) ? `Change the ${platform.label} link for ${artist.artist_name}` : `Link ${artist.artist_name} to ${platform.label}`}>
              {platform.linked(artist) ? 'Change' : 'Link'}
            </Button>
          ) : (
            <Button variant="outline" className="admin-quick" onClick={onProfiles} disabled={busy} aria-label={`Streaming profiles for ${artist.artist_name}`}>
              <Link2 aria-hidden="true" />Streaming
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton type="button" label={`More actions for ${artist.artist_name}`} variant="outline" disabled={busy}>
                <MoreHorizontal aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild><Link href={profile}><UserRound aria-hidden="true" />Open profile and review shows</Link></DropdownMenuItem>
              <DropdownMenuItem onSelect={onEdit}><Pencil aria-hidden="true" />Edit artist</DropdownMenuItem>
              <DropdownMenuItem onSelect={onProfiles}><Link2 aria-hidden="true" />Streaming profiles</DropdownMenuItem>
              {linked && <DropdownMenuItem onSelect={() => onLink('spotify')}><RefreshCw aria-hidden="true" />Refresh from Spotify</DropdownMenuItem>}
              {onMerge && <DropdownMenuItem onSelect={onMerge}><GitMerge aria-hidden="true" />Merge with another artist…</DropdownMenuItem>}
              {tracking
                ? <DropdownMenuItem variant="destructive" onSelect={onStop}><Square aria-hidden="true" />Stop tracking</DropdownMenuItem>
                : <DropdownMenuItem disabled={!linked} onSelect={onStart}><Play aria-hidden="true" />{linked ? 'Start tracking' : 'Start tracking (link to Spotify first)'}</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    />
  )
}
