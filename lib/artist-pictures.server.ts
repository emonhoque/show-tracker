import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getArtist, SpotifyError } from '@/lib/spotify'

// FT-0396: artists change their picture on Spotify, so a daily run reads some of them again, each about once a week. Only the picture can
// change, never the name, and an artist with an uploaded picture is not asked for at all: the database decides both (MIG-119), and it also
// writes nothing when the artist was linked elsewhere or given another picture in the meantime.

export const ARTIST_PICTURES_JOB = 'artist-pictures'
/** The run stops itself well inside the route's 60 seconds; what it did not reach is due again tomorrow. */
const BUDGET_MS = 40_000
const LEASE_SECONDS = 90
/** A pause between two artists, so a run never comes near Spotify's limit that members' searches share. */
const PAUSE_MS = 100
/** So many failures in a row mean that Spotify is not answering, and not that one artist is odd. */
const FAILURES_IN_A_ROW = 3

interface DueArtist { id: string; spotify_id: string; image_url: string | null }

export interface PictureRun {
  status: 'succeeded' | 'failed' | 'skipped' | 'busy'
  /** Artists read, and how many of those have another picture now. */
  checked: number
  changed: number
  /** Artists Spotify no longer has; their stored picture stays. */
  gone: number
  failed: number
  /** Due artists this run did not get to. */
  left: number
  error?: 'spotify_not_set_up' | 'spotify_busy' | 'spotify_not_answering' | 'database_error'
}

export interface PictureDeps {
  configured: boolean
  fetchArtist?: typeof getArtist
  clock?: () => number
  pause?: (ms: number) => Promise<void>
}

export async function refreshArtistPictures(db: SupabaseClient, deps: PictureDeps): Promise<PictureRun> {
  const { fetchArtist = getArtist, clock = Date.now, pause = (ms) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }) } = deps
  const run: PictureRun = { status: 'succeeded', checked: 0, changed: 0, gone: 0, failed: 0, left: 0 }

  const started = await db.rpc('start_job_run', { p_job: ARTIST_PICTURES_JOB, p_lease_seconds: LEASE_SECONDS })
  if (started.error) throw started.error
  if (!started.data) return { ...run, status: 'busy' }

  if (!deps.configured) Object.assign(run, { status: 'skipped', error: 'spotify_not_set_up' })
  else {
    try {
      await readDue(db, run, { fetchArtist, clock, pause })
    } catch {
      run.error = 'database_error'
    }
    if (run.error) run.status = 'failed'
  }

  const { checked, changed, gone, failed, left } = run
  const finished = await db.rpc('finish_job_run', {
    p_id: started.data, p_status: run.status, p_summary: { checked, changed, gone, failed, left }, p_error: run.error ?? null,
  })
  if (finished.error) throw finished.error
  return run
}

async function readDue(db: SupabaseClient, run: PictureRun, { fetchArtist, clock, pause }: Required<Omit<PictureDeps, 'configured'>>): Promise<void> {
  const end = clock() + BUDGET_MS
  const due = await db.rpc('artist_pictures_due')
  if (due.error) throw due.error
  const artists = (due.data ?? []) as DueArtist[]
  run.left = artists.length

  let inARow = 0
  for (const [index, artist] of artists.entries()) {
    if (index > 0) await pause(PAUSE_MS)
    const remaining = end - clock()
    if (remaining <= 0) return
    let image: string | null = null
    try {
      const found = await fetchArtist(artist.spotify_id, AbortSignal.timeout(remaining))
      image = found.images?.[0]?.url ?? null
      inARow = 0
    } catch (error) {
      const status = error instanceof SpotifyError ? error.status : undefined
      if (status === 429) { run.error = 'spotify_busy'; return }
      if (status !== 404 && status !== 400) {
        // The end of the run's own time is not Spotify's failure; the artist stays due.
        if (clock() >= end) return
        run.failed += 1
        run.left -= 1
        if (++inARow >= FAILURES_IN_A_ROW) { run.error = 'spotify_not_answering'; return }
        continue
      }
      run.gone += 1
      inARow = 0
    }
    const stored = await db.rpc('record_artist_picture', { p_artist_id: artist.id, p_spotify_id: artist.spotify_id, p_expected: artist.image_url, p_image: image })
    if (stored.error) throw stored.error
    run.left -= 1
    run.checked += 1
    if (stored.data === 'changed') run.changed += 1
  }
}
