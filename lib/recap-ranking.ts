// How a complete ranking is laid out (Recap): equal counts stand together under one figure, and what was seen once is one
// list. Pure, over a ranking that is already in order (lib/recap-stats.ts); nothing is recounted or reordered here.

export interface CountGroup<T> {
  count: number
  /** Everyone on this count, whether shown or not. */
  size: number
  entries: T[]
}

export interface GroupedRanking<T> {
  /** Counts above one, highest first, as far as they are shown. */
  groups: CountGroup<T>[]
  /** What `groups` leaves out: how many entries, on which counts. Null when nothing is left out. */
  hidden: { entries: number; most: number; least: number } | null
  /** Everyone seen once. */
  once: T[]
}

/** The first groups show about this many rows. */
const ROWS = 8
const ROWS_AT_MOST = 11
const GROUPS_AT_MOST = 4

/** Whole groups until there are about eight rows. A first group too long for that is cut, and `size` still says how many there are. */
export function groupRanking<T extends { count: number }>(ranking: readonly T[], all = false): GroupedRanking<T> {
  const groups: CountGroup<T>[] = []
  for (const entry of ranking) {
    if (entry.count < 2) continue
    const last = groups.at(-1)
    if (last?.count === entry.count) { last.entries.push(entry); last.size++ } else groups.push({ count: entry.count, size: 1, entries: [entry] })
  }
  const once = ranking.filter((entry) => entry.count === 1)
  let rows = 0
  let shown = 0
  while (shown < groups.length && shown < GROUPS_AT_MOST && rows < ROWS && (shown === 0 || rows + groups[shown].size <= ROWS_AT_MOST)) rows += groups[shown++].size
  const cut = shown === 1 && groups[0].size > ROWS_AT_MOST
  const left = [...(cut ? [{ count: groups[0].count, size: groups[0].size - ROWS }] : []), ...groups.slice(shown)]
  const hidden = left.length ? { entries: left.reduce((sum, group) => sum + group.size, 0), most: left[0].count, least: left.at(-1)!.count } : null
  if (all) return { groups, hidden, once }
  return { groups: groups.slice(0, shown).map((group) => (cut ? { ...group, entries: group.entries.slice(0, ROWS) } : group)), hidden, once }
}

/** "seen twice", "seen 4 times", "seen 2 to 38 times": the counts still behind the button. */
export function hiddenCounts({ most, least }: { most: number; least: number }): string {
  if (most !== least) return `${least} to ${most} times`
  return most === 2 ? 'twice' : `${most} times`
}
