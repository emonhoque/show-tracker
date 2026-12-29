'use client'

// The Community tab of Recap (Phase 8 refinement): the group's figures, a podium for the leading ranks followed by the
// rest of the leaderboard, the monthly trend with member selection, group highlights and the group rankings. Counts
// only: spending, tickets and private badges are never part of it. Equal totals share a rank (competition ranking),
// so a tied podium step holds every member on that rank instead of inventing three distinct places.
import type { ReactNode } from 'react'
import { CalendarDays, History, Mic } from 'lucide-react'
import { isLifetime, type AnyRecap, type LeaderboardEntry } from '@/lib/recap-stats'
import { memberIdentityKey, sameNameDetails } from '@/lib/rsvp-attendance'
import { RecapChart, RecapYearTrend } from '@/components/RecapChart'
import { ordinal } from '@/lib/ordinal'
import { Avatar } from '@/components/ui/avatar'
import { EmptyState } from '@/components/ui/state-panel'
import { leaders } from './highlights'
import { RecapPoster } from './RecapPoster'
import { ArtistRanking, VenueRanking } from './RecapRanking'
import { ArtistName, MemberName, monthName, plural, SectionHead, showDate, ShowLink, Thumb, VenueName } from './RecapParts'

const PODIUM_RANKS = 3

function Podium({ entries, viewerId }: { entries: LeaderboardEntry[]; viewerId: string }) {
  const steps = [...new Set(entries.map((entry) => entry.rank))].map((rank) => ({ rank, members: entries.filter((entry) => entry.rank === rank) }))
  return (
    <ol className="recap-podium" aria-label="Leading members">
      {steps.map(({ rank, members }) => (
        <li key={rank} className="recap-podium-step" data-rank={rank}>
          <p className="recap-podium-rank">
            {members.length > 1 ? `Tied ${ordinal(rank)}` : ordinal(rank)}
            <span className="recap-podium-count">{plural(members[0].totalShows, 'show')}</span>
          </p>
          <ul className="recap-podium-members">
            {members.map((entry) => (
              <li key={entry.key} className="recap-podium-member" data-you={entry.key === viewerId ? '' : undefined}>
                <Avatar name={entry.displayName} url={entry.avatarUrl} size={rank === 1 ? 48 : 40} />
                <span className="recap-podium-name">
                  <MemberName member={entry} />
                  {entry.key === viewerId && <span className="recap-you">You</span>}
                </span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  )
}

function Leaderboard({ data, viewerId }: { data: AnyRecap; viewerId: string }) {
  const board = data.community.leaderboard
  const podium = board.filter((entry) => entry.rank <= PODIUM_RANKS)
  const rest = board.filter((entry) => entry.rank > PODIUM_RANKS)
  const max = Math.max(1, ...board.map((entry) => entry.totalShows))
  const hasImported = board.some((entry) => entry.historical)
  return (
    <section className="recap-panel" aria-labelledby="recap-leaderboard">
      <div className="recap-panel-head">
        <div>
          <h3 id="recap-leaderboard" className="recap-panel-title">Leaderboard</h3>
          <p className="recap-panel-sub">{plural(board.length, 'attendee')} · equal totals share a rank</p>
        </div>
      </div>
      {board.length === 0 ? <p className="recap-empty">{isLifetime(data) ? 'Nobody has attended a show yet' : `Nobody has attended a show in ${data.year} yet`}</p> : (
        <>
          <Podium entries={podium} viewerId={viewerId} />
          {rest.length > 0 && (
            <ol className="recap-board" aria-label="The rest of the leaderboard" start={rest[0].rank}>
              {rest.map((entry) => {
                const tied = board.filter((other) => other.rank === entry.rank).length > 1
                return (
                  <li key={entry.key} className="recap-board-row" data-you={entry.key === viewerId ? '' : undefined}>
                    <span className="recap-rank-pos">
                      <span aria-hidden="true">{tied ? `=${entry.rank}` : entry.rank}</span>
                      <span className="sr-only">{tied ? `Tied ${entry.rank}` : `Rank ${entry.rank}`}</span>
                    </span>
                    <Avatar name={entry.displayName} url={entry.avatarUrl} size={32} />
                    <span className="recap-rank-main">
                      <span className="recap-rank-name">
                        <MemberName member={entry} />
                        {entry.key === viewerId && <span className="recap-you">You</span>}
                      </span>
                      <span className="recap-rank-bar" aria-hidden="true"><span style={{ width: `${(entry.totalShows / max) * 100}%` }} /></span>
                    </span>
                    <span className="recap-rank-count">{plural(entry.totalShows, 'show')}</span>
                  </li>
                )
              })}
            </ol>
          )}
          {hasImported && (
            <p className="recap-footnote recap-imported-key">
              <History aria-hidden="true" />
              Imported history: attendance recorded under a name before accounts existed and not yet claimed. Listed by that name, never linked.
            </p>
          )}
        </>
      )}
    </section>
  )
}

function GroupLead({ label, art, round = false, note, children }: { label: string; art: ReactNode; round?: boolean; note: string; children: ReactNode }) {
  return (
    <div className="recap-moment" data-large="">
      <span className="recap-thumb" data-round={round ? '' : undefined} aria-hidden="true">{art}</span>
      <div>
        <p className="recap-label">{label}</p>
        <p className="recap-moment-value">{children}</p>
        <p className="recap-quiet">{note}</p>
      </div>
    </div>
  )
}

/** The biggest night and the artist seen most lead with their pictures; everything else is one compact row. */
function GroupHighlights({ data }: { data: AnyRecap }) {
  const group = data.community
  const lifetime = isLifetime(data)
  const tied = (n: number, noun: string) => (n > 0 ? ` · Tied with ${plural(n, noun)}` : '')
  const turnout = group.mostPeopleInOneShow
  const lead = leaders(group.artists.ranking)
  const artist = group.artists.mostSeen
  const facts: Array<{ label: string; value: ReactNode; note: string }> = []
  if (group.mostActive) {
    facts.push({ label: 'Most shows', value: <MemberName member={group.mostActive.member} />, note: `${plural(group.mostActive.count, 'show')}${tied(group.mostActive.tiedWith, 'other')}` })
  }
  if (group.venues.topVenue) {
    facts.push({ label: 'Top venue', value: <VenueName venue={group.venues.topVenue} />, note: `${plural(group.venues.topVenue.count, 'visit')}${tied(group.venues.topVenue.tiedWith, 'other')}` })
  }
  if (lifetime && data.community.years.length > 1 && data.community.busiestYear) {
    const { year, count, ties } = data.community.busiestYear
    facts.push({ label: 'Busiest year', value: year, note: `${plural(count, 'attendance')}${year === data.currentYear ? ' so far' : ''}${tied(ties.length, 'other year')}` })
  }
  if (lifetime && data.community.busiestMonth) {
    const month = data.community.busiestMonth
    facts.push({ label: 'Busiest month', value: monthName(month), note: `${plural(month.count, 'attendance')}${tied(month.ties.length, 'other month')}` })
  } else if (!lifetime && data.community.busiestMonth) {
    const month = data.community.busiestMonth
    facts.push({ label: 'Busiest month', value: month.month, note: `${plural(month.count, 'attendance')}${tied(month.tiedWith, 'other month')}` })
  }
  if (group.mostPopularDay) {
    facts.push({ label: 'Most popular night', value: group.mostPopularDay.day, note: `${plural(group.mostPopularDay.count, 'attendance')}${tied(group.mostPopularDay.tiedWith, 'other night')}` })
  }
  if (group.mostSolos) {
    facts.push({ label: 'Most solo shows', value: <MemberName member={group.mostSolos.member} />, note: `${plural(group.mostSolos.count, 'show')} as the only member going${tied(group.mostSolos.tiedWith, 'other')}` })
  }
  if (group.biggestStreak) {
    facts.push({ label: 'Longest monthly streak', value: <MemberName member={group.biggestStreak.member} />, note: `${plural(group.biggestStreak.streak, 'month')} in a row${tied(group.biggestStreak.tiedWith, 'other')}` })
  }
  if (group.mostDiverse) {
    facts.push({ label: 'Widest taste', value: <MemberName member={group.mostDiverse.member} />, note: `${group.mostDiverse.diversity.toFixed(1)} distinct artists per show${tied(group.mostDiverse.tiedWith, 'other')}` })
  }
  return (
    <section className="recap-block" aria-labelledby="recap-group-highlights">
      <SectionHead id="recap-group-highlights" title="Group highlights" />
      <div className="recap-moments">
        {turnout && (
          <GroupLead label="Biggest turnout" art={<RecapPoster show={turnout.show} size={54} />}
            note={`${plural(turnout.count, 'member')} going${tied(turnout.tiedWith, 'other show')}, ${showDate(turnout.show, lifetime)}`}>
            <ShowLink show={turnout.show} />
          </GroupLead>
        )}
        {artist && lead && (lead.once && lead.top.length > 1 ? (
          <GroupLead label="Artists" round art={<Mic />} note="Nobody twice, so nobody leads">{lead.top.length} artists, once each</GroupLead>
        ) : (
          <GroupLead label="Most seen artist" round art={<Thumb key={artist.imageUrl} src={artist.imageUrl} size={64} fallback={<Mic />} />}
            note={`${plural(artist.count, 'time seen', 'times seen')}${tied(artist.tiedWith, 'other')}`}>
            <ArtistName artist={artist} />
          </GroupLead>
        ))}
      </div>
      <ul className="recap-facts" data-count={facts.length} aria-label="More group highlights">
        {facts.map((fact) => (
          <li key={fact.label}>
            <div className="recap-fact">
              <span className="recap-label">{fact.label}</span>
              <span className="recap-fact-value">{fact.value}</span>
              <span className="recap-quiet">{fact.note}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * The trend chart's member choices, told apart where two of them share a name (FT-0027): by username, as on the Shows list's People filter
 * (FT-0029). Names that are already distinct get nothing added. Keyed by the chart's series key.
 */
export function trendDetails(keys: readonly string[], board: readonly LeaderboardEntry[]): Map<string, string> {
  const byKey = new Map(board.map((entry) => [entry.key, entry]))
  const members = keys.flatMap((key) => {
    const entry = byKey.get(key)
    return entry ? [{ key, identity: { userId: entry.userId, displayName: entry.displayName, username: entry.username, avatarUrl: null } }] : []
  })
  const details = sameNameDetails(members.map(({ identity }) => identity))
  return new Map(members.flatMap(({ key, identity }): Array<[string, string]> => {
    const detail = details.get(memberIdentityKey(identity))
    return detail ? [[key, detail]] : []
  }))
}

export function CommunityTab({ data, viewerId, onPickYear }: { data: AnyRecap; viewerId: string; onPickYear?: (year: number) => void }) {
  const group = data.community
  const lifetime = isLifetime(data)
  if (group.showsHeld === 0) {
    return (
      <div className="recap-tab">
        {lifetime ? (
          <EmptyState icon={CalendarDays} title="No shows yet" description="The group has no past shows to recap." />
        ) : (
          <EmptyState icon={CalendarDays} title={`No shows in ${data.year}${data.complete ? '' : ' yet'}`} description={`The group has no shows to recap for ${data.year}.`} />
        )}
      </div>
    )
  }
  const trendSeries = lifetime ? data.community.yearlyData : data.community.monthlyData
  const viewerInChart = trendSeries.some((series) => series.key === viewerId)
  const details = trendDetails(trendSeries.map((series) => series.key), data.community.leaderboard)
  const initial = [...trendSeries.slice(0, 4).map((series) => series.key), ...(viewerInChart ? [viewerId] : [])]
  const eyebrow = lifetime
    ? (data.community.years[0]?.year ? `The group, all time so far · since ${data.community.years[0].year}` : 'The group, all time so far')
    : `The group’s ${data.year}${data.complete ? '' : ' so far'}`
  return (
    <div className="recap-tab">
      <section className="recap-community-head" aria-labelledby="recap-community-title">
        <div>
          <p className="recap-eyebrow">{eyebrow}</p>
          <h2 id="recap-community-title" className="recap-community-title">
            {plural(group.attendances, 'attendance')} across {plural(group.showsHeld, 'show')}
          </h2>
          <p className="recap-head-note">Every member&apos;s attendance. Spending, tickets and private badges are never part of it.</p>
        </div>
        <dl className="recap-figures">
          <div><dt>Shows held</dt><dd>{group.showsHeld}</dd></div>
          <div><dt>Attendances</dt><dd>{group.attendances}</dd></div>
          <div><dt>Attendees</dt><dd>{group.attendees}</dd></div>
          <div><dt>Per attendee</dt><dd>{group.averagePerAttendee.toFixed(1)}</dd></div>
        </dl>
      </section>
      <Leaderboard data={data} viewerId={viewerId} />
      {lifetime ? (
        data.community.yearlyData.length > 0 && data.community.years.length > 1 && (
          <section className="recap-panel" aria-labelledby="recap-trend">
            <div className="recap-panel-head">
              <div>
                <h3 id="recap-trend" className="recap-panel-title">Yearly trend</h3>
                <p className="recap-panel-sub">Shows per year for the leading members; choose who to compare</p>
              </div>
            </div>
            <RecapYearTrend
              key="all"
              data={data.community.yearlyData.map((series) => ({ name: series.key, displayName: series.displayName, detail: details.get(series.key), counts: series.counts, color: series.color }))}
              years={data.community.years.map((entry) => entry.year)}
              initialSelected={initial}
              onPickYear={onPickYear ?? (() => {})}
            />
          </section>
        )
      ) : (
        data.community.monthlyData.length > 0 && (
          <section className="recap-panel" aria-labelledby="recap-trend">
            <div className="recap-panel-head">
              <div>
                <h3 id="recap-trend" className="recap-panel-title">Monthly trend</h3>
                <p className="recap-panel-sub">Shows per month for the leading members; choose who to compare</p>
              </div>
            </div>
            <RecapChart
              key={data.year}
              data={data.community.monthlyData.map((series) => ({ name: series.key, displayName: series.displayName, detail: details.get(series.key), monthlyCounts: series.monthlyCounts, color: series.color }))}
              year={data.year}
              monthsCovered={data.monthsCovered}
              initialSelected={initial}
            />
          </section>
        )
      )}
      <GroupHighlights data={data} />
      <div className="recap-pair">
        <ArtistRanking id="recap-group-artists" allTime={lifetime} heading="Group artists" ranking={group.artists.ranking} unit="times" />
        <VenueRanking id="recap-group-venues" allTime={lifetime} heading="Group venues" ranking={group.venues.ranking} />
      </div>
    </div>
  )
}
