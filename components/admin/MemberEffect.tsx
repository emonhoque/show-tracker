// What a correction means for members, in one list: the start times of a venue (FT-0404) and an import (V2.3.1) say it in the same words.
import { countLabel } from '@/lib/admin-directories'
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
