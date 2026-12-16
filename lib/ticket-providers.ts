/**
 * Central registry of ticketing providers (Phase 4A, B-25). It is code, not a table: adding a provider is one
 * entry here, with no migration, because the database stores only the provider KEY and checks its shape.
 *
 * Every entry was checked by hand against the provider's own site (2026-12-05; see docs/v2/DECISIONS.md).
 * `destination` is a fixed, official HTTPS address chosen by us. A member never supplies a destination URL, so
 * nothing here can be an open redirect or an unsafe scheme. Destinations are deliberately an account or site
 * page, not a deep link: no provider offers a stable link to one member's individual ticket, and no custom URI
 * scheme or native-app detection is used. Whether an installed app takes over an https link is the operating
 * system's decision (universal links / Android app links) and is not claimed.
 *
 * `opensAppFromEventLink` is true only where the owner saw, on a physical phone (2026-12-16), the show's own event link
 * launch the provider's app. After a ticket is secured the button then reuses that link (see ticketAction), because
 * swapping it for the fixed destination below is what made the app stop opening. It is never set from an association
 * file alone: those files say what an app claims, not what a phone does.
 *
 * `kind` says what the destination really is, which decides the button label:
 *   'ticket-list'   the page that lists a signed-in member's tickets            -> "Open tickets"
 *   'provider-site' the provider's account or home page; the member signs in    -> "Open <provider>"
 */
export type TicketDestinationKind = 'ticket-list' | 'provider-site'

export interface TicketProvider {
  /** Stored in `shows.ticket_provider` and `show_ticket_private.provider_override`. Never rename. */
  key: string
  name: string
  /** Registrable domains used to suggest this provider from a ticket URL (subdomains match too). */
  hosts: readonly string[]
  destination: { url: string; kind: TicketDestinationKind }
  /** The show's own event link, when it belongs to this provider, opens the installed app (device-verified). */
  opensAppFromEventLink?: boolean
}

export const TICKET_PROVIDERS: readonly TicketProvider[] = [
  // My Account (sign-in required). Its app-link file lists only the home page and test events, so the account
  // page is not claimed to open the app.
  { key: 'ticketmaster', name: 'Ticketmaster', hosts: ['ticketmaster.com'],
    destination: { url: 'https://www.ticketmaster.com/member', kind: 'provider-site' }, opensAppFromEventLink: true },
  // The AXS site blocks automated requests, so only the home page is used; account links were not verifiable.
  { key: 'axs', name: 'AXS', hosts: ['axs.com'],
    destination: { url: 'https://www.axs.com/', kind: 'provider-site' } },
  // DICE tickets live in its app; /tickets is a real page and is listed in DICE's app-link file.
  { key: 'dice', name: 'DICE', hosts: ['dice.fm'],
    destination: { url: 'https://dice.fm/tickets', kind: 'provider-site' }, opensAppFromEventLink: true },
  // /mytickets/ is the signed-in ticket list (sign-in redirect verified) and is in Eventbrite's app-link file.
  { key: 'eventbrite', name: 'Eventbrite', hosts: ['eventbrite.com'],
    destination: { url: 'https://www.eventbrite.com/mytickets/', kind: 'ticket-list' } },
  // No account page could be verified for these two (the paths tried were an error or 404), so the home page.
  { key: 'ticketweb', name: 'TicketWeb', hosts: ['ticketweb.com'],
    destination: { url: 'https://www.ticketweb.com/', kind: 'provider-site' } },
  { key: 'universe', name: 'Universe', hosts: ['universe.com'],
    destination: { url: 'https://www.universe.com/', kind: 'provider-site' } },
]

const byKey = new Map(TICKET_PROVIDERS.map((provider) => [provider.key, provider]))

/** The registry entry for a stored key, or null for an empty, unknown or retired key (treated as unspecified). */
export function getTicketProvider(key: string | null | undefined): TicketProvider | null {
  return key ? byKey.get(key) ?? null : null
}

export function isTicketProviderKey(value: unknown): value is string {
  return typeof value === 'string' && byKey.has(value)
}

/**
 * Suggests a provider from a ticket URL's host, or null. Only an exact match on a registered domain or one of its
 * subdomains counts ("link.dice.fm" matches; "ticketmaster.com.example.org" and "notticketmaster.com" do not).
 * It is only a suggestion: callers must let the member accept or ignore it, never assign it silently.
 */
export function suggestTicketProvider(url: string | null | undefined): TicketProvider | null {
  if (!url) return null
  let host: string
  try {
    const parsed = new URL(url.trim())
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return null
  }
  return TICKET_PROVIDERS.find((provider) => provider.hosts.some((h) => host === h || host.endsWith('.' + h))) ?? null
}
