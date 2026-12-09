import type { Release } from '@/lib/types'

// The artist profile's Recent releases section: the latest tracked releases by count, whatever their age, so an
// artist who has not released anything lately still shows their last releases. Nothing here is a time window; the
// 90-day window of the Music page and the home dashboard is unrelated and unchanged.

/** Releases shown before the member asks for more. */
export const ARTIST_RELEASES_PREVIEW = 5
/** The most releases the profile ever shows, and so the most its route reads. */
export const ARTIST_RELEASES_MAX = 10
/** Earlier than any release record: the artist route reads by count, not by date (the database function needs a date). */
export const ARTIST_RELEASES_SINCE = '1900-01-01'

/** The releases to render: the first five, or up to ten when expanded. The list is already newest first. */
export function visibleArtistReleases(releases: Release[], expanded: boolean): Release[] {
  return releases.slice(0, expanded ? ARTIST_RELEASES_MAX : ARTIST_RELEASES_PREVIEW)
}

/** Whether there is anything more to show than the preview, so the expansion control is offered only then. */
export const canExpandArtistReleases = (releases: Release[]) => releases.length > ARTIST_RELEASES_PREVIEW
