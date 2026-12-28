import type { ShowArtist } from '@/lib/types'

/*
 * How a lineup reads once it carries back-to-back sets and set labels (V2.1 Task 6). Text surfaces (Copy info, the
 * Attendance review) and the lineup chips share it so a joint set is never listed as two unrelated acts.
 *
 *   "Alpha b2b Beta"          one joint set
 *   "Excision (Detox)"        a specialty set; the same artist can also appear without the label
 */

/** The label shown for a set tag, or empty. A tag is written like "Detox"; "set" is added only when it reads naturally. */
export const tagLabel = (tag: string | null | undefined): string => (tag ?? '').trim()

/** What grouping a lineup needs of an entry, so a lighter read of the lineup (My Shows) shares the rules with the full one. */
export type LineupEntry = Pick<ShowArtist, 'artist' | 'artist_id' | 'entry_id' | 'set_tag' | 'b2b_group'> & { position: string }

export interface DisplayPerformance<T extends LineupEntry = ShowArtist> {
  /** `b2b:<group>` for a joint set, else the entry id or `entry:<index>`. */
  key: string
  entries: T[]
  position: T['position']
  tag: string | null
  b2b: boolean
}

const RANK: Record<string, number> = { Headliner: 3, Support: 2, Local: 1 }

/** The performances of a lineup in its stored order; entries sharing a b2b_group are one performance, placed at its first entry. */
export function displayPerformances<T extends LineupEntry>(artists: readonly T[]): DisplayPerformance<T>[] {
  const buckets = new Map<string, T[]>()
  artists.forEach((entry, index) => {
    const key = typeof entry.b2b_group === 'number' ? `b2b:${entry.b2b_group}` : (entry.entry_id ?? `entry:${index}`)
    buckets.set(key, [...(buckets.get(key) ?? []), entry])
  })
  return [...buckets].map(([key, entries]) => ({
    key,
    entries,
    position: entries.reduce((best, entry) => ((RANK[entry.position] ?? 0) > (RANK[best] ?? 0) ? entry.position : best), entries[0].position),
    tag: entries.find((entry) => tagLabel(entry.set_tag))?.set_tag?.trim() ?? null,
    b2b: new Set(entries.map((entry) => entry.artist_id ?? entry.artist.trim().toLowerCase())).size > 1,
  }))
}

/**
 * "Alpha b2b Beta (Detox)" for text surfaces. A set label is written beside the artist it was set on, so "Alpha (Special guest)
 * b2b Beta" reads as Alpha being the guest; a label no entry carries (only possible when the caller supplies one) goes at the end.
 */
export function performanceText(performance: { entries: readonly LineupEntry[]; tag: string | null }): string {
  const own = performance.entries.some((entry) => tagLabel(entry.set_tag))
  const names = performance.entries.map((entry) => `${entry.artist}${tagLabel(entry.set_tag) ? ` (${tagLabel(entry.set_tag)})` : ''}`)
  return `${names.join(' b2b ')}${!own && performance.tag ? ` (${performance.tag})` : ''}`
}

// ---- Editing -----------------------------------------------------------------------------------------------------------
// The lineup editor holds the entries as the stored show_artists elements: a set label (set_tag) and the number the entries
// of one back-to-back set share (b2b_group). Only which entries share a number matters (set_show_lineup stores what it is
// sent and clears a group of one), so the editor invents a new number for a new set and never renumbers the others.

export const SET_TAG_MAX = 40
/** A set label is free text of up to SET_TAG_MAX characters; nothing is suggested. */

/** Entries left alone in a group are not a back-to-back set: their group is cleared. */
export function tidyGroups<T extends Pick<ShowArtist, 'b2b_group'>>(artists: readonly T[]): T[] {
  const sizes = new Map<number, number>()
  for (const entry of artists) if (typeof entry.b2b_group === 'number') sizes.set(entry.b2b_group, (sizes.get(entry.b2b_group) ?? 0) + 1)
  return artists.map((entry) => (typeof entry.b2b_group === 'number' && (sizes.get(entry.b2b_group) ?? 0) < 2 ? { ...entry, b2b_group: null } : entry))
}

/** The other entries that share the set of the entry at `index`, by position. */
export function partnersOf(artists: readonly Pick<ShowArtist, 'b2b_group'>[], index: number): number[] {
  const group = artists[index]?.b2b_group
  if (typeof group !== 'number') return []
  return artists.flatMap((entry, i) => (i !== index && entry.b2b_group === group ? [i] : []))
}

/** Sets or clears (blank) one entry's set label. */
export function withSetTag<T extends ShowArtist>(artists: readonly T[], index: number, tag: string): T[] {
  const value = tag.slice(0, SET_TAG_MAX)
  return artists.map((entry, i) => (i === index ? { ...entry, set_tag: value.trim() ? value : null } : entry))
}

/**
 * Puts the entry at `index` in the back-to-back set of the entry at `partner`, or takes it out of its set (`partner` null).
 * Every entry carries an explicit b2b_group afterwards, which tells the server the editor is in charge of the groups.
 */
export function withBackToBack<T extends ShowArtist>(artists: readonly T[], index: number, partner: number | null): T[] {
  const explicit = artists.map((entry) => ({ ...entry, b2b_group: typeof entry.b2b_group === 'number' ? entry.b2b_group : null }))
  if (partner === null || partner === index || !explicit[partner]) return tidyGroups(explicit.map((entry, i) => (i === index ? { ...entry, b2b_group: null } : entry)))
  const used = explicit.flatMap((entry) => (typeof entry.b2b_group === 'number' ? [entry.b2b_group] : []))
  const group = explicit[partner].b2b_group ?? (used.length ? Math.max(...used) + 1 : 1)
  return tidyGroups(explicit.map((entry, i) => (i === index || i === partner ? { ...entry, b2b_group: group } : entry)))
}
