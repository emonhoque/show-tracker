'use client'

// "Who's going" on an event group's page (FT-0378): people down the side, the dates ahead across the top. It is made from the
// answers each date's own card shows and says nothing the cards do not: no totals, no ranking, nothing about past dates.

import { useId } from 'react'
import Link from '@/components/PressLink'
import { Check } from 'lucide-react'
import { Avatar } from '@/components/ui/avatar'
import { ActionButton } from '@/components/ui/button'
import { selectAttendeeNames } from '@/lib/attendee-names'
import { memberPath } from '@/lib/entities'
import { useRemembered } from '@/lib/page-memory'
import { rsvpLabel, rsvpStatusOptions } from '@/lib/rsvp-attendance'
import { whosGoingRows } from '@/lib/series'
import { formatShowClock, formatUserTime } from '@/lib/time'
import type { RSVPSummary, Show } from '@/lib/types'
import './group-page.css'

/** People listed before "Show all": a large group's table never pushes the shows away. One more is listed rather than hidden behind a button. */
export const PEOPLE_SHOWN = 5

type Answer = keyof RSVPSummary
const MARK: Record<Answer, React.ReactNode> = { going: <Check aria-hidden="true" />, maybe: '?', not_going: '–' }

function Mark({ answer }: { answer: Answer }) {
  return <span className="going-mark" data-answer={answer} aria-hidden="true">{MARK[answer]}</span>
}

/** Goes to a date's own card, which takes the focus so a keyboard or a screen reader continues from there. */
function goToShow(id: string) {
  const card = document.getElementById(`show-${id}`)
  if (!card) return
  card.tabIndex = -1
  card.focus({ preventScroll: true })
  card.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
}

export function WhosGoing({ dates, festival, viewerId }: {
  /** The dates ahead, in time order (lib/series.ts whosGoingDates). */
  dates: ReadonlyArray<Show & { rsvps: RSVPSummary }>
  festival: boolean
  viewerId?: string | null
}) {
  const id = useId()
  const [all, setAll] = useRemembered('whos-going', false)
  const people = whosGoingRows(dates, viewerId)
  if (dates.length === 0 || people.length === 0) return null

  const names = selectAttendeeNames(people.map(({ member }) => member.displayName), people.length, people.length).names
  const long = people.length > PEOPLE_SHOWN + 1
  const listed = long && !all ? people.slice(0, PEOPLE_SHOWN) : people
  const used = rsvpStatusOptions.filter(({ value }) => people.some(({ answers }) => answers.includes(value)))

  const days = dates.map((show) => {
    const label = formatUserTime(show.date_time, '', show.venue_time_zone)
    const [weekday, month, day] = label.split(/[ ,]+/)
    return { show, label, weekday, month, day }
  })
  const cities = new Set(dates.map((show) => show.city.trim().toLowerCase())).size > 1
  // What tells the columns apart beyond the day: the times when a day has two shows, else the city where there are several.
  const twice = new Set(days.map(({ label }) => label)).size < days.length
  const under = dates.map((show) => (twice ? formatShowClock(show.date_time, show.time_local, show.venue_time_zone) : cities ? show.city : null))

  return (
    <section className="whos-going" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Who’s going</h2>
      <div className="going-scroll">
        <table id={`${id}-table`} aria-labelledby={`${id}-title`} data-under={under.some(Boolean) ? '' : undefined} data-festival={festival ? '' : undefined}
          style={{ '--dates': dates.length } as React.CSSProperties}>
          <thead>
            <tr>
              <td className="going-name" />
              {days.map(({ show, label, weekday, month, day }, index) => (
                <th key={show.id} scope="col">
                  <button type="button" onClick={() => goToShow(show.id)} aria-label={[label, under[index], show.title].filter(Boolean).join(', ')}>
                    <span>{festival ? weekday : month}</span>
                    <b>{festival ? `${month} ${day}` : day}</b>
                    {under[index] && <span className="going-under">{under[index]}</span>}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {listed.map(({ key, member, you, answers }, index) => (
              <tr key={key} data-you={you ? '' : undefined}>
                <th scope="row" className="going-name">
                  <span className="going-person">
                    <Avatar name={member.displayName} url={member.avatarUrl} size={22} className="text-[0.5625rem]" />
                    {you ? <span>You</span>
                      : member.userId
                        ? <Link href={memberPath({ userId: member.userId, username: member.username })} prefetch={false} title={member.displayName}>{names[index] || member.displayName}</Link>
                        : <span title={member.displayName}>{names[index] || member.displayName}</span>}
                  </span>
                </th>
                {answers.map((answer, column) => (
                  <td key={dates[column].id}>
                    {answer && <Mark answer={answer} />}
                    <span className="sr-only">{answer ? rsvpLabel(answer, false) : 'No answer'}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="going-foot">
        {long && (
          <ActionButton type="button" variant="ghost" aria-expanded={all} aria-controls={`${id}-table`} onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show all ${people.length} people`}
          </ActionButton>
        )}
        <p className="going-key" aria-hidden="true">
          {used.map(({ value }) => <span key={value}><Mark answer={value} />{rsvpLabel(value, false)}</span>)}
        </p>
      </div>
    </section>
  )
}
