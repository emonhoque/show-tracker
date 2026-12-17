// How the names of the members who are going to (or went to) a show are turned into the few names shown outside the
// application: the optional line on a show image (FT-0305) and the Discord reminder (FT-0306). Pure text rules, no
// access to data: consent is decided in the database (`show_attendance_public_summary`, read by `show_attendee_names`), which
// never returns an opted-out member. These rules are normative for every consumer, the Discord bot service included, and
// tests/shows-and-attendance/attendee-names.test.mjs holds a table of test vectors that a consumer copies and must reproduce.

/** Names shown before "+N more". */
export const ATTENDEE_NAME_LIMIT = 5
/** A name never grows past this many characters, so one very long name cannot take the line. */
const MAX_NAME_CHARACTERS = 28

export interface AttendeeNames {
  /** At most `ATTENDEE_NAME_LIMIT` names, in RSVP order, each already short enough to tell its member apart. */
  names: string[]
  /**
   * The "+N more": members who share their name and are Going but are not named here. Members who opted out are NOT counted
   * (they are neither named nor part of N), so N is never the Going total minus the names. The Discord bot service must use
   * this N, from `shared_names` of `show_attendance_public_summary`; `going_count` there is a separate, anonymous figure.
   */
  more: number
}

const tidy = (text: string) => text.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim()
const clip = (text: string) => {
  const characters = Array.from(text)
  return characters.length > MAX_NAME_CHARACTERS ? `${characters.slice(0, MAX_NAME_CHARACTERS - 1).join('').trimEnd()}…` : text
}
const key = (text: string) => text.toLocaleLowerCase('en-US')

/** The first word of a display name ("Alex Morgan" gives "Alex"). Profiles keep one display name, so this is a convention. */
export function firstName(displayName: string): string {
  return tidy(displayName).split(' ')[0] ?? ''
}

/**
 * Display names, in the order given, to at most `limit` short names and a count of the rest.
 * - A first name that is the only one of its spelling among the named members stands alone.
 * - Members whose first names match get more of the rest of the name, only as much as tells them apart:
 *   "Alex M." and "Alex R.", then "Alex Mo." and "Alex Ma." and so on, up to the whole name.
 * - Two members with the same whole name stay two names: nothing can tell them apart, and neither is hidden.
 * Names that are empty after tidying are skipped.
 */
export function selectAttendeeNames(displayNames: readonly string[], limit = ATTENDEE_NAME_LIMIT): AttendeeNames {
  const people = displayNames.map(tidy).filter(Boolean)
  const shown = people.slice(0, Math.max(0, limit))
  const parts = shown.map((name) => {
    const [first, ...rest] = name.split(' ')
    return { first, rest: rest.join(' ') }
  })

  const labels = parts.map(({ first }) => first)
  const groups = new Map<string, number[]>()
  parts.forEach(({ first }, index) => groups.set(key(first), [...(groups.get(key(first)) ?? []), index]))

  for (const members of groups.values()) {
    if (members.length < 2) continue
    const longest = Math.max(...members.map((index) => Array.from(parts[index].rest).length))
    const label = (index: number, depth: number) => {
      const rest = Array.from(parts[index].rest)
      if (!rest.length) return parts[index].first
      return `${parts[index].first} ${rest.slice(0, depth).join('').trimEnd()}${depth < rest.length ? '.' : ''}`
    }
    // The least of the rest of the name that makes every spelling in the group different. A cut-off name ("Zoë Ng.") does
    // not differ from the whole one ("Zoë Ng") that it was cut from, so the closing dot does not count.
    const apart = (depth: number) => new Set(members.map((index) => key(label(index, depth).replace(/\.$/, '')))).size === members.length
    let depth = 1
    while (depth < longest && !apart(depth)) depth++
    for (const index of members) labels[index] = label(index, depth)
  }

  return { names: labels.map(clip), more: people.length - shown.length }
}
