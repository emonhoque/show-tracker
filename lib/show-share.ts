import { formatUserTime } from '@/lib/time'
import type { Show } from '@/lib/types'

// Show and series locations, and the text a member shares. Pure and client-safe, so the Shows list, the
// dedicated show page and the series page generate identical links and copy.

/** Canonical location of a show (DEC-130). Stable across renames: the identifier is the show's UUID. */
export const showPath = (showId: string) => `/shows/${showId}`

/** Canonical location of a series (DEC-130). */
export const seriesPath = (seriesId: string) => `/series/${seriesId}`

/**
 * Legacy list location of a show. Links already shared in this form keep working (`/shows#show-<uuid>`, and
 * `/#show-<uuid>` through HomeFragmentRedirect), but nothing generates them any more.
 */
export const legacyShowHash = (showId: string) => `show-${showId}`

export const showUrl = (origin: string, showId: string) => origin + showPath(showId)

/** The text "Copy info" puts on the clipboard. */
export function formatShowAsText(show: Show, origin: string): string {
  const lines = [
    show.title,
    '',
    formatUserTime(show.date_time, show.time_local),
    `${show.venue}, ${show.city}`,
  ]

  const artists = show.show_artists ?? []
  if (artists.length > 0) {
    lines.push('')
    const headliners = artists.filter(artist => artist.position === 'Headliner')
    if (headliners.length > 0) {
      lines.push('Headliner:')
      headliners.forEach(artist => lines.push(`  • ${artist.artist}`))
    }
    const supportActs = artists.filter(artist => artist.position === 'Support')
    if (supportActs.length > 0) {
      lines.push('Support:')
      supportActs.forEach(artist => lines.push(`  • ${artist.artist}`))
    }
    const localActs = artists.filter(artist => artist.position === 'Local')
    if (localActs.length > 0) {
      lines.push('Local Support:')
      localActs.forEach(artist => lines.push(`  • ${artist.artist}`))
    }
  }

  if (show.notes) lines.push('', `Notes: ${show.notes}`)
  if (show.ticket_url) lines.push('', `Tickets: ${show.ticket_url}`)
  lines.push('', `Link: ${showUrl(origin, show.id)}`)
  return lines.join('\n')
}
