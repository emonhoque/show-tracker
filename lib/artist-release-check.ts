import { failureText } from '@/lib/failure-text'

export interface ReleaseCheck {
  /** New releases were stored, so what is shown is out of date. */
  found: boolean
  toast: { title: string; description: string; type: 'success' | 'info' | 'error'; duration: number }
}

/** How long until Spotify may be asked again, in words. */
export function retryWords(seconds: number | undefined): string {
  const minutes = Math.max(1, Math.ceil((seconds ?? 60) / 60))
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
}

/** Asks Spotify for one tracked artist's releases (FT-0152) and says what came of it. Never throws. */
export async function checkArtistReleases(artistId: string, request: typeof fetch = fetch): Promise<ReleaseCheck> {
  try {
    const response = await request('/api/releases', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ artistId }),
    })
    const answer = await response.json().catch(() => null) as { newReleases?: number; retryAfterSeconds?: number } | null
    // At most once per cooldown, so a second press is an answer and not a failure.
    if (response.status === 429) {
      return { found: false, toast: { title: 'Already up to date', description: `This artist was checked recently. Try again in ${retryWords(answer?.retryAfterSeconds)}.`, type: 'info', duration: 4000 } }
    }
    if (!response.ok) {
      throw new Error(response.status === 503 ? 'Spotify is not configured.' : response.status === 409 ? 'This artist is not tracked any more.' : 'Spotify could not be checked. Try again later.')
    }
    const found = answer?.newReleases ?? 0
    return found > 0
      ? { found: true, toast: { title: found === 1 ? 'One new release' : `${found} new releases`, description: 'Added from Spotify.', type: 'success', duration: 3000 } }
      : { found: false, toast: { title: 'Nothing new', description: 'Spotify lists no release that is not here already.', type: 'info', duration: 3000 } }
  } catch (cause) {
    return { found: false, toast: { title: 'Could not check for releases', description: failureText(cause, 'Spotify could not be checked. Try again.'), type: 'error', duration: 4000 } }
  }
}
