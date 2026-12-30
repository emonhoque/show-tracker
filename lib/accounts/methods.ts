/** How a member can sign in (public.my_sign_in_methods, MIG-175). */
export type SignInMethods = { on: boolean; email: string | null; password: boolean; connections: { provider: 'google' | 'discord'; email: string | null; name: string | null; connected_at: string }[] }
/** The Google or Discord account that came back and waits for the member's yes. */
export type HeldConnection = { provider: 'google' | 'discord'; email: string | null; name: string | null }

/** What came of the way to Google or Discord and back, in the address of Account. `ready` asks; the rest only say so. */
export const CONNECTION_PARAM = 'connection'
export const CONNECTION_RESULTS = ['ready', 'cancelled', 'taken', 'expired', 'failed'] as const
export type ConnectionResult = (typeof CONNECTION_RESULTS)[number]
export const connectionResult = (value: string | null): ConnectionResult | null => CONNECTION_RESULTS.find((known) => known === value) ?? null

export const CONNECTION_MESSAGES: Record<Exclude<ConnectionResult, 'ready'>, string> = {
  cancelled: 'Nothing was connected. You can try again whenever you like.',
  taken: 'That account is already connected to a Show Tracker account. Nothing was changed.',
  expired: 'That took longer than 10 minutes, so nothing was connected. Start again.',
  failed: 'The account could not be connected. Try again in a moment.',
}
