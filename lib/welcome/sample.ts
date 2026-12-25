/*
 * What the welcome's examples show (DEC-827 to DEC-829). Two parts that must stay apart:
 *
 * 1. FACTS: real events and a real release, each checked against the festival's, venue's or label's own announcement or the
 *    ticket listing. Source and date of every line: the content table in the workstream's record (v22-joining). A fact that
 *    cannot be confirmed is left out, never made up; set times are the published ones.
 * 2. SAMPLE: what "you" and your friends did. Invented, and said to be so once, in step 1.
 *
 * Only this file is read: the welcome asks the server for nothing but the member's own settings, and stores nothing.
 */

/** The day the facts were last checked. The release checklist checks them again, with the release date. */
export const FACTS_CHECKED = '2026-12-23'

export interface WelcomeEvent {
  title: string
  venue: string
  city: string
  /** Calendar days, `yyyy-MM-dd`; `last` for a festival of several days. */
  first: string
  last?: string
  /** The day or days as text. */
  when: string
  /** The festival's edition or its length. */
  detail: string
}

// ---- 1. Facts --------------------------------------------------------------------------------------------------------

/** Still to come when the facts were checked. Shown as plans only while they are (`stillAhead`). */
export const UPCOMING = {
  roadrunner: { title: 'ILLENIUM', venue: 'Roadrunner', city: 'Boston', first: '2027-05-07', when: 'Fri, May 7, 2027', detail: 'Roadrunner, Boston' },
  edc: { title: 'EDC Las Vegas', venue: 'Las Vegas Motor Speedway', city: 'Las Vegas', first: '2027-05-14', last: '2027-05-16', when: 'May 14 – 16, 2027', detail: 'EDC Dusk · 3 days' },
  forest: { title: 'Electric Forest', venue: 'Double JJ Resort', city: 'Rothbury', first: '2027-06-24', last: '2027-06-27', when: 'Jun 24 – 27, 2027', detail: '4 days' },
} as const satisfies Record<string, WelcomeEvent>

/** Doors and show as the venue lists them. No set times: none are published. */
export const NIGHT_TIMES = [['8:00 PM', 'Doors'], ['9:00 PM', 'Show']] as const

export const PAST = {
  illeniumClub: { title: 'ILLENIUM', venue: 'Big Night Live', city: 'Boston', first: '2020-03-01', when: 'Mar 1, 2020', detail: '' },
  lostLands: { title: 'Lost Lands', venue: 'Legend Valley', city: 'Thornville', first: '2024-09-20', last: '2024-09-22', when: 'Sep 20, 2024', detail: '3 days' },
  illeniumHall: { title: 'ILLENIUM', venue: 'MGM Music Hall at Fenway', city: 'Boston', first: '2025-04-11', when: 'Apr 11, 2025', detail: '' },
  excision: { title: 'Excision', venue: 'MGM Music Hall at Fenway', city: 'Boston', first: '2026-02-19', when: 'Feb 19, 2026', detail: '' },
  edc: { title: 'EDC Las Vegas', venue: 'Las Vegas Motor Speedway', city: 'Las Vegas', first: '2026-05-15', last: '2026-05-17', when: 'May 15 – 17, 2026', detail: '3 days' },
} as const satisfies Record<string, WelcomeEvent>

/** One stage on one night of EDC Las Vegas 2026, with three of its sets at their published times, in order. */
export const TIMETABLE = {
  title: 'EDC Las Vegas 2026 · Sunday · kineticFIELD',
  sets: [
    { id: 'zedd', artist: 'Zedd', time: '12:32 AM' },
    { id: 'garrix', artist: 'Martin Garrix', time: '1:47 AM' },
    { id: 'armin', artist: 'Armin van Buuren', time: '4:14 AM · sunrise set' },
  ],
} as const

export const RELEASE = { title: 'ODYSSEY', artist: 'ILLENIUM', kind: 'Album', date: 'Feb 6, 2026' } as const

// ---- 2. Sample ---------------------------------------------------------------------------------------------------------

export const SAMPLE = {
  going: { roadrunner: 'Jordan and Priya are going', edc: 'Day 1 of 3 · Jordan, Lena and 3 others', forest: 'Day 1 of 4 · Sam and Priya' },
  checklist: [['ticket', 'Ticket'], ['earplugs', 'Earplugs'], ['charger', 'Charger']],
  bucket: { set: 'garrix', name: 'Martin Garrix', waiting: 'Still to see · on your list since August 2025', seen: 'Seen at EDC Las Vegas, May 2026, after 9 months on your list' },
  /** Artists seen before the EDC set list of step 3, and how often, from the shows above. */
  seenBefore: [['ILLENIUM', 2], ['EXCISION', 2], ['SUBTRONICS', 1]],
  goal: { title: 'See 6 festivals', target: 6 },
  spending: [
    { id: 'ticket', title: 'ILLENIUM · May 7', note: 'Ticket secured', amount: '$62' },
    { id: 'merch', title: 'ILLENIUM hoodie', note: 'Merch', amount: '$75' },
  ],
} as const

// ---- Reading them ------------------------------------------------------------------------------------------------------

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000

/** The calendar day where the reader is. */
export const localDay = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

/** Whole days until the event starts, as the countdown says it, or null once it has started: nothing past is shown as a plan. */
export function countdownTo(event: WelcomeEvent, today: string): string | null {
  const days = dayNumber(event.first) - dayNumber(today)
  if (days <= 0) return null
  return days === 1 ? 'Tomorrow' : `In ${days} days`
}
export const stillAhead = (event: WelcomeEvent, today: string) => countdownTo(event, today) !== null
