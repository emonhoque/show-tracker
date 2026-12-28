// The time zone of a venue and the start times of its shows, corrected together (FT-0404, DR-519, DEC-957). A show stored while its venue had
// no zone was read on New York's clock, so the zone alone would print another time, or another day. For each show an administrator therefore
// says what is right: the time that was written, or the stored start. Pure.
import { zoneOfShow } from '@/lib/show-calendar'
import { clock12, showClockOf, showLocalToUTC } from '@/lib/time'

export interface VenueShow {
  id: string; title: string; date_time: string; time_local: string
  /** How many times its timetable holds: they move with the written time, and stay with the stored start. */
  sets?: number | null
}
export type Answer = 'written' | 'start'
/** One show as stored, or as it would be: its start, and the day and time printed at the venue. */
export interface ShowMoment { start: string; date: string; time: string }

export interface ShowCorrection {
  id: string
  title: string
  now: ShowMoment
  /** Exactly as stored: saving compares it. */
  stored: { date_time: string; time_local: string }
  /** The clock of the stored start when it is not the written time: one of the two is wrong already (DR-519). */
  storedClock: string | null
  written: ShowMoment
  start: ShowMoment
  /** Both answers save the same date and time for the show. With a timetable they still differ: only one of them moves its set times. */
  alike: boolean
  /** Null: the show is in the recycling bin, where its timetable cannot be read. */
  sets: number | null
  /** Null: this show has to be answered. */
  answer: Answer | null
}

/**
 * Whether naming this zone would move the clock its shows are read on. Such a change is made on the venue in Administration, where the start
 * times are checked with it (MIG-127 refuses it everywhere else). A venue without shows, and naming the clock it is read on already, moves nothing.
 */
export const movesClock = (from: string | null | undefined, to: string | null | undefined, hasShows: boolean) => hasShows && zoneOfShow(from) !== zoneOfShow(to)
export const MOVES_CLOCK = 'This venue has shows, so its time zone is saved together with a check of their start times, not with this file.'

const CLOCK = /^([01]?\d|2[0-3]):[0-5]\d/
const iso = (value: string) => new Date(value).toISOString()

/** Every show of the venue with both ways of reading it on the new clock. `answers` holds what was chosen; a show whose two times agree is suggested as written. */
export function planCorrection(shows: readonly VenueShow[], from: string | null, to: string | null, answers: Readonly<Record<string, Answer>> = {}): ShowCorrection[] {
  return [...shows].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id)).map((show) => {
    const stored = showClockOf(show.date_time, from)
    const written = CLOCK.exec(show.time_local)?.[0].padStart(5, '0') ?? stored.time
    const start = iso(show.date_time)
    const agrees = written === stored.time
    const asWritten = { start: showLocalToUTC(stored.date, written, to).toISOString(), date: stored.date, time: written }
    const asStored = { start, ...showClockOf(start, to) }
    const alike = asWritten.start === asStored.start && asWritten.time === asStored.time
    const sets = show.sets === undefined ? 0 : show.sets
    return {
      id: show.id, title: show.title,
      now: { start, date: stored.date, time: written },
      stored: { date_time: show.date_time, time_local: show.time_local },
      storedClock: agrees ? null : stored.time,
      written: asWritten,
      start: asStored,
      alike, sets,
      // Where both answers come to the same there is nothing to ask, unless set times hang on it.
      answer: answers[show.id] ?? (agrees || (alike && sets === 0) ? 'written' : null),
    }
  })
}

/** Whether an administrator has to look this show up: its two times disagree, and the answer makes a difference. */
export const needsAnswer = (show: ShowCorrection) => show.storedClock !== null && !(show.alike && show.sets === 0)
/** The new zone reads this show's start as the same day and hour: another name for the clock it has already (New York and Toronto). */
export const sameClock = (show: ShowCorrection) => show.start.date === show.now.date && show.start.time === (show.storedClock ?? show.now.time)

const dayInWords = (day: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${day}T00:00:00Z`))

/** What an answer means, in words: two answers can print the same time and still not be the same. */
export function answerMeaning(show: ShowCorrection, answer: Answer): string {
  const next = show[answer]
  const minutes = Math.round((Date.parse(next.start) - Date.parse(show.now.start)) / 60_000)
  const hours = Math.abs(minutes) / 60
  const by = Math.abs(minutes) % 60 === 0 ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : `${Math.abs(minutes)} minutes`
  const moved = minutes === 0 ? 'The stored start stays' : `The stored start moves ${by} ${minutes > 0 ? 'later' : 'earlier'}`
  const clock = next.time === show.now.time ? 'the written time stays' : `the written time changes from ${clock12(show.now.time)} to ${clock12(next.time)}`
  const day = next.date === show.now.date ? '' : `, and the day changes from ${dayInWords(show.now.date)} to ${dayInWords(next.date)}`
  const its = show.sets === null ? ' Set times, if it has any,' : ' Its set times'
  const sets = show.sets === 0 ? '' : answer === 'written' ? `${its} keep their clock and move with it.` : `${its} keep their moment and are read on the new clock.`
  return `${moved}, ${clock}${day}.${sets}`
}

export const isAnswered = (plan: readonly ShowCorrection[]) => plan.every((show) => show.answer !== null)
/** The show as it would be saved. An unanswered show stays as it is. */
export const outcomeOf = (show: ShowCorrection): ShowMoment => (show.answer ? show[show.answer] : show.now)
/** Whether saving changes the stored start or the written time of this show. */
export const isChanged = (show: ShowCorrection) => { const next = outcomeOf(show); return next.start !== show.now.start || next.time !== show.now.time }
