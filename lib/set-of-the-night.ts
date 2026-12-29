/*
 * Set of the Night (FT-0391): a member's one favorite set of a show they went to. Taste only, never a rating: no points,
 * no counts that rank, no stars and no reviews. Nothing that counts attendance (statistics, badges, goals, Recap) reads it.
 *
 * A set is a performance of lib/performances.ts: one lineup entry, or every entry of one back-to-back set. A pick is stored as the exact
 * entry ids of that performance (public.sets_of_the_night) and is shown only while it is current: the member still went, the same
 * entries are still one set and the member still counts it as seen. Otherwise it is dormant: kept for its member, shown to nobody else,
 * and never moved onto another set. When the artist is taken off the lineup and added again, it comes back only if it is the same set
 * without doubt (supabase/migrations/20270114000000_set_of_the_night.sql, MIG-149, has the rule).
 *
 * This module is the shape the show page receives and the small rules it shows; the reads and writes are in set-of-the-night.server.ts.
 */

/** Why a member's own pick is not shown to others, as the database answers it. 'current' is shown. */
export type SetOfTheNightState = 'current' | 'lineup_changed' | 'not_seen' | 'not_attended'
/** The same for the page, which also tells a set that is still there in another form from one that is gone, and a show that was postponed or cancelled (FT-0293). */
export type SetOfTheNightPickState = SetOfTheNightState | 'removed' | 'show_off'

/** One set as the page names it: billed names in lineup order, and its label when it has one. */
export interface SetOfTheNightSet {
  /** The performance key of lib/performances.ts (`b2b:<group>` or the entry id): stable for one lineup revision. */
  key: string
  /** The lineup entries of the set, sorted. This, not the key, is what a pick stores. */
  entryIds: string[]
  artists: string[]
  tag: string | null
  b2b: boolean
}

export interface SetOfTheNightMember { id: string; name: string; username: string | null; avatarUrl: string | null; you: boolean }

export interface SetOfTheNightBoard {
  /** The lineup it was made for (shows.lineup_revision): the page shows no board of an earlier one beside the lineup it has. */
  lineupRevision: number
  /** The member can choose now: a past show they are Going to, with at least one set they saw. */
  eligible: boolean
  /** The sets the member may choose, in lineup order: only those they saw. Empty when not eligible. */
  choices: SetOfTheNightSet[]
  /** The member's own pick. `set` is null when it is no longer on the lineup; `label` is how it read when chosen. */
  mine: { entryIds: string[]; label: string; state: SetOfTheNightPickState; set: SetOfTheNightSet | null } | null
  /** Every member's current pick, one row per set in lineup order, the members in the order they chose. No set is ranked. */
  picks: Array<{ set: SetOfTheNightSet; members: SetOfTheNightMember[] }>
}

/** One set as the page draws it: its artists with their pictures, whether the member may choose it, and who chose it. */
export interface SetOnPage {
  key: string
  set: SetOfTheNightSet
  performers: Array<{ key: string; name: string; image: string | null }>
  saw: boolean
  members: SetOfTheNightMember[]
}

/** The sets the member may choose and the sets anyone chose, each once, in the order of the lineup. Names and pictures are the lineup's own. */
export function boardSets(board: Pick<SetOfTheNightBoard, 'choices' | 'picks'>, lineup: ReadonlyArray<{ entry_id?: string; artist: string; image_url?: string }>): SetOnPage[] {
  const found = new Map<string, SetOnPage>()
  const add = (set: SetOfTheNightSet, more: Partial<SetOnPage>) => {
    const key = entryKey(set.entryIds)
    const performers = lineup.filter((entry) => entry.entry_id && set.entryIds.includes(entry.entry_id)).map((entry) => ({ key: entry.entry_id!, name: entry.artist, image: entry.image_url ?? null }))
    const known = found.get(key) ?? { key, set, saw: false, members: [], performers: performers.length > 0 ? performers : set.artists.map((name, index) => ({ key: String(index), name, image: null })) }
    found.set(key, { ...known, ...more })
  }
  for (const set of board.choices) add(set, { saw: true })
  for (const { set, members } of board.picks) add(set, { members })
  const place = (one: SetOnPage) => { const at = lineup.findIndex((entry) => entry.entry_id && one.set.entryIds.includes(entry.entry_id)); return at < 0 ? lineup.length : at }
  return [...found.values()].sort((a, b) => place(a) - place(b))
}

/** The canonical form of a set's entries: what a pick stores and what two sets are compared by. */
export const entryKey = (entryIds: readonly string[]): string => [...entryIds].sort().join(',')

/** "Alpha b2b Beta", with the label as the lineup writes it, for text that has no room for a badge. */
export function setText(set: Pick<SetOfTheNightSet, 'artists' | 'tag'>): string {
  return `${set.artists.join(' b2b ')}${set.tag ? ` (${set.tag})` : ''}`
}

/** What the member is told about their own pick when it is not shown to anyone else. Null for a current pick. */
export function dormantNote(state: SetOfTheNightPickState): string | null {
  const why = {
    current: null,
    removed: 'This set is no longer on the lineup.',
    lineup_changed: 'This set has changed on the lineup.',
    not_seen: 'This set is no longer ticked in your Artists Seen.',
    not_attended: 'This show is no longer marked as one you went to.',
    show_off: 'This show was postponed or cancelled.',
  }[state]
  return why && `${why} Your pick is saved but hidden from other members.`
}

/** The API's answers to a refused choice, by reason. */
export const REFUSALS = {
  lineup: 'The lineup changed while you were choosing. Your pick was not saved.',
  not_seen: 'Only a set you saw can be your Set of the Night. Tick it in Artists Seen first.',
  not_attended: 'Only a past show you went to can have a Set of the Night.',
} as const
export type SetOfTheNightRefusal = keyof typeof REFUSALS
