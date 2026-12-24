/*
 * A festival's days are shows with titles of their own ("Riverside Fest: Day One"). The review card says the festival's name once, in its
 * heading, and only what differs on each row. Read from the titles, because they are all the card has.
 */

const SEPARATOR = /\s*(?:[:|·–—]|\s-)\s+/g
/** What may follow a festival's name without a separator: "Fest Day 1", "Fest Saturday", "Fest (Day 2)". */
const DAY = /^\(?(?:day|night|part|weekend|mon|tue|wed|thu|fri|sat|sun)/i

/** The shared name and each day's own part (empty when the titles are all the same), or null when the titles do not clearly share one. */
export function festivalDayNames(titles: readonly (string | null | undefined)[]): { festival: string; days: string[] } | null {
  const names = titles.map((title) => title?.trim() ?? '')
  const [first] = names
  if (names.length < 2 || !first || names.some((name) => !name)) return null
  if (names.every((name) => name === first)) return { festival: first, days: names.map(() => '') }

  let shared = 0
  while (names.every((name) => shared < name.length && name[shared] === first[shared])) shared++

  // The last separator that all of them have in the same place.
  const separator = [...first.matchAll(SEPARATOR)].filter((match) => match.index > 0 && match.index + match[0].length <= shared).at(-1)
  if (separator) {
    const from = separator.index + separator[0].length
    const days = names.map((name) => name.slice(from))
    return days.every(Boolean) ? { festival: first.slice(0, separator.index), days } : null
  }

  // Otherwise the longest shared run of whole words after which every title goes on with a day.
  for (let end = first.lastIndexOf(' ', shared); end > 0; end = first.lastIndexOf(' ', end - 1)) {
    const days = names.map((name) => name.slice(end + 1))
    if (days.every((day) => DAY.test(day))) return { festival: first.slice(0, end).trimEnd(), days: days.map((day) => day.replace(/^\((.*)\)$/, '$1')) }
  }
  return null
}
