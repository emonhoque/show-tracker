import { entitySegment, type EntityRef } from '@/lib/entities'
import { formatUserTime } from '@/lib/time'
import type { Show } from '@/lib/types'

// Show and series locations, and the text a member shares. Pure and client-safe, so the Shows list, the
// dedicated show page and the series page generate identical links and copy.

/**
 * Canonical location of a show (DEC-130): its readable slug when known (MAINT-15), otherwise its UUID. A UUID or an
 * earlier slug keeps working: the page redirects it to the current slug.
 */
export const showPath = (show: EntityRef) => `/shows/${entitySegment(show)}`

/** Canonical location of a series (DEC-130), by slug when known. */
export const seriesPath = (series: EntityRef) => `/series/${entitySegment(series)}`

/**
 * Legacy list location of a show. Links already shared in this form keep working (`/shows#show-<uuid>`, and
 * `/#show-<uuid>` through HomeFragmentRedirect), but nothing generates them any more.
 */
export const legacyShowHash = (showId: string) => `show-${showId}`

export const showUrl = (origin: string, show: EntityRef) => origin + showPath(show)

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
  lines.push('', `Link: ${showUrl(origin, show)}`)
  return lines.join('\n')
}
