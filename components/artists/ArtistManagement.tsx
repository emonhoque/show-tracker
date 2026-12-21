'use client'

import { useCallback, useMemo, useState } from 'react'
import { useArtistIdentityChoice } from '@/components/ArtistIdentityChoice'
import Link from 'next/link'
import { ExternalLink, GitMerge, MoreHorizontal, Music, Pencil, Play, RefreshCw, Square, UserRound } from 'lucide-react'
import { AddArtistModal } from '@/components/AddArtistModal'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { AdminFilters } from '@/components/admin/AdminFilters'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { AppleMusicMatcher } from '@/components/artists/AppleMusicMatcher'
import { ArtistAppleMusicDialog } from '@/components/ArtistAppleMusicDialog'
import { ArtistSoundCloudDialog } from '@/components/ArtistSoundCloudDialog'
import { ArtistMergeDialog } from '@/components/artists/ArtistMergeDialog'
import { SoundCloudIcon } from '@/components/SoundCloudIcon'
import { ArtistSpotifyDialog } from '@/components/ArtistSpotifyDialog'
import { ArtistEditDialog } from '@/components/EntityDialogs'
import { IdentityDecisions } from '@/components/artists/IdentityDecisions'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { IdentityList, IdentityRow, IdentityThumb } from '@/components/ui/identity-row'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import {
  DIRECTORY_FILTERS, DIRECTORY_FILTER_LABELS, DIRECTORY_SORTS, DIRECTORY_SORT_LABELS,
  countText, duplicateHints, filterArtists, sortArtists, type DirectoryArtist, type DirectoryFilter, type DirectorySort,
} from '@/lib/artist-directory'
import { isAppleMusicArtistUrl } from '@/lib/apple-music'
import { isSoundCloudProfileUrl } from '@/lib/soundcloud'
import { useLoad } from '@/lib/hooks/use-load'
import { readResponse } from '@/lib/read-response'
import { artistPath, isTrustedArtworkUrl, type ArtistIdentity } from '@/lib/entities'
import './artist-management.css'
import '@/components/settings/admin-directory.css'

// MAINT-18 (18D): the administrator's directory of every artist. The route and every action check administrator status
// on the server; this page only decides what is shown. Linking and refreshing go through the Spotify dialog (its own
// route); tracking uses the Music page's existing start and stop. Linking never turns tracking on.
// MAINT-20: Apple Music is a second, independent profile link (its own dialog and route, its own filters and bulk
// matching). It is a profile link only: it has no release tracking, artwork or metadata.

const PAGE_SIZE = 50

export default function ArtistManagement() {
  return (
    <AdminWorkspaceLayout section="artist-management" title="Artist Management" description="Link Spotify and Apple Music profiles, refresh artwork and control release tracking.">
      <Directory />
    </AdminWorkspaceLayout>
  )
}

type DirectoryData = { artists: DirectoryArtist[]; counts: boolean }

/** FT-0239: Data Management links here with the queue it counted, e.g. ?filter=unlinked&filter=in-lineup. Unknown values are ignored. */
function initialFilters(): ReadonlySet<DirectoryFilter> {
  if (typeof window === 'undefined') return new Set()
  const wanted = new URLSearchParams(window.location.search).getAll('filter')
  return new Set(DIRECTORY_FILTERS.filter((filter) => wanted.includes(filter)))
}
const initialSearch = () => (typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('q') ?? '').slice(0, 100))

async function readDirectory(signal?: AbortSignal): Promise<DirectoryData> {
  const data = await readResponse<{ artists?: DirectoryArtist[]; counts?: boolean } | null>(await fetch('/api/artists/directory', { cache: 'no-store', signal }), 'load')
  if (!data?.artists) throw new Error('load')
  return { artists: data.artists, counts: data.counts !== false }
}

function Directory() {
  const { showToast } = useToast()
  const { submit: postWithChoice, dialog: choiceDialog } = useArtistIdentityChoice()
  const { load, reload, setData } = useLoad(readDirectory)
  const [search, setSearch] = useState(() => initialSearch())
  const [filters, setFilters] = useState<ReadonlySet<DirectoryFilter>>(initialFilters)
  const [sort, setSort] = useState<DirectorySort>('name')
  const [visible, setVisible] = useState(PAGE_SIZE)
  const [linking, setLinking] = useState<DirectoryArtist | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [appleLinking, setAppleLinking] = useState<DirectoryArtist | null>(null)
  const [soundcloudLinking, setSoundcloudLinking] = useState<DirectoryArtist | null>(null)
  const [matching, setMatching] = useState(false)
  const [opening, setOpening] = useState(false)
  const [editing, setEditing] = useState<DirectoryArtist | null>(null)
  const [stopping, setStopping] = useState<DirectoryArtist | null>(null)
  const [mergingArtist, setMergingArtist] = useState<DirectoryArtist | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [stopError, setStopError] = useState('')
  const [actionError, setActionError] = useState('')

  const artists = useMemo(() => (load.phase === 'ready' ? load.data.artists : []), [load])
  const hints = useMemo(() => duplicateHints(artists), [artists])
  const duplicateIds = useMemo(() => new Set(hints.keys()), [hints])
  const shown = useMemo(() => sortArtists(filterArtists(artists, { search, filters }, hints), sort), [artists, search, filters, hints, sort])

  const patch = useCallback((id: string, change: Partial<DirectoryArtist>) => {
    setData((current) => ({ ...current, artists: current.artists.map((artist) => (artist.id === id ? { ...artist, ...change } : artist)) }))
  }, [setData])
  const merge = (updated: ArtistIdentity) => patch(updated.id, {
    artist_name: updated.artist_name, disambiguation: updated.disambiguation, spotify_id: updated.spotify_id,
    spotify_url: updated.spotify_url, apple_music_artist_id: updated.apple_music_artist_id, apple_music_url: updated.apple_music_url,
    soundcloud_url: updated.soundcloud_url, image_url: updated.image_url, is_active: updated.is_active,
  })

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
      setActionError(`${artist.artist_name}: ${error instanceof Error ? error.message : 'Could not start tracking.'}`)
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
      setStopError(error instanceof Error ? error.message : 'Could not stop tracking.')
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

  if (load.phase === 'loading') return <AdminRecordsLoading label="Loading artists" />
  if (load.phase === 'error') {
    return <ErrorState title="Could not load artists" description="Check your connection and try again." onRetry={reload} />
  }

  const filtered = Boolean(search.trim()) || filters.size > 0
  const page = shown.slice(0, visible)

  if (matching) {
    return (
      <div className="artist-directory">
        <AppleMusicMatcher artists={artists} duplicates={duplicateIds} onBack={() => setMatching(false)}
          onLinked={(id, apple) => patch(id, apple)} />
      </div>
    )
  }

  return (
    <div className="artist-directory">
      <div className="admin-directory-actions">
        <AddArtistModal open={addOpen} onOpenChange={setAddOpen} onArtistAdded={reload} />
      </div>
      <IdentityDecisions />
      {!load.data.counts && <Alert tone="warning">Show and release counts could not be read right now, so they are not shown.</Alert>}
      <div className="artist-directory-controls">
        <SearchField label="Search artists" placeholder="Artist name or note" value={search} maxLength={100}
          onValueChange={(value) => { setSearch(value); setVisible(PAGE_SIZE) }} />
        <NativeSelect aria-label="Sort artists" value={sort} onChange={(event) => setSort(event.target.value as DirectorySort)}>
          {DIRECTORY_SORTS.map((value) => <option key={value} value={value}>{DIRECTORY_SORT_LABELS[value]}</option>)}
        </NativeSelect>
      </div>
      <AdminFilters active={filters.size}>
        <ChipGroup label="Filter artists">
          {DIRECTORY_FILTERS.map((filter) => (
            <FilterChip key={filter} selected={filters.has(filter)} onClick={() => toggleFilter(filter)}>{DIRECTORY_FILTER_LABELS[filter]}</FilterChip>
          ))}
        </ChipGroup>
      </AdminFilters>
      <div className="artist-directory-bar">
        <p className="artist-directory-count" role="status">
          {shown.length === artists.length ? `${artists.length} ${artists.length === 1 ? 'artist' : 'artists'}` : `${shown.length} of ${artists.length} artists`}
        </p>
        <Button variant="outline" onClick={() => void openMatcher()} loading={opening} disabled={artists.length === 0}>
          <AppleMusicIcon />Match Apple Music
        </Button>
      </div>
      {actionError && <Alert tone="danger">{actionError}</Alert>}

      {artists.length === 0 ? (
        <EmptyState icon={Music} title="No artists yet" description="Artists appear here once they are added to a show or tracked." actionLabel="Add artist" onAction={() => setAddOpen(true)} />
      ) : shown.length === 0 ? (
        <EmptyState plain icon={Music} title="No artists match" description="Try a different search or filter." actionLabel={filtered ? 'Clear search and filters' : undefined} onAction={filtered ? clear : undefined} />
      ) : (
        <>
          <IdentityList className="admin-directory">
            {page.map((artist) => (
              <ArtistRow key={artist.id} artist={artist} others={hints.get(artist.id) ?? []} busy={busyId === artist.id}
                onLink={() => setLinking(artist)} onApple={() => setAppleLinking(artist)} onSoundCloud={() => setSoundcloudLinking(artist)} onEdit={() => setEditing(artist)} onMerge={() => setMergingArtist(artist)}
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

      {linking && (
        <ArtistSpotifyDialog open onOpenChange={(open) => { if (!open) setLinking(null) }} artist={linking}
          onDone={(updated, message) => {
            merge(updated)
            showToast({ title: 'Artist updated', description: message, type: 'success', duration: 6000 })
          }} />
      )}
      {appleLinking && (
        <ArtistAppleMusicDialog open onOpenChange={(open) => { if (!open) setAppleLinking(null) }} artist={appleLinking}
          onDone={(updated, message) => {
            merge(updated)
            showToast({ title: 'Artist updated', description: message, type: 'success', duration: 6000 })
          }} />
      )}
      {soundcloudLinking && (
        <ArtistSoundCloudDialog open onOpenChange={(open) => { if (!open) setSoundcloudLinking(null) }} artist={soundcloudLinking}
          onDone={(updated, message) => {
            merge(updated)
            showToast({ title: 'Artist updated', description: message, type: 'success', duration: 6000 })
          }} />
      )}
      {editing && (
        <ArtistEditDialog isAdmin open onOpenChange={(open) => { if (!open) setEditing(null) }} value={editing}
          onSaved={(saved) => {
            merge(saved)
            showToast({ title: 'Artist saved', description: `“${saved.artist_name}” was updated.`, type: 'success', duration: 3000 })
          }} />
      )}
      {mergingArtist && (
        <ArtistMergeDialog
          artist={{ id: mergingArtist.id, name: mergingArtist.artist_name, disambiguation: mergingArtist.disambiguation }}
          suggestions={(hints.get(mergingArtist.id) ?? []).map((other) => ({ id: other.id, name: other.artist_name, disambiguation: other.disambiguation }))}
          onClose={() => setMergingArtist(null)}
          onMerged={(kept, summary) => {
            setMergingArtist(null)
            showToast({ title: `Merged into “${kept}”`, description: summary, type: 'success', duration: 6000 })
            reload()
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

function ArtistRow({ artist, others, busy, onLink, onApple, onSoundCloud, onEdit, onMerge, onStart, onStop }: {
  artist: DirectoryArtist
  others: DirectoryArtist[]
  busy: boolean
  onLink: () => void
  onApple: () => void
  onSoundCloud: () => void
  onEdit: () => void
  onMerge: () => void
  onStart: () => void
  onStop: () => void
}) {
  const linked = Boolean(artist.spotify_id)
  const appleLinked = Boolean(artist.apple_music_artist_id)
  const tracking = artist.is_active === true
  const art = artist.image_url && isTrustedArtworkUrl(artist.image_url) ? artist.image_url : null
  const profile = artistPath({ id: artist.id, slug: artist.slug })
  return (
    <IdentityRow
      thumb={<IdentityThumb src={art} kind="artist" size={44} />}
      title={<Link href={profile} className="hover:underline">{artist.artist_name}</Link>}
      meta={(
        <>
          {artist.disambiguation && <span>{artist.disambiguation} · </span>}
          <span className="artist-row-figures">{countText(artist.show_count, 'show')} · {countText(artist.release_count, 'release')}</span>
          <span className="artist-row-flags">
            {!linked && <Badge variant="outline">No Spotify</Badge>}
            {!appleLinked && <Badge variant="outline">No Apple Music</Badge>}
            {linked && !tracking && <Badge variant="outline">Tracking off</Badge>}
            {!artist.image_url && <Badge variant="outline">No artwork</Badge>}
            {others.length > 0 && <Badge variant="warning">Possible duplicate</Badge>}
          </span>
          {others.length > 0 && (
            <span className="artist-row-hint">
              Same name as{' '}
              {others.slice(0, 3).map((other, index) => (
                <span key={other.id}>{index > 0 && ', '}<Link href={artistPath({ id: other.id, slug: other.slug })}>{other.disambiguation ? `${other.artist_name} (${other.disambiguation})` : other.artist_name}</Link></span>
              ))}
              {others.length > 3 && ` and ${others.length - 3} more`}. Check before linking; nothing is merged unless you choose Merge.
            </span>
          )}
        </>
      )}
      actions={(
        <>
          <Button variant="outline" className="admin-quick" onClick={onLink} disabled={busy}>
            <SpotifyIcon />{linked ? 'Spotify' : 'Find on Spotify'}
          </Button>
          <Button variant="outline" className="admin-quick" onClick={onApple} disabled={busy}>
            <AppleMusicIcon />{appleLinked ? 'Apple Music' : 'Find on Apple Music'}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton type="button" label={`More actions for ${artist.artist_name}`} variant="outline" disabled={busy}>
                <MoreHorizontal aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild><Link href={profile}><UserRound aria-hidden="true" />Open profile and review shows</Link></DropdownMenuItem>
              <DropdownMenuItem onSelect={onEdit}><Pencil aria-hidden="true" />Edit artist</DropdownMenuItem>
              <DropdownMenuItem onSelect={onLink}>{linked ? <><RefreshCw aria-hidden="true" />Refresh from Spotify</> : <><SpotifyIcon />Find on Spotify</>}</DropdownMenuItem>
              {linked && artist.spotify_url && (
                <DropdownMenuItem asChild><a href={artist.spotify_url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Open in Spotify</a></DropdownMenuItem>
              )}
              {appleLinked && isAppleMusicArtistUrl(artist.apple_music_url) && (
                <DropdownMenuItem asChild><a href={artist.apple_music_url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Open in Apple Music</a></DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={onApple}><AppleMusicIcon />{appleLinked ? 'Change or remove Apple Music link' : 'Find on Apple Music'}</DropdownMenuItem>
              {isSoundCloudProfileUrl(artist.soundcloud_url) && (
                <DropdownMenuItem asChild><a href={artist.soundcloud_url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Open in SoundCloud</a></DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={onSoundCloud}><SoundCloudIcon />{artist.soundcloud_url ? 'Change or remove SoundCloud link' : 'Add SoundCloud link'}</DropdownMenuItem>
              <DropdownMenuItem onSelect={onMerge}><GitMerge aria-hidden="true" />Merge with another artist…</DropdownMenuItem>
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
