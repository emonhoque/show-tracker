'use client'

import { showYear } from '@/lib/show-calendar'
import { useState, useEffect, useCallback, useMemo, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import Image from 'next/image'
import Link from 'next/link'
import { artistPath, memberPath, venuePath } from '@/lib/entities'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { ProfileShell } from '@/components/ProfileShell'
import { CalendarDays, Copy, Check, Play, Trophy } from 'lucide-react'
import { RecapChart } from '@/components/RecapChart'
import { RecapData } from '@/app/api/recap/route'
import { RecapStoryPlayer, type RecapData as StoryRecapData } from '@/components/recap/stories'
import { Skeleton } from '@/components/ui/skeleton'
import { useIsClient } from '@/lib/hooks/browser-state'
import { Spinner } from '@/components/ui/spinner'
import { YearSelector } from '@/components/ui/year-selector'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import './recap.css'

interface Profile {
  id: string
  display_name: string
}

function getOrdinal(num: number) {
  const j = num % 10
  const k = num % 100
  if (j === 1 && k !== 11) return num + 'st'
  if (j === 2 && k !== 12) return num + 'nd'
  if (j === 3 && k !== 13) return num + 'rd'
  return num + 'th'
}

type ArtistCount = { artist: string; count: number; image_url?: string | null; artist_id?: string }

/** One statistic: label, value, and a supporting note. Wraps rather than truncates. */
function Stat({
  label,
  value,
  note,
  text = false,
  children,
}: {
  label: string
  value: ReactNode
  note?: ReactNode
  text?: boolean
  children?: ReactNode
}) {
  return (
    <div className="recap-stat">
      <dt className="recap-stat-label">{label}</dt>
      <dd className={`recap-stat-value ${text ? 'recap-stat-value-text' : ''}`}>{value}</dd>
      {note && <dd className="recap-stat-note">{note}</dd>}
      {children}
    </div>
  )
}

/** Ranked artist list used by every artist tab (personal and group). */
function ArtistList({
  title,
  artists,
  unit,
  emptyText,
}: {
  title: string
  artists: ArtistCount[]
  unit: (count: number) => string
  emptyText: string
}) {
  if (artists.length === 0) {
    return <p className="recap-empty">{emptyText}</p>
  }
  return (
    <div className="recap-artists">
      <h4>{title}</h4>
      <ol>
        {artists.slice(0, 8).map((artist, index) => (
          <li key={artist.artist} className="recap-artist">
            <span className="recap-artist-rank">{index + 1}</span>
            {artist.image_url && (
              <Image
                src={artist.image_url}
                alt=""
                width={32}
                height={32}
                className="recap-artist-image"
              />
            )}
            <span className="recap-artist-name">
              {artist.artist_id
                ? <Link href={artistPath(artist.artist_id)} className="member-identity-link">{artist.artist}</Link>
                : artist.artist}
            </span>
            <span className="recap-artist-count">{unit(artist.count)}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** All / Headliners / Support / Local tabs over one artist dataset. */
function ArtistTabs({
  heading,
  prefix,
  all,
  byPosition,
  unit,
}: {
  heading: string
  prefix: string
  all: ArtistCount[]
  byPosition: { Headliner: ArtistCount[]; Support: ArtistCount[]; Local: ArtistCount[] }
  unit: (count: number) => string
}) {
  return (
    <section className="recap-panel">
      <h3 className="recap-panel-title">{heading}</h3>
      <Tabs defaultValue="all" className="w-full">
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="all">All</TabsTrigger>
          <TabsTrigger value="headliner">Headliners</TabsTrigger>
          <TabsTrigger value="support">Support</TabsTrigger>
          <TabsTrigger value="local">Local</TabsTrigger>
        </TabsList>
        <TabsContent value="all">
          <ArtistList title={`${prefix} Top Artists`} artists={all} unit={unit} emptyText="No artists seen this year" />
        </TabsContent>
        <TabsContent value="headliner">
          <ArtistList title={`${prefix} Top Headliners`} artists={byPosition.Headliner} unit={unit} emptyText="No headliners seen this year" />
        </TabsContent>
        <TabsContent value="support">
          <ArtistList title={`${prefix} Top Support Acts`} artists={byPosition.Support} unit={unit} emptyText="No support acts seen this year" />
        </TabsContent>
        <TabsContent value="local">
          <ArtistList title={`${prefix} Top Local Acts`} artists={byPosition.Local} unit={unit} emptyText="No local acts seen this year" />
        </TabsContent>
      </Tabs>
    </section>
  )
}

export default function RecapPage() {
  const mounted = useIsClient()
  const { profile, loadFailed: profileFailed, retry: retryProfile } = useOwnProfile<Profile>()
  const [selectedYear, setSelectedYear] = useState(() => showYear(new Date()))
  const [recapData, setRecapData] = useState<RecapData | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [copySuccess, setCopySuccess] = useState(false)
  const [showStoryPlayer, setShowStoryPlayer] = useState(false)

  const router = useRouter()

  const fetchRecapData = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const response = await fetch(`/api/recap?year=${selectedYear}`)
      if (!response.ok) throw new Error('Failed to fetch recap data')
      setRecapData(await response.json())
    } catch (error) {
      // Never leave the previous year's numbers under the new year's heading.
      console.error('Error fetching recap data:', error)
      setRecapData(null)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [selectedYear])

  // Load the signed-in member's own profile (replaces the old localStorage
  // identity gate, P1-APP-10).
  // Fetch recap data when year changes
  useEffect(() => {
    if (profile) {
      queueMicrotask(() => fetchRecapData())
    }
  }, [selectedYear, profile, fetchRecapData])

  const handleCopySummary = async () => {
    if (!recapData || !profile) return

    const userIndex = recapData.leaderboard.findIndex(user => user.name === profile.id)
    const position = userIndex + 1
    const totalUsers = recapData.leaderboard.length
    
    const avgPerMonth = (recapData.personalSummary.totalShows / 12).toFixed(1)
    
    let summaryText = `My ${selectedYear} concert recap:\n\n`
    summaryText += `🎵 I went to ${recapData.personalSummary.totalShows} shows (avg ${avgPerMonth}/month)\n`
    
    if (recapData.personalSummary.busiestMonthName) {
      summaryText += `📅 Busiest month: ${recapData.personalSummary.busiestMonthName}\n`
    }
    
    if (recapData.personalSummary.topVenue) {
      summaryText += `🏟️ Top venue: ${recapData.personalSummary.topVenue}\n`
    }
    
    summaryText += `🏆 Ranked ${getOrdinal(position)} out of ${totalUsers} attendees`
    
    try {
      await navigator.clipboard.writeText(summaryText)
      setCopySuccess(true)
      setTimeout(() => setCopySuccess(false), 2000)
    } catch (error) {
      console.error('Failed to copy text:', error)
    }
  }

  const generateYearOptions = () => {
    const currentYear = showYear(new Date())
    const years = []
    for (let year = currentYear; year >= 2023; year--) {
      years.push(year)
    }
    return years
  }

  // Transform API RecapData to Story RecapData format
  const storyRecapData: StoryRecapData | null = useMemo(() => {
    if (!recapData || !profile) return null

    const userIndex = recapData.leaderboard.findIndex(user => user.name === profile.id)
    const position = userIndex + 1
    const totalUsers = recapData.leaderboard.length

    // Build monthCounts from monthlyData if available
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    const userMonthlyData = recapData.monthlyData.find(d => d.name === profile.id)
    const monthCounts: Record<string, number> = {}
    if (userMonthlyData) {
      monthNames.forEach((month, index) => {
        monthCounts[month] = userMonthlyData.monthlyCounts[index] || 0
      })
    }

    // Transform top artists if available
    const topArtists = recapData.stats?.personalTopArtists?.map(artist => ({
      name: artist.artist,
      shows: artist.count,
      isHeadliner: false,
      imageUrl: artist.image_url,
    }))

    return {
      year: selectedYear,
      totalShows: recapData.personalSummary.totalShows,
      avgPerMonth: recapData.personalSummary.totalShows / 12,
      busiestMonth: recapData.personalSummary.busiestMonthName || '',
      busiestMonthCount: recapData.stats?.personalBusiestMonth?.count,
      topVenue: recapData.personalSummary.topVenue || '',
      topVenueCount: recapData.stats?.personalTopVenue?.count,
      rank: totalUsers > 0 ? { position, total: totalUsers } : undefined,
      monthCounts: Object.keys(monthCounts).length > 0 ? monthCounts : undefined,
      topArtists: topArtists && topArtists.length > 0 ? topArtists : undefined,
      userName: profile.display_name,
      leaderboard: recapData.leaderboard,
    }
  }, [recapData, profile, selectedYear])

  // Show loading state until component is mounted and the profile has loaded
  if (profileFailed) return <ProfileLoadError onRetry={retryProfile} />

  if (!mounted || !profile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <Spinner size="lg" className="mx-auto" />
          <p className="mt-2 text-muted-foreground">Loading...</p>
        </div>
      </div>
    )
  }

  const personalTotal = recapData?.personalSummary.totalShows ?? 0
  const leaderboardIndex = recapData ? recapData.leaderboard.findIndex(user => user.name === profile.id) : -1
  const maxLeaderboardShows = recapData ? Math.max(1, ...recapData.leaderboard.map(u => u.totalShows)) : 1
  const timesSeen = (count: number) => `${count} ${count !== 1 ? 'times seen' : 'time seen'}`
  const showCount = (count: number) => `${count} show${count !== 1 ? 's' : ''}`

  return (
    <>
      <ProfileShell title="Recap">
        <div className="recap-layout">
          {/* Year Selector */}
          <div className="recap-years">
            <YearSelector years={generateYearOptions()} value={selectedYear} onValueChange={setSelectedYear} />
          </div>

          {loading ? (
            <div className="recap-layout" aria-hidden="true">
              <Skeleton className="h-40 rounded-card" />
              <Skeleton className="h-64 rounded-card" />
            </div>
          ) : loadError ? (
            <ErrorState title="Your recap could not be loaded" description="Check your connection and try again." onRetry={() => void fetchRecapData()} />
          ) : recapData ? (
            <>
              {/* Personal summary */}
              <section className="recap-hero" aria-label={`Your ${selectedYear} recap`}>
                <div className="recap-hero-main">
                  <p className="recap-eyebrow">Your {selectedYear} recap</p>
                  <h2 className="recap-hero-title">
                    You went to {personalTotal} show{personalTotal !== 1 ? 's' : ''} in {selectedYear}.
                  </h2>
                  <p className="recap-hero-note">Your year in review from January through December.</p>

                  <div className="recap-actions">
                    {storyRecapData && personalTotal > 0 && (
                      <Button onClick={() => setShowStoryPlayer(true)}>
                        <Play aria-hidden="true" />
                        Play Story
                      </Button>
                    )}
                    <Button variant="outline" onClick={handleCopySummary}>
                      {copySuccess ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                      {copySuccess ? 'Copied!' : 'Copy Summary'}
                    </Button>
                  </div>

                  {personalTotal > 0 && (
                    <p className="recap-rank">
                      <Trophy aria-hidden="true" />
                      You&apos;re ranked {getOrdinal(leaderboardIndex + 1)} out of {recapData.leaderboard.length} attendees!
                    </p>
                  )}
                </div>

                {personalTotal > 0 && (
                  <dl className="recap-hero-stats">
                    <Stat label="Total Shows" value={personalTotal} />
                    <Stat label="Avg per Month" value={(personalTotal / 12).toFixed(1)} />
                    <Stat label="Busiest Month" value={recapData.personalSummary.busiestMonthName || 'N/A'} text />
                    <Stat label="Top Venue" value={recapData.personalSummary.topVenue || 'N/A'} text />
                  </dl>
                )}
              </section>

              {/* Leaderboard + monthly trend */}
              <div className="recap-split">
                <section className="recap-panel">
                  <h3 className="recap-panel-title">Leaderboard</h3>
                  {recapData.leaderboard.length > 0 ? (
                    <>
                      <ol className="recap-leaderboard">
                        {recapData.leaderboard.map((user, index) => (
                          <li
                            key={user.name}
                            className={`recap-leader ${user.name === profile.id ? 'recap-leader-you' : ''}`}
                          >
                            <span className="recap-leader-rank">{index + 1}</span>
                            <span className="recap-leader-name">
                              {user.userId
                                ? <Link href={memberPath({ userId: user.userId, username: user.username })} className="member-identity-link">{user.displayName}</Link>
                                : user.displayName}
                            </span>
                            <span className="recap-leader-count">{showCount(user.totalShows)}</span>
                            <span className="recap-leader-bar" aria-hidden="true">
                              <span style={{ width: `${(user.totalShows / maxLeaderboardShows) * 100}%` }} />
                            </span>
                          </li>
                        ))}
                      </ol>
                      <p className="recap-footnote">Totals exclude Maybe and Not going</p>
                    </>
                  ) : (
                    <p className="recap-empty">No shows attended in {selectedYear}</p>
                  )}
                </section>

                {recapData.monthlyData.length > 0 && (
                  <section className="recap-panel recap-panel-chart">
                    <h3 className="recap-panel-title">Monthly trend</h3>
                    <RecapChart data={recapData.monthlyData} year={selectedYear} />
                  </section>
                )}
              </div>

              {recapData.stats && (
                <>
                  {/* Your stats */}
                  <section className="recap-section" aria-labelledby="recap-your-stats">
                    <h3 id="recap-your-stats" className="recap-section-title">Your stats</h3>
                    <dl className="recap-stat-grid">
                      <Stat label="Your Total Shows" value={recapData.stats.personalTotalShows} note="Shows you attended" />
                      <Stat label="Your Solo Shows" value={recapData.stats.personalSolos} note="Times you went alone" />
                      <Stat label="Your First Show" value={recapData.stats.personalFirstShow?.title || 'N/A'} note={recapData.stats.personalFirstShow?.date || 'N/A'} text />
                      <Stat label="Your Last Show" value={recapData.stats.personalLastShow?.title || 'N/A'} note={recapData.stats.personalLastShow?.date || 'N/A'} text />
                      <Stat
                        label="Your Longest Gap"
                        value={`${recapData.stats.personalLongestGap?.days || 0} days`}
                        note={`${recapData.stats.personalLongestGap?.startDate || 'N/A'} → ${recapData.stats.personalLongestGap?.endDate || 'N/A'}`}
                      />
                      <Stat label="Your Busiest Month" value={recapData.stats.personalBusiestMonth?.month || 'N/A'} note={`${recapData.stats.personalBusiestMonth?.count || 0} shows`} />
                      <Stat label="Most Common Day" value={recapData.stats.personalMostCommonDay?.day || 'N/A'} note={`${recapData.stats.personalMostCommonDay?.count || 0} shows`} text />
                      <Stat label="Your Top Venue" value={recapData.stats.personalTopVenue?.venue_id
                        ? <Link href={venuePath(recapData.stats.personalTopVenue.venue_id)} className="member-identity-link">{recapData.stats.personalTopVenue.venue}</Link>
                        : recapData.stats.personalTopVenue?.venue || 'N/A'} note={`${recapData.stats.personalTopVenue?.count || 0} visits`} text />
                      <Stat label="Your Back-to-Back Nights" value={recapData.stats.personalBackToBackNights?.count || 0} note="Consecutive day shows">
                        {recapData.stats.personalBackToBackNights?.examples && recapData.stats.personalBackToBackNights.examples.length > 0 && (
                          <dd className="recap-stat-note">
                            {recapData.stats.personalBackToBackNights.examples.slice(0, 2).map((example, index) => (
                              <span key={index} className="block">{example.dates.join(', ')}</span>
                            ))}
                          </dd>
                        )}
                      </Stat>
                      <Stat label="Artist Diversity" value={recapData.stats.personalUniqueArtists} note="Unique artists seen" />
                      <Stat label="Most Seen Artist" value={recapData.stats.personalMostSeenArtist?.artist || 'N/A'} note={`${recapData.stats.personalMostSeenArtist?.count || 0} times`} text />
                    </dl>
                  </section>

                  {/* Group stats */}
                  <section className="recap-section" aria-labelledby="recap-group-stats">
                    <h3 id="recap-group-stats" className="recap-section-title">Group stats</h3>
                    <dl className="recap-stat-grid">
                      <Stat label="Total Shows" value={recapData.stats.totalShows} note="Across all attendees" />
                      <Stat label="Group Total" value={recapData.stats.groupTotal} note="Total shows attended" />
                      <Stat label="Average per Person" value={recapData.stats.averageShowsPerPerson.toFixed(1)} note="Shows per person" />
                      <Stat label="Group Busiest Month" value={recapData.stats.groupBusiestMonth?.month || 'N/A'} note={`${recapData.stats.groupBusiestMonth?.count || 0} shows`} />
                      <Stat label="Group Top Venue" value={recapData.stats.groupTopVenue?.venue_id
                        ? <Link href={venuePath(recapData.stats.groupTopVenue.venue_id)} className="member-identity-link">{recapData.stats.groupTopVenue.venue}</Link>
                        : recapData.stats.groupTopVenue?.venue || 'N/A'} note={`${recapData.stats.groupTopVenue?.count || 0} visits`} text />
                      <Stat label="Most Popular Day" value={recapData.stats.mostPopularDay?.day || 'N/A'} note={`${recapData.stats.mostPopularDay?.count || 0} total attendance`} text />
                      <Stat label="Most People in One Show" value={`${recapData.stats.mostPeopleInOneShow?.count || 0} people`} note={`${recapData.stats.mostPeopleInOneShow?.showTitle || 'N/A'} · ${recapData.stats.mostPeopleInOneShow?.date || 'N/A'}`} text />
                      <Stat label="Most Solos" value={recapData.stats.mostSolos?.name ? recapData.stats.mostSolos.name : 'N/A'} note={`${recapData.stats.mostSolos?.count || 0} solo shows`} text />
                      <Stat label="Most Active User" value={recapData.stats.mostActiveUser?.name ? recapData.stats.mostActiveUser.name : 'N/A'} note={`${recapData.stats.mostActiveUser?.count || 0} shows`} text />
                      <Stat label="Biggest Streak" value={recapData.stats.biggestStreak?.user ? recapData.stats.biggestStreak.user : 'N/A'} note={`${recapData.stats.biggestStreak?.streak || 0} months in a row`} text />
                      <Stat label="Group Most Seen Artist" value={recapData.stats.groupMostSeenArtist?.artist || 'N/A'} note={`${recapData.stats.groupMostSeenArtist?.count || 0} ${recapData.stats.groupMostSeenArtist?.count !== 1 ? 'times seen' : 'time seen'}`} text />
                    </dl>
                  </section>

                  {/* Artist stats: yours beside the group's on desktop */}
                  <div className="recap-split">
                    <ArtistTabs
                      heading="Your artist stats"
                      prefix="Your"
                      all={recapData.stats.personalTopArtists}
                      byPosition={recapData.stats.personalTopArtistsByPosition}
                      unit={showCount}
                    />
                    <ArtistTabs
                      heading="Group artist stats"
                      prefix="Group"
                      all={recapData.stats.groupTopArtists}
                      byPosition={recapData.stats.groupTopArtistsByPosition}
                      unit={timesSeen}
                    />
                  </div>
                </>
              )}
            </>
          ) : (
            <EmptyState
              icon={CalendarDays}
              title="No data available"
              description={`There are no shows to recap for ${selectedYear}.`}
              actionLabel="Add a show"
              onAction={() => router.push('/shows')}
            />
          )}
        </div>
      </ProfileShell>

      {/* Story Player Modal */}
      {showStoryPlayer && storyRecapData && (
        <RecapStoryPlayer
          recap={storyRecapData}
          onClose={() => setShowStoryPlayer(false)}
        />
      )}
    </>
  )
}
