import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import type { Award } from '@/lib/achievements/present'

// Dates on achievement surfaces (MAINT-12 §5.1): the achievement date is an Eastern calendar date stored as text and is
// shown as written; the recorded date is a timestamp shown in Eastern time, like every show date.

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const RECORDED = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: SHOW_TIME_ZONE })

/** "Jul 14, 2026" from "2026-07-14". */
export const formatAchievedOn = (day: string) => DAY.format(new Date(`${day}T12:00:00Z`))

/** "Jul 14, 2026" from a stored timestamp, in Eastern time. */
export const formatRecorded = (iso: string) => RECORDED.format(new Date(iso))

/** The one date line for a list: the achievement date when known, otherwise the recorded date, labelled as such. */
export const awardDateLine = (award: Pick<Award, 'achievedOn' | 'recordedAt'>) =>
  award.achievedOn ? `Achieved ${formatAchievedOn(award.achievedOn)}` : `Recorded ${formatRecorded(award.recordedAt)}`
