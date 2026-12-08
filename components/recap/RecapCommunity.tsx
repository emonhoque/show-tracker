'use client'

// The Community tab of Recap (Phase 8 refinement): the group's figures, a podium for the leading ranks followed by the
// rest of the leaderboard, the monthly trend with member selection, group highlights and the group rankings. Counts
// only: spending, tickets and private badges are never part of it. Equal totals share a rank (competition ranking),
// so a tied podium step holds every member on that rank instead of inventing three distinct places.
import { Award, CalendarDays, Flame, History, MapPin, Mic, Moon, Music, Repeat, TrendingUp, User, Users } from 'lucide-react'
import { isLifetime, type AnyRecap, type LeaderboardEntry } from '@/lib/recap-stats'
import { RecapChart, RecapYearTrend } from '@/components/RecapChart'
import { ordinal } from '@/components/recap/stories'
import { Avatar } from '@/components/ui/avatar'
import { EmptyState } from '@/components/ui/state-panel'
import { ArtistNote, VenueNote } from './RecapPersonal'
import { ArtistRanking, VenueRanking } from './RecapRanking'
import { ArtistName, Highlight, HighlightGrid, MemberName, monthName, plural, SectionHead, ShowLink, VenueName } from './RecapParts'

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

function GroupHighlights({ data }: { data: AnyRecap }) {
  const group = data.community
  const lifetime = isLifetime(data)
  const tied = (n: number, noun: string) => (n > 0 ? ` · Tied with ${plural(n, noun)}` : '')
  return (
    <section className="recap-block" aria-labelledby="recap-group-highlights">
      <SectionHead id="recap-group-highlights" title="Group highlights" />
      <HighlightGrid label="Group highlights">
        {group.mostActive && (
          <Highlight icon={Award} label="Most shows" note={`${plural(group.mostActive.count, 'show')}${tied(group.mostActive.tiedWith, 'other')}`}>
            <MemberName member={group.mostActive.member} />
          </Highlight>
        )}
        {group.mostPeopleInOneShow && (
          <Highlight icon={Users} label="Biggest turnout"
            note={`${plural(group.mostPeopleInOneShow.count, 'member')} going${tied(group.mostPeopleInOneShow.tiedWith, 'other show')}`}>
            <ShowLink show={group.mostPeopleInOneShow.show} />
          </Highlight>
        )}
        {group.artists.mostSeen && (
          <Highlight icon={Mic} art={{ src: group.artists.mostSeen.imageUrl, round: true }} label="Most seen artist"
            note={`${plural(group.artists.mostSeen.count, 'time seen', 'times seen')}${tied(group.artists.mostSeen.tiedWith, 'other')}`}>
            <ArtistName artist={group.artists.mostSeen} />
          </Highlight>
        )}
        {group.venues.topVenue && (
          <Highlight icon={MapPin} art={{ src: group.venues.topVenue.imageUrl }} label="Top venue"
            note={`${plural(group.venues.topVenue.count, 'visit')}${tied(group.venues.topVenue.tiedWith, 'other')}`}>
            <VenueName venue={group.venues.topVenue} />
          </Highlight>
        )}
        {lifetime && data.community.years.length > 1 && data.community.busiestYear && (
          <Highlight icon={TrendingUp} label="Busiest year"
            note={`${plural(data.community.busiestYear.count, 'attendance')}${data.community.busiestYear.year === data.currentYear ? ' so far' : ''}${tied(data.community.busiestYear.ties.length, 'other year')}`}>
            {data.community.busiestYear.year}
          </Highlight>
        )}
        {lifetime ? (
          data.community.busiestMonth && (
            <Highlight icon={Flame} label="Busiest month"
              note={`${plural(data.community.busiestMonth.count, 'attendance')}${tied(data.community.busiestMonth.ties.length, 'other month')}`}>
              {monthName(data.community.busiestMonth)}
            </Highlight>
          )
        ) : (
          data.community.busiestMonth && (
            <Highlight icon={Flame} label="Busiest month"
              note={`${plural(data.community.busiestMonth.count, 'attendance')}${tied(data.community.busiestMonth.tiedWith, 'other month')}`}>
              {data.community.busiestMonth.month}
            </Highlight>
          )
        )}
        {group.mostPopularDay && (
          <Highlight icon={Moon} label="Most popular night" note={`${plural(group.mostPopularDay.count, 'attendance')}${tied(group.mostPopularDay.tiedWith, 'other night')}`}>
            {group.mostPopularDay.day}
          </Highlight>
        )}
        {group.mostSolos && (
          <Highlight icon={User} label="Most solo shows" note={`${plural(group.mostSolos.count, 'show')} as the only member going${tied(group.mostSolos.tiedWith, 'other')}`}>
            <MemberName member={group.mostSolos.member} />
          </Highlight>
        )}
        {group.biggestStreak && (
          <Highlight icon={Repeat} label="Longest monthly streak" note={`${plural(group.biggestStreak.streak, 'month')} in a row${tied(group.biggestStreak.tiedWith, 'other')}`}>
            <MemberName member={group.biggestStreak.member} />
          </Highlight>
        )}
        {group.mostDiverse && (
          <Highlight icon={Music} label="Widest taste" note={`${group.mostDiverse.diversity.toFixed(1)} distinct artists per show${tied(group.mostDiverse.tiedWith, 'other')}`}>
            <MemberName member={group.mostDiverse.member} />
          </Highlight>
        )}
      </HighlightGrid>
    </section>
  )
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
              data={data.community.yearlyData.map((series) => ({ name: series.key, displayName: series.displayName, counts: series.counts, color: series.color }))}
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
              data={data.community.monthlyData.map((series) => ({ name: series.key, displayName: series.displayName, monthlyCounts: series.monthlyCounts, color: series.color }))}
              year={data.year}
              monthsCovered={data.monthsCovered}
              initialSelected={initial}
            />
          </section>
        )
      )}
      <GroupHighlights data={data} />
      <div className="recap-pair">
        <ArtistRanking id="recap-group-artists" ranked allTime={lifetime} heading="Group artists" ranking={group.artists.ranking}
          unit={(count) => plural(count, 'time seen', 'times seen')} note={<ArtistNote ranked stats={group.artists} />} />
        <VenueRanking id="recap-group-venues" ranked allTime={lifetime} heading="Group venues" ranking={group.venues.ranking}
          unit={(count) => plural(count, 'visit')} note={<VenueNote stats={group.venues} />} />
      </div>
    </div>
  )
}
