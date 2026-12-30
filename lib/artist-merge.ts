import { z } from 'zod'

// FT-0138: manual artist consolidation. Pure and client-safe. An administrator chooses two artists by hand, reads the
// dependency preview, resolves every conflict explicitly and confirms; public.admin_merge_artists then does everything in one
// transaction. Nothing here suggests or schedules a merge.

export const MERGE_PROFILE_FIELDS = ['spotify', 'apple_music', 'soundcloud'] as const
export type MergeProfileField = (typeof MERGE_PROFILE_FIELDS)[number]
export const MERGE_PROFILE_LABELS: Record<MergeProfileField, string> = { spotify: 'Spotify profile', apple_music: 'Apple Music profile', soundcloud: 'SoundCloud profile' }
const DROPPED_LABELS: Record<string, string> = {
  image_url: 'image', disambiguation: 'disambiguation', spotify_id: 'Spotify ID', spotify_url: 'Spotify link',
  apple_music_artist_id: 'Apple Music ID', apple_music_url: 'Apple Music link', soundcloud_url: 'SoundCloud link',
}
/** What a value the merge leaves behind is called; the stored name is only the fallback. */
export const mergeDroppedLabel = (field: string) => DROPPED_LABELS[field] ?? field.replace(/_/g, ' ')

const uuid = z.string().uuid()
const choice = z.enum(['source', 'target'])

export const artistMergePreviewQuery = z.strictObject({ source_id: uuid, target_id: uuid })

export const artistMergeBody = z.strictObject({
  source_id: uuid,
  target_id: uuid,
  digest: z.string().regex(/^[0-9a-f]{32}$/),
  resolution: z.strictObject({ spotify: choice.optional(), apple_music: choice.optional(), soundcloud: choice.optional() }).default({}),
})
export type ArtistMergeBody = z.infer<typeof artistMergeBody>

export interface ArtistMergeCounts {
  lineup_entries: number
  shows: number
  recycled_shows: number
  attendance_entries: number
  releases: number
  followers: number
  discord_follows: number
  merchandise: number
  identity_decisions: number
  secret_achievements: number
  old_addresses: number
}
export interface ArtistMergeSide {
  id: string
  slug: string | null
  name: string
  disambiguation: string | null
  spotify_id: string | null
  apple_music_artist_id: string | null
  soundcloud_url: string | null
  image_url: string | null
  tracking: boolean
  counts: ArtistMergeCounts
}
export interface ArtistMergePlan {
  status: 'ready'
  source: ArtistMergeSide
  target: ArtistMergeSide
  shared_shows: Array<{ id: string; slug: string | null; title: string; date_time: string; recycled: boolean }>
  profile_conflicts: Array<{ field: MergeProfileField; source: string; target: string }>
  overlap: { followers: number; discord_follows: number }
  dropped: Record<string, string>
  digest: string
}

/** The plain-language list of what moves from the removed artist to the kept one. Empty counts are left out. */
export function mergeMovements(source: ArtistMergeCounts): string[] {
  const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
  const out: string[] = []
  if (source.lineup_entries > 0) out.push(`${n(source.lineup_entries, 'lineup entry', 'lineup entries')} on ${n(source.shows, 'show')}${source.recycled_shows > 0 ? ` (${source.recycled_shows} in the recycling bin)` : ''}`)
  if (source.attendance_entries > 0) out.push(`${n(source.attendance_entries, 'attendance record')} (kept, they follow the lineup entries)`)
  if (source.releases > 0) out.push(n(source.releases, 'release'))
  if (source.followers > 0) out.push(n(source.followers, 'follower'))
  if (source.discord_follows > 0) out.push(n(source.discord_follows, 'Discord channel follow'))
  if (source.merchandise > 0) out.push(n(source.merchandise, 'merchandise item'))
  if (source.old_addresses > 0) out.push(n(source.old_addresses, 'old page address', 'old page addresses'))
  return out
}

export const MERGE_MESSAGES = {
  forbidden: 'You don’t have permission to merge artists.',
  notFound: 'One of the artists no longer exists. Nothing was changed.',
  stale: 'The artists changed since the preview. Review the merge again. Nothing was changed.',
  sharedShows: 'A show lists both artists. Edit that lineup first. Nothing was changed.',
  secretAchievement: 'A secret achievement is tied to a Spotify profile this merge would drop. Keep that profile or change the achievement first. Nothing was changed.',
  profileNeeded: 'Something only a full administrator can change needs a Spotify profile this merge would drop. Keep that profile. Nothing was changed.',
  unresolved: 'Choose which profile the kept artist holds. Nothing was changed.',
  failed: 'The artists could not be merged. Nothing was changed.',
} as const
