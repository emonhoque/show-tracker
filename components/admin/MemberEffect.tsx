// What a correction means for members, in one list: the start times of a venue (FT-0404) and an import (V2.3.1) say it in the same words.
import { countLabel } from '@/lib/admin-directories'
import type { ImportEffect } from '@/lib/data-transfer/effects.server'
import type { MemberEffects } from '@/lib/venue-dates/effects.server'
import './admin-directories.css'

export function MemberEffect({ badges, keptDates, years, goals, before = [], nothing }: Pick<MemberEffects, 'badges' | 'years' | 'goals'> & {
  keptDates: number
  /** Lines that belong above the figures. */
  before?: readonly string[]
  nothing: string
}) {
  const lines = [
    ...before,
    ...years.map(({ year, members }) => `Shows in ${year} change for ${countLabel(members, 'member')}.`),
    ...(goals.changed > 0 ? [`The figure of ${countLabel(goals.changed, 'goal')} changes${goals.reached ? `; ${goals.reached} would be reached` : ''}${goals.noLongerReached ? `; ${goals.noLongerReached} would no longer be reached` : ''}.`] : []),
    ...(keptDates > 0 ? [`${countLabel(keptDates, 'badge')} ${keptDates === 1 ? 'keeps its' : 'keep their'} award date.`] : []),
  ]
  return (
    <>
      {lines.length === 0 && badges.length === 0 && <p className="admin-card-lede">{nothing}</p>}
      {lines.length > 0 && <ul className="admin-samples">{lines.map((line) => <li key={line}>{line}</li>)}</ul>}
      {badges.length > 0 && (
        <>
          <p className="admin-card-lede">{countLabel(badges.length, 'badge')} would become possible. {badges.length === 1 ? 'It is' : 'They are'} held until you answer in Venues.</p>
          <ul className="admin-samples">{badges.map(({ member, badge, year }, at) => <li key={at}>{member}: {badge}{year ? ` ${year}` : ''}</li>)}</ul>
        </>
      )}
      {(lines.length > 0 || badges.length > 0) && <p className="admin-card-lede">Badges that were earned stay, with their dates.</p>}
    </>
  )
}

/** Names in a sentence; a long list says how many more there are. */
const namesOf = (names: readonly string[]) => (names.length > 5 ? `${names.slice(0, 4).join(', ')} and ${names.length - 4} more` : names.join(', ').replace(/, ([^,]*)$/, ' and $1'))

/** The effect of corrected shows, of a file or of Edit Show. */
export function CorrectionEffect({ effect: { shows, members, badges, keptDates, years, goals, figures, told }, added = [] }: { effect: ImportEffect; /** Artists added to lineups of past shows. */ added?: readonly string[] }) {
  const lines = [
    ...(shows > 0 ? [`${countLabel(shows, 'past show')} with ${countLabel(members, 'member')} Going ${shows === 1 ? 'is' : 'are'} corrected. Attendance, expenses, reviews, Journal cards and ticket stubs stay as they are.`] : []),
    // What everybody can know about the rule, never who chose what.
    ...(added.length > 0 && members > 0 ? [`${namesOf(added)} ${added.length === 1 ? 'counts' : 'count'} as seen for members who were Going, except where a member had left the artist out. ${figures.artists > 0 ? 'A member’s number of artists rises only if they had not seen the artist at another show.' : 'Nobody’s number of artists changes.'} Everyone can correct their own artists on the show page.`] : []),
    ...(told.shows > 0 ? [`${countLabel(told.members, 'member')} ${told.members === 1 ? 'is' : 'are'} told about ${countLabel(told.shows, 'upcoming show')} with another start or venue.`] : []),
    ...([['artists', 'artists'], ['venues', 'venues'], ['cities', 'cities']] as const).flatMap(([key, word]) => (figures[key] > 0 ? [`The number of ${word} changes for ${countLabel(figures[key], 'member')}.`] : [])),
  ]
  return <MemberEffect badges={badges} keptDates={keptDates} years={years} goals={goals} before={lines} nothing="Only what the shows say. No figure, goal or badge changes, and nobody is told." />
}
