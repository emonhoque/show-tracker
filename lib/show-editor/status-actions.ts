// What an administrator can do about the lifecycle of a show and what each choice says (FT-0293). The rules are the database's
// (public.set_show_lifecycle); this is which of them a dialog offers and in which words. Pure and client-safe.
import type { Show } from '@/lib/types'

export type StatusAction = 'postpone' | 'cancel' | 'reschedule' | 'restore'
export type StatusShow = Pick<Show, 'id' | 'title' | 'date_time' | 'time_local' | 'venue_time_zone' | 'lifecycle_status' | 'rescheduled_from'>

export const STATUS_ACTIONS: ReadonlyArray<{
  value: StatusAction
  label: string
  button: string
  /** The message once it is saved. */
  done: string
  offered: (show: StatusShow) => boolean
  effect: (show: StatusShow, started: boolean) => string
}> = [
  {
    value: 'reschedule', label: 'New date', button: 'Save new date', done: 'New date saved',
    offered: () => true,
    effect: (_show, started) => (started ? 'The show counts on its new date, and the timetable moves along. If that date is still to come, everyone who answered Going or Maybe is told.' : 'The timetable moves along, reminders follow the new date, and everyone who answered Going or Maybe is told and can confirm.'),
  },
  {
    value: 'postpone', label: 'Postponed, date not known yet', button: 'Postpone show', done: 'Show postponed',
    offered: (show) => show.lifecycle_status !== 'postponed',
    effect: (_show, started) => (started ? 'It counts for nobody until it has taken place.' : 'It waits for a new date apart from the upcoming shows. Reminders stop, and everyone who answered Going or Maybe is told.'),
  },
  {
    value: 'cancel', label: 'Cancelled', button: 'Cancel show', done: 'Show cancelled',
    offered: (show) => show.lifecycle_status !== 'cancelled',
    effect: (show, started) => (started ? `It counts for nobody. It stays in the past list, marked. ${show.lifecycle_status === 'postponed' ? 'Members who were told that it is postponed hear that there is no new date, without urgency.' : 'Nobody is told.'}` : 'It stays listed, marked, and counts for nobody. Reminders and planned presales stop, and everyone who answered Going or Maybe is told.'),
  },
  {
    value: 'restore', label: 'Takes place as planned', button: 'Restore show', done: 'Show restored',
    offered: (show) => Boolean(show.lifecycle_status),
    effect: (_show, started) => (started ? 'It took place on its date and counts for everyone who was Going.' : 'It is an upcoming show again on its date, and everyone who answered Going or Maybe is told.'),
  },
]
