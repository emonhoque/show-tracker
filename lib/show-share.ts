import { displayPerformances, performanceText } from '@/lib/lineup-display'
import { entitySegment, type EntityRef } from '@/lib/entities'
import { showPlace } from '@/lib/place-label'
import { dateInstead, STATUS_LABELS } from '@/lib/show-lifecycle-text'
import { formatShowClock, formatUserTime } from '@/lib/time'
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

/** What the shared text is built from: the show page's own fields, so the menu and the share window copy the same words. */
export type ShowTextSource = Pick<Show, 'id' | 'title' | 'date_time' | 'time_local' | 'venue' | 'city' | 'show_artists'> &
  Partial<Pick<Show, 'slug' | 'notes' | 'ticket_url' | 'venue_place' | 'venue_time_zone' | 'lifecycle_status' | 'rescheduled_from'>>

/** The day and clock at the venue (FT-0321), with the zone named when it is not the show zone: "Fri Jun 5, 10:00 PM PDT". */
const showWhen = (show: Pick<ShowTextSource, 'date_time' | 'time_local' | 'venue_time_zone' | 'lifecycle_status'>) =>
  show.lifecycle_status ? `${STATUS_LABELS[show.lifecycle_status]}. ${dateInstead(show)}` : [formatUserTime(show.date_time, '', show.venue_time_zone), formatShowClock(show.date_time, show.time_local, show.venue_time_zone)].filter(Boolean).join(', ')

/**
 * The lineup as plain text for a message (FT-0334): the show and when, then Headliners, Support and Local support, one act a line.
 * A back-to-back set is one line and a set label stays with its act, as everywhere else. Null when there is no lineup.
 */
export function formatLineupAsText(show: Pick<ShowTextSource, 'title' | 'date_time' | 'time_local' | 'venue' | 'city' | 'show_artists' | 'venue_place' | 'venue_time_zone' | 'lifecycle_status'>): string | null {
  const performances = displayPerformances(show.show_artists ?? [])
  if (performances.length === 0) return null
  const lines = [show.title, `${showWhen(show)} · ${show.venue}, ${showPlace(show)}`]
  const groups = [['Headliner', 'Headliner', 'Headliners'], ['Support', 'Support', 'Support'], ['Local', 'Local support', 'Local support']] as const
  for (const [position, one, many] of groups) {
    const group = performances.filter((performance) => performance.position === position)
    if (group.length === 0) continue
    lines.push('', `${group.length === 1 ? one : many}:`)
    group.forEach((performance) => lines.push(`  • ${performanceText(performance)}`))
  }
  return lines.join('\n')
}

/** The text "Copy info" puts on the clipboard, from the actions menu and from the share window alike. */
export function formatShowAsText(show: ShowTextSource, origin: string): string {
  const lines = [
    show.title,
    '',
    showWhen(show),
    `${show.venue}, ${showPlace(show)}`,
  ]

  const artists = show.show_artists ?? []
  if (artists.length > 0) {
    lines.push('')
    // A back-to-back set is one line ("Alpha b2b Beta"); a specialty set keeps its label ("Excision (Detox)").
    const performances = displayPerformances(artists)
    for (const [position, title] of [['Headliner', 'Headliner:'], ['Support', 'Support:'], ['Local', 'Local Support:']] as const) {
      const group = performances.filter(performance => performance.position === position)
      if (group.length === 0) continue
      lines.push(title)
      group.forEach(performance => lines.push(`  • ${performanceText(performance)}`))
    }
  }

  if (show.notes) lines.push('', `Notes: ${show.notes}`)
  if (show.ticket_url) lines.push('', `Tickets: ${show.ticket_url}`)
  lines.push('', `Link: ${showUrl(origin, show)}`)
  return lines.join('\n')
}
