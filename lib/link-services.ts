/**
 * Which music service and which maps app come first for a member (FT-0286, member_preferences.music_service and maps_service, MIG-129).
 * The choice orders links and never removes one: a page always keeps the other service within reach. Without a choice the order is the
 * one the app always had, Spotify and Google Maps first.
 */
export const LINK_SERVICES = {
  music: [{ id: 'spotify', label: 'Spotify' }, { id: 'apple_music', label: 'Apple Music' }],
  maps: [{ id: 'google', label: 'Google Maps' }, { id: 'apple', label: 'Apple Maps' }],
} as const

export type LinkKind = keyof typeof LINK_SERVICES
export type MusicService = (typeof LINK_SERVICES.music)[number]['id']
export type MapsService = (typeof LINK_SERVICES.maps)[number]['id']
export interface LinkServices { music: MusicService; maps: MapsService }

export const isLinkService = (kind: LinkKind, value: unknown): value is LinkServices[LinkKind] => LINK_SERVICES[kind].some(({ id }) => id === value)

/** The member's choices from their preferences row, or the starting order for whatever is missing or unknown. */
export const linkServices = (row: { music_service?: unknown; maps_service?: unknown } | null | undefined): LinkServices => ({
  music: row?.music_service === 'apple_music' ? 'apple_music' : 'spotify',
  maps: row?.maps_service === 'apple' ? 'apple' : 'google',
})

/** The same things with those of the preferred service first; everything else keeps its order. */
export const preferredFirst = <T>(items: readonly T[], preferred: (item: T) => boolean): T[] => [...items.filter(preferred), ...items.filter((item) => !preferred(item))]
