// FT-0239: what an administrator can learn about a show's ticket link from the link itself. Pure. Nothing here
// opens a link or asks a provider anything, so it never says that a page is gone, sold out or behind a sign-in: only a person who
// opens the link can. Nothing is changed either; every finding is something to look at in Show Management.
import type { TicketLinkFlag, TicketLinkNote } from '@/lib/admin-directories'
import { hasShowStarted } from '@/lib/attendance'
import { getTicketProvider, suggestTicketProvider, TICKET_PROVIDERS } from '@/lib/ticket-providers'
import { purchaseUrl } from '@/lib/tickets'
import { showDay } from '@/lib/show-calendar'
import type { LifecycleStatus } from '@/lib/show-lifecycle'

/** Why a link was listed, in words an administrator can check against the link. */
export const TICKET_LINK_REASONS = {
  not_a_link: 'Not a web address, so no Tickets button is shown',
  no_site: 'Leads to no public website',
  sign_in_in_link: 'Holds a user name in front of the site, which can hide where it leads',
  look_alike: 'Looks like a ticketing site but is another one',
  redirect: 'Goes through a search or social media address',
  front_page: 'Leads to the front page of the site, not to this show',
  account_page: 'Leads to the visitor’s own account, not to this show',
  not_secure: 'Starts with http instead of https',
  other_provider: 'Belongs to another provider than the one set for the show',
  other_date: 'Names another date than the show has',
  other_show: 'Is also the link of a show on another day',
} as const
export type TicketLinkReason = keyof typeof TICKET_LINK_REASONS

export interface TicketLinkShow {
  id: string
  title: string
  slug: string | null
  date_time: string
  venue: string
  city: string
  series_id: string | null
  ticket_url: string | null
  ticket_provider: string | null
  venues?: { time_zone: string | null } | null
  /** FT-0293: a cancelled show needs no link, and a postponed one has none missing until it has a date. */
  lifecycle_status?: LifecycleStatus | null
}
/** One per show: the first flag that applies, with everything noticed. */
export interface TicketLinkFinding { flag: TicketLinkFlag; reasons: TicketLinkReason[] }

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAY_MS = 86_400_000
const REDIRECT_SITES = /^(?:(?:www\.)?google\.[a-z.]+|(?:www\.)?bing\.com|duckduckgo\.com|lm?\.facebook\.com|l\.instagram\.com)$/

/** The address as the browser reads it, with the host in lower case and without a final dot. */
function parsed(url: string): { link: URL; host: string } | null {
  try {
    const link = new URL(url.trim())
    return { link, host: link.hostname.toLowerCase().replace(/\.$/, '') }
  } catch {
    return null
  }
}

/** A name on the public internet: not an IP address, "localhost" or a name without a domain. */
const isPublicSite = (host: string) => host.includes('.') && !host.startsWith('[') && !/^[\d.]+$/.test(host) && !/\.(?:local|localhost|internal|invalid|test|example)$/.test(host)

/** A host that carries a provider's own domain but is not that provider ("ticketmaster.com.tickets-now.net"), or hides letters (punycode). */
const looksAlike = (host: string) =>
  host.split('.').some((label) => label.startsWith('xn--'))
  || TICKET_PROVIDERS.some((provider) => provider.hosts.some((own) => host !== own && !host.endsWith(`.${own}`) && (`.${host}`.includes(`.${own}.`) || host.endsWith(`-${own}`))))

/**
 * How many days lie between the show's day and the date written in its link, or null when the link names none. Only three forms are
 * read, each unmistakable: 2026-10-12 anywhere, Ticketmaster's "-10-12-2026/event/" and DICE's "-12th-oct-", which has no year.
 */
export function daysFromLinkDate(url: string, day: string): number | null {
  const found = parsed(url)
  if (!found) return null
  const path = found.link.pathname.toLowerCase()
  const provider = suggestTicketProvider(url)?.key
  const showAt = Date.parse(`${day}T00:00:00Z`)
  const between = (year: number, month: number, date: number) => {
    const at = Date.UTC(year, month - 1, date)
    // 31 February and month 13 are no dates: a number in the address that only looks like one.
    return month >= 1 && month <= 12 && new Date(at).getUTCDate() === date ? Math.abs(at - showAt) / DAY_MS : null
  }
  const iso = /(?:^|[^\d])(20\d\d)-(\d\d)-(\d\d)(?!\d)/.exec(path)
  if (iso) return between(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  const american = provider === 'ticketmaster' ? /-(\d\d)-(\d\d)-(20\d\d)\/event\//.exec(path) : null
  if (american) return between(Number(american[3]), Number(american[1]), Number(american[2]))
  const worded = provider === 'dice' ? new RegExp(`-(\\d{1,2})(?:st|nd|rd|th)-(${MONTHS.join('|')})(?:-|$)`).exec(path) : null
  if (worded) {
    const year = Number(day.slice(0, 4))
    const distances = [year - 1, year, year + 1].map((candidate) => between(candidate, MONTHS.indexOf(worded[2]) + 1, Number(worded[1]))).filter((value) => value !== null)
    return distances.length > 0 ? Math.min(...distances) : null
  }
  return null
}

/** The same page however the link was shared: no tracking parameters, no "www." and no final slash. */
export function sameLinkKey(url: string): string | null {
  const found = parsed(url)
  if (!found) return null
  const query = [...found.link.searchParams].filter(([name]) => !/^(?:utm_|fbclid$|gclid$|igshid$)/i.test(name)).map(([name, value]) => `${name}=${value}`).sort().join('&')
  return `${found.host.replace(/^www\./, '')}${found.link.pathname.replace(/\/+$/, '')}${query ? `?${query}` : ''}`
}

const isFrontPage = ({ link }: { link: URL }) => link.pathname.replace(/\/+$/, '') === '' && !link.search && !link.hash

/** What stands in the way of anybody opening the link. The Tickets button uses the same rule (purchaseUrl). */
function broken(url: string): TicketLinkReason[] {
  const found = parsed(url)
  if (!found || !purchaseUrl(url)) return ['not_a_link']
  return isPublicSite(found.host) ? [] : ['no_site']
}

function suspicious(url: string, providerKey: string | null): TicketLinkReason[] {
  const { link, host } = parsed(url)!
  const provider = suggestTicketProvider(url)
  const reasons: TicketLinkReason[] = []
  if (link.username || link.password) reasons.push('sign_in_in_link')
  if (looksAlike(host)) reasons.push('look_alike')
  if (REDIRECT_SITES.test(host)) reasons.push('redirect')
  if (provider && [provider.destination.url, provider.mobileDestination].some((own) => own && !isFrontPage({ link: new URL(own) }) && sameLinkKey(own) === sameLinkKey(url))) reasons.push('account_page')
  else if (isFrontPage({ link })) reasons.push('front_page')
  if (link.protocol === 'http:') reasons.push('not_secure')
  const official = getTicketProvider(providerKey)
  if (official && provider && official.key !== provider.key) reasons.push('other_provider')
  return reasons
}

/**
 * The finding of every show that has one. A link nobody can open is listed for past shows too, because the value itself is wrong; everything
 * else is about shows still to come. A past, cancelled or postponed show without a link has nothing missing.
 */
export function reviewTicketLinks(shows: readonly TicketLinkShow[], now: Date): Map<string, TicketLinkFinding> {
  const day = (show: TicketLinkShow) => showDay(show.date_time, show.venues?.time_zone)
  const sharing = new Map<string, TicketLinkShow[]>()
  for (const show of shows) {
    const key = show.ticket_url ? sameLinkKey(show.ticket_url) : null
    if (key) sharing.set(key, [...(sharing.get(key) ?? []), show])
  }
  const findings = new Map<string, TicketLinkFinding>()
  for (const show of shows) {
    const url = show.ticket_url?.trim()
    const coming = !hasShowStarted(show.date_time, now) && show.lifecycle_status !== 'cancelled'
    if (!url) {
      if (coming && show.lifecycle_status !== 'postponed') findings.set(show.id, { flag: 'ticket_missing', reasons: [] })
      continue
    }
    const unusable = broken(url)
    if (unusable.length > 0) { findings.set(show.id, { flag: 'ticket_broken', reasons: unusable }); continue }
    if (!coming) continue
    const old: TicketLinkReason[] = []
    // A show after midnight is sold under the evening before, so one day is no difference.
    if ((daysFromLinkDate(url, day(show)) ?? 0) > 1) old.push('other_date')
    // The days of one festival, tour or residency share a page on purpose.
    if (!isFrontPage(parsed(url)!) && (sharing.get(sameLinkKey(url)!) ?? []).some((other) => other.id !== show.id && day(other) !== day(show) && !(show.series_id && other.series_id === show.series_id))) old.push('other_show')
    const odd = suspicious(url, show.ticket_provider)
    if (odd.length > 0) findings.set(show.id, { flag: 'ticket_check', reasons: [...odd, ...old] })
    else if (old.length > 0) findings.set(show.id, { flag: 'ticket_old', reasons: old })
  }
  return findings
}

export function ticketLinkNote(show: Pick<TicketLinkShow, 'ticket_url'>, finding: TicketLinkFinding): TicketLinkNote {
  const reasons = finding.reasons.map((reason) => TICKET_LINK_REASONS[reason])
  const url = show.ticket_url?.trim()
  if (!url) return { reasons, site: null, href: null }
  return finding.flag === 'ticket_broken' ? { reasons, site: url.slice(0, 80), href: null } : { reasons, site: parsed(url)?.host ?? null, href: url }
}
