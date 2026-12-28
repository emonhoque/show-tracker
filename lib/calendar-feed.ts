import { calendarEnd, eventTitle, showEventUid, type CalendarEvent } from '@/lib/calendar'
import { calendarFeedName } from '@/lib/calendar-subscription'
import { placeLabel } from '@/lib/place-label'
import type { LifecycleStatus, TimedEntry } from '@/lib/show-lifecycle'
import { showUrl } from '@/lib/show-share'

// The personal calendar subscription feed (FT-0053, B-85): configuration of its public address and the mapping of the
// rows the database releases to calendar events. Pure and free of secrets, so the route, Settings and the tests share it.

/** One row of public.calendar_feed_events: the whole of what a feed may say about a show. */
export interface FeedShow {
  id: string
  title: string
  venue: string
  city: string
  date_time: string
  time_local: string
  /** The venue's IANA time zone, or null when it is not known (MIG-090). */
  time_zone?: string | null
  /** The times of the show's timetable, from which the end is read; absent from a database without MIG-116. */
  schedule?: TimedEntry[]
  /** The venue's region and country, which write the place as the pages do (FT-0368); absent from a database without MIG-133. */
  region?: string | null
  country?: string | null
  /** Postponed or cancelled (FT-0293); absent from a database without MIG-150. */
  lifecycle_status?: LifecycleStatus | null
}

/** Applications decide their own refresh interval; this is the advisory hint in the feed (hours). */
export const calendarFeedRefreshHours = 1

export const calendarFeedOptions = { name: calendarFeedName, refreshHours: calendarFeedRefreshHours }

/** A feed event ends when the individual export's does. */
export function feedShowToEvent(show: FeedShow, origin: string): (CalendarEvent & { end: Date }) | null {
  const start = new Date(show.date_time)
  if (Number.isNaN(start.getTime())) return null
  return {
    uid: showEventUid(show.id),
    title: eventTitle(show.title, show.lifecycle_status),
    status: show.lifecycle_status ?? null,
    start,
    end: calendarEnd(show.date_time, show.schedule),
    location: [show.venue, placeLabel(show)].filter(Boolean).join(', '),
    url: showUrl(origin, { id: show.id }),
    timeZone: show.time_zone ?? null,
  }
}

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * The address of the calendar gateway, from CALENDAR_FEED_BASE_URL, or null when the feature is not configured.
 *
 * The gateway (gateway/calendar-feed) is the only way a subscription URL is issued, because the application's own host
 * logs the full request path of every request, and a URL that carried the credential would write it to those logs. The
 * value must therefore be an https origin (plain http only for a loopback address in local development), with no
 * credentials, path, query or fragment, and never the application's own host.
 */
export function calendarFeedBaseUrl(appHost: string, value = process.env.CALENDAR_FEED_BASE_URL): string | null {
  const raw = value?.trim()
  if (!raw) return null
  let url: URL
  try { url = new URL(raw) } catch { return null }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && loopbackHosts.has(url.hostname))
  if (!secure || url.username || url.password || url.search || url.hash || url.pathname !== '/') return null
  if (url.host.toLowerCase() === appHost.trim().toLowerCase()) return null
  return url.origin
}

/** The subscription URL for a token. Only the gateway understands this shape; the application's host serves no such path. */
export const calendarFeedUrl = (base: string, token: string) => `${base}/feed/${token}.ics`
