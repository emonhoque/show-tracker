'use client'

import { useEffect, useState } from 'react'
import Link from '@/components/PressLink'
import { AlertTriangle, ArrowRight, CheckCircle2, Disc3, Info, MoreHorizontal, UserRound } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { ReleaseAppleMusicDialog, readReleaseAppleMusic } from '@/components/releases/ReleaseAppleMusicDialog'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { IdentityList, IdentityRow, IdentityThumb } from '@/components/ui/identity-row'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { artistPath, isSpotifyArtistUrl, isTrustedArtworkUrl } from '@/lib/entities'
import { failureText } from '@/lib/failure-text'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { profileAccess } from '@/lib/permissions'
import { releaseTypeLabel, type ReleaseDirectoryRow } from '@/lib/release-apple-music'
import { RELEASE_INCONSISTENCY_LABELS, type ReleaseCatalogPage, type ReleaseCatalogRow } from '@/lib/release-directory'
import { mayOpenSection } from '@/lib/settings-sections'
import { ReleaseDetailsDialog, safeDate, type CatalogLoad } from '@/components/releases/ReleaseCatalogTab'
import './release-management.css'
import '@/components/settings/admin-directory.css'

// MAINT-22 (AC-04): the Spotify tab of Release Management, Spotify tracking and metadata visibility.

export function SpotifyVisibilityTab({
  onViewArtistReleases,
  onViewNotes,
  externalRefresh,
}: {
  onViewArtistReleases: (artistId: string) => void
  /** Opens the catalog on every release with a metadata note. */
  onViewNotes: () => void
  externalRefresh: number
}) {
  const { showToast } = useToast()
  const access = profileAccess(useAdminStatus().profile)
  const [summaryLoad, setSummaryLoad] = useState<CatalogLoad>({ phase: 'loading' })
  const [issuesLoad, setIssuesLoad] = useState<CatalogLoad>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [inspecting, setInspecting] = useState<ReleaseCatalogRow | null>(null)
  const [appleRow, setAppleRow] = useState<ReleaseDirectoryRow | null>(null)
  const [actionError, setActionError] = useState('')

  const openAppleDialog = async (row: ReleaseCatalogRow) => {
    setActionError('')
    try {
      setAppleRow((await readReleaseAppleMusic(row.id)).release)
    } catch (error) {
      setActionError(failureText(error, 'Could not open Apple Music details.'))
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/releases/directory?limit=1', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as ReleaseCatalogPage | null
        if (!response.ok || !data?.spotify) throw new Error('load')
        setSummaryLoad({ phase: 'ready', data })
      })
      .catch(() => { if (!controller.signal.aborted) setSummaryLoad({ phase: 'error' }) })

    fetch('/api/releases/directory?issues=only&limit=25', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as ReleaseCatalogPage | null
        if (!response.ok || !data?.releases) throw new Error('load')
        setIssuesLoad({ phase: 'ready', data })
      })
      .catch(() => { if (!controller.signal.aborted) setIssuesLoad({ phase: 'error' }) })

    return () => controller.abort()
  }, [attempt, externalRefresh])

  if (summaryLoad.phase === 'loading') return <AdminRecordsLoading label="Loading Spotify tracking overview" />
  if (summaryLoad.phase === 'error') {
    return (
      <ErrorState
        title="Could not load Spotify tracking overview"
        description="Check your connection and try again."
        onRetry={() => { setSummaryLoad({ phase: 'loading' }); setAttempt((n) => n + 1) }}
      />
    )
  }

  const { data } = summaryLoad
  const sp = data.spotify
  const issueRows = issuesLoad.phase === 'ready' ? issuesLoad.data.releases : []

  return (
    <div className="admin-directory-page">
      <section className="release-matching" aria-labelledby="spotify-visibility-title">
        <div className="release-matching-head">
          <h2 id="spotify-visibility-title" className="release-matching-title">
            <SpotifyIcon />Spotify discovery and metadata
          </h2>
          <Badge variant={sp.configured ? 'success' : 'warning'}>{sp.configured ? 'Configured' : 'Not configured'}</Badge>
        </div>
        <p className="release-matching-fine">
          Spotify is the authoritative source for release discovery, artwork, track counts and credited artists. The times below come from each artist&apos;s own last check.
        </p>
        <dl className="release-matching-figures">
          <div><dt>Stored releases</dt><dd>{data.total_all}</dd></div>
          <div><dt>Tracked artists</dt><dd>{sp.tracked_artists} of {sp.total_artists}</dd></div>
          <div><dt>Artists checked</dt><dd>{sp.checked_artists}</dd></div>
          <div><dt>Metadata notes</dt><dd>{data.inconsistency_total}</dd></div>
        </dl>
        <dl className="admin-facts">
          <div className="contents">
            <dt>Most recent artist check</dt>
            <dd>{sp.newest_check ? formatAdminTimestamp(sp.newest_check) : 'Never'}</dd>
          </div>
          <div className="contents">
            <dt>Oldest tracked artist check</dt>
            <dd>{sp.oldest_check ? formatAdminTimestamp(sp.oldest_check) : 'Never'}</dd>
          </div>
        </dl>
        <div className="release-matching-actions">
          {mayOpenSection(access, 'artist-management') && <Button variant="outline" asChild>
            <Link href="/profile/settings/admin/artists">Manage artist tracking</Link>
          </Button>}
          {mayOpenSection(access, 'integrations') && <Button variant="ghost" asChild>
            <Link href="/profile/settings/admin/integrations">Open Integrations &amp; Jobs</Link>
          </Button>}
        </div>
      </section>

      <section className="release-matching" aria-labelledby="spotify-inconsistencies-title">
        <div className="release-matching-head">
          <h2 id="spotify-inconsistencies-title" className="release-matching-title">
            {data.inconsistency_total > 0 ? <AlertTriangle aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" className="text-success" />}
            Metadata consistency checks
          </h2>
          <Badge variant={data.inconsistency_total > 0 ? 'outline' : 'success'}>
            {data.inconsistency_total === 0 ? 'Consistent' : `${data.inconsistency_total} ${data.inconsistency_total === 1 ? 'release' : 'releases'}`}
          </Badge>
        </div>
        <p className="release-matching-fine">
          Releases missing something Spotify should have given: an artist, an ID, a link, artwork, a track count or a type. A guest without a page here, an artist with tracking off and a missing Apple Music link are normal and are not listed.
        </p>
        {data.inconsistency_total === 0 ? (
          <p className="release-matching-fine">Every stored release has its artist, Spotify ID and link, artwork, track count and type.</p>
        ) : issuesLoad.phase === 'loading' ? (
          <p className="release-matching-fine" role="status">Loading metadata notes…</p>
        ) : issuesLoad.phase === 'error' ? (
          <ErrorState title="Could not load the metadata notes" description="Check your connection and try again."
            onRetry={() => { setIssuesLoad({ phase: 'loading' }); setAttempt((n) => n + 1) }} />
        ) : (
          <>
          <IdentityList className="admin-directory">
            {issueRows.map((row) => {
              const art = row.image_url && isTrustedArtworkUrl(row.image_url) ? row.image_url : null
              const ownerHref = row.artist_id ? artistPath({ id: row.artist_id, slug: row.artist_slug }) : null
              return (
                <IdentityRow
                  key={row.id}
                  thumb={<IdentityThumb src={art} kind="release" size={44} />}
                  title={<span className="release-row-title">{row.name}</span>}
                  meta={(
                    <>
                      <span>{row.artist_name || 'No owning artist'} · {releaseTypeLabel(row.release_type)} · {safeDate(row.release_date) ?? row.release_date}</span>
                      <span className="release-row-flags">
                        {row.inconsistencies.map((id) => (
                          <Badge key={id} variant="outline">{RELEASE_INCONSISTENCY_LABELS[id]}</Badge>
                        ))}
                      </span>
                    </>
                  )}
                  actions={(
                    <>
                      <Button variant="outline" className="admin-quick" aria-label={`Inspect ${row.name}`} onClick={() => setInspecting(row)}>Inspect</Button>
                      {ownerHref && (
                        <Button variant="ghost" className="admin-quick" asChild><Link href={ownerHref} aria-label={`Artist of ${row.name}`}>Artist</Link></Button>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <IconButton type="button" variant="outline" className="admin-menu-only" label={`Actions for ${row.name}`}><MoreHorizontal aria-hidden="true" /></IconButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setInspecting(row)}><Info aria-hidden="true" />View stored metadata</DropdownMenuItem>
                          {ownerHref && (
                            <DropdownMenuItem asChild><Link href={ownerHref}><UserRound aria-hidden="true" />Open artist profile</Link></DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  )}
                />
              )
            })}
          </IdentityList>
          {data.inconsistency_total > issueRows.length && (
            <div className="release-matching-actions">
              <Button variant="outline" onClick={onViewNotes}>Show all {data.inconsistency_total} in Catalog<ArrowRight aria-hidden="true" /></Button>
            </div>
          )}
          </>
        )}
      </section>

      <section className="release-matching" aria-labelledby="spotify-artists-title">
        <div className="release-matching-head">
          <h2 id="spotify-artists-title" className="release-matching-title">Tracked &amp; release-owning artists</h2>
          <Badge variant="outline">{data.artists.length}</Badge>
        </div>
        {data.artists.length === 0 ? (
          <p className="release-matching-fine">No tracked artists or stored releases yet.</p>
        ) : (
          <IdentityList className="admin-directory">
            {data.artists.map((artist) => (
              <IdentityRow
                key={artist.id}
                thumb={<IdentityThumb src={null} kind="artist" size={44} />}
                title={<Link href={artistPath({ id: artist.id, slug: artist.slug })} className="hover:underline">{artist.artist_name}</Link>}
                meta={(
                  <>
                    <span>
                      {artist.release_count} {artist.release_count === 1 ? 'release' : 'releases'}
                      {artist.last_checked ? ` · Checked ${formatAdminTimestamp(artist.last_checked)}` : ' · Never checked'}
                    </span>
                    <span className="release-row-flags">
                      <Badge variant={artist.is_active ? 'info' : 'outline'}>{artist.is_active ? 'Tracking on' : 'Tracking off'}</Badge>
                      {!artist.spotify_id && <Badge variant="outline">No Spotify ID</Badge>}
                    </span>
                  </>
                )}
                actions={(
                  <>
                    <Button variant="outline" className="admin-quick" aria-label={`View releases by ${artist.artist_name}`} onClick={() => onViewArtistReleases(artist.id)}>View releases</Button>
                    {isSpotifyArtistUrl(artist.spotify_url) && (
                      <IconButton asChild variant="outline" className="admin-quick" label={`Open ${artist.artist_name} on Spotify`}>
                        <a href={artist.spotify_url} target="_blank" rel="noopener noreferrer" title="Open on Spotify">
                          <SpotifyIcon />
                        </a>
                      </IconButton>
                    )}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton type="button" variant="outline" className="admin-menu-only" label={`Actions for ${artist.artist_name}`}><MoreHorizontal aria-hidden="true" /></IconButton>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => onViewArtistReleases(artist.id)}><Disc3 aria-hidden="true" />View releases</DropdownMenuItem>
                        {isSpotifyArtistUrl(artist.spotify_url) && (
                          <DropdownMenuItem asChild><a href={artist.spotify_url} target="_blank" rel="noopener noreferrer"><SpotifyIcon />Open on Spotify</a></DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                )}
              />
            ))}
          </IdentityList>
        )}
      </section>

      <ReleaseDetailsDialog
        release={inspecting}
        onClose={() => setInspecting(null)}
        onManageApple={(row) => {
          setInspecting(null)
          void openAppleDialog(row)
        }}
      />
      {actionError && <Alert tone="danger">{actionError}</Alert>}
      {appleRow && (
        <ReleaseAppleMusicDialog
          open
          onOpenChange={(open) => { if (!open) setAppleRow(null) }}
          release={appleRow}
          onDone={(message) => {
            setAttempt((n) => n + 1)
            showToast({ title: 'Release updated', description: message, type: 'success', duration: 6000 })
          }}
        />
      )}
    </div>
  )
}
