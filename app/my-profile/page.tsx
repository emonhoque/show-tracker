'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ProfileShell } from '@/components/ProfileShell'
import { useToast } from '@/components/ui/toast'
import { DollarSign, ChevronDown, CalendarDays, History } from 'lucide-react'
import {
  type CostsSummary,
  type ShowWithCosts,
} from '@/lib/costs'
import { ShowCostsCard } from '@/components/CostsComponents'
import { Skeleton } from '@/components/ui/skeleton'
import { useIsClient } from '@/lib/hooks/browser-state'
import './my-shows.css'

interface Profile {
  display_name: string
  avatar_url: string | null
  is_admin: boolean
}

const fmtUSD = (value: number) =>
  '$' + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function MyShowsPage() {
  const mounted = useIsClient()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear())
  const [summary, setSummary] = useState<CostsSummary | null>(null)
  const [upcoming, setUpcoming] = useState<ShowWithCosts[]>([])
  const [past, setPast] = useState<ShowWithCosts[]>([])
  const [loading, setLoading] = useState(false)
  const [spendingOpen, setSpendingOpen] = useState(false)
  const scrollBarRef = useRef<HTMLDivElement>(null)

  const router = useRouter()
  const { showToast } = useToast()

  // Load the signed-in member's own profile (replaces the old localStorage
  // identity gate, P1-APP-10).
  useEffect(() => {
    let cancelled = false
    fetch('/api/profile')
      .then((res) => {
        if (res.status === 401) {
          router.push('/auth/login')
          return null
        }
        return res.ok ? res.json() : null
      })
      .then((data) => {
        if (!cancelled && data) setProfile(data)
      })
      .catch((err) => console.error('Failed to load profile:', err))
    return () => {
      cancelled = true
    }
  }, [router])

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      const [summaryRes, showsRes] = await Promise.all([
        fetch(`/api/costs/summary?year=${selectedYear}`),
        fetch(`/api/costs/shows?year=${selectedYear}`),
      ])

      if (summaryRes.ok) {
        const summaryData = await summaryRes.json()
        setSummary(summaryData)
      }

      if (showsRes.ok) {
        const data = await showsRes.json()
        setUpcoming(data.upcoming || [])
        setPast(data.past || [])
      }
    } catch (error) {
      console.error('Error fetching data:', error)
      showToast({ title: 'Error', description: 'Failed to load data', type: 'error' })
    } finally {
      setLoading(false)
    }
  }, [selectedYear, showToast])

  useEffect(() => {
    if (profile) {
      queueMicrotask(() => fetchData())
    }
  }, [selectedYear, profile, fetchData])

  const generateYearOptions = () => {
    const currentYear = new Date().getFullYear()
    const years = []
    for (let year = currentYear; year >= 2023; year--) {
      years.push(year)
    }
    return years
  }

  if (!mounted || !profile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-foreground mx-auto" />
          <p className="mt-2 text-muted-foreground">Loading...</p>
        </div>
      </div>
    )
  }

  return (
    <ProfileShell title="My Shows">
      <div className="my-shows-layout">
        {/* Year selector -- sits above the concert history it filters on desktop */}
        <div
          ref={scrollBarRef}
          className="my-shows-years"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {generateYearOptions().map((year) => (
            <button
              key={year}
              type="button"
              onClick={() => setSelectedYear(year)}
              className={`shrink-0 px-4 py-2 rounded-full text-sm font-medium transition-colors ${
                selectedYear === year
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:bg-muted/80'
              }`}
            >
              {year}
            </button>
          ))}
        </div>

        {/* Spending summary -- redesigned hierarchy (hero total, then
            secondary stats, highlights, category breakdown). On mobile this
            sits right under the year selector, not buried below the list;
            on desktop it's the 35% sidebar alongside concert history. */}
        {summary && summary.total_attended_shows > 0 && (
          <div className="my-shows-sidebar">
            <div className="spending-panel">
              <button
                onClick={() => setSpendingOpen(o => !o)}
                className="w-full lg:pointer-events-none"
              >
                <div className="spending-panel-header">
                  <span className="spending-panel-title">
                    <DollarSign className="w-4 h-4" />
                    {selectedYear} Spending
                  </span>
                  <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform duration-200 lg:hidden ${spendingOpen ? 'rotate-180' : ''}`} />
                </div>
              </button>

              <div className={`lg:block ${spendingOpen ? '' : 'hidden'}`}>
                <div>
                  <div className="spending-hero-value">{fmtUSD(summary.total_spend)}</div>
                  <div className="spending-hero-label">Total spend</div>
                </div>

                <div className="spending-stats-row">
                  <div>
                    <div className="spending-stat-label">Avg / show</div>
                    <div className="spending-stat-value">{fmtUSD(summary.average_per_show)}</div>
                  </div>
                  <div>
                    <div className="spending-stat-label">
                      {selectedYear < new Date().getFullYear() ? 'Attended' : 'Shows'}
                    </div>
                    <div className="spending-stat-value">{summary.total_attended_shows}</div>
                  </div>
                  <div>
                    <div className="spending-stat-label">Tracked</div>
                    <div className="spending-stat-value">
                      {summary.total_shows_with_costs}/{summary.total_attended_shows}
                    </div>
                  </div>
                </div>

                {(summary.most_expensive_show || summary.cheapest_show || summary.cost_per_artist !== null) && (
                  <div className="spending-highlights">
                    {summary.most_expensive_show && (
                      <div className="spending-highlight-row">
                        <span className="spending-highlight-label">Priciest</span>
                        <span className="spending-highlight-title">{summary.most_expensive_show.title}</span>
                        <span className="spending-highlight-value">{fmtUSD(summary.most_expensive_show.total)}</span>
                      </div>
                    )}
                    {summary.cheapest_show && (
                      <div className="spending-highlight-row">
                        <span className="spending-highlight-label">Cheapest</span>
                        <span className="spending-highlight-title">{summary.cheapest_show.title}</span>
                        <span className="spending-highlight-value">{fmtUSD(summary.cheapest_show.total)}</span>
                      </div>
                    )}
                    {summary.cost_per_artist !== null && (
                      <div className="spending-highlight-row">
                        <span className="spending-highlight-label">Per artist</span>
                        <span className="spending-highlight-value">{fmtUSD(summary.cost_per_artist)}</span>
                      </div>
                    )}
                  </div>
                )}

                {summary.spend_by_category.length > 0 && (
                  <div className="spending-categories">
                    <h4 className="text-sm font-semibold text-foreground mb-3">Spend by category</h4>
                    <div className="space-y-2">
                      {summary.spend_by_category.map(cat => {
                        const maxTotal = summary.spend_by_category[0]?.total || 1
                        const percentage = (cat.total / maxTotal) * 100
                        return (
                          <div key={cat.category} className="flex items-center gap-2">
                            <span className="text-base w-6 text-center">{cat.emoji}</span>
                            <span className="text-sm text-muted-foreground w-14 truncate">{cat.label}</span>
                            <div className="flex-1 h-5 bg-muted rounded-full overflow-hidden">
                              <div
                                className="h-full bg-primary/70 rounded-full transition-all duration-300"
                                style={{ width: `${Math.max(percentage, 2)}%` }}
                              />
                            </div>
                            <span className="text-sm font-medium text-foreground min-w-[64px] text-right">
                              {fmtUSD(cat.total)}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Concert history -- the primary area on desktop */}
        <div className="my-shows-shows">
          {loading ? (
            <div className="space-y-3" aria-hidden="true">
              <Skeleton className="h-20 rounded-lg" />
              <Skeleton className="h-20 rounded-lg" />
              <Skeleton className="h-20 rounded-lg" />
            </div>
          ) : upcoming.length === 0 && past.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center">
                <CalendarDays className="w-12 h-12 mx-auto text-muted-foreground/30 mb-4" />
                <h3 className="text-lg font-semibold text-foreground mb-2">No Shows Yet</h3>
                <p className="text-muted-foreground mb-4">
                  RSVP &quot;Going&quot; on Shows to see them here.
                </p>
                <Button onClick={() => router.push('/shows')}>
                  Go to Shows
                </Button>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* Upcoming Shows */}
              {upcoming.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <CalendarDays className="w-4 h-4 text-primary" />
                    <h2 className="text-lg font-semibold text-foreground">
                      Upcoming ({upcoming.length})
                    </h2>
                  </div>
                  {upcoming.map(show => (
                    <ShowCostsCard
                      key={show.id}
                      show={show}
                      isPast={false}
                      onCostsChanged={fetchData}
                    />
                  ))}
                </div>
              )}

              {/* Past Shows */}
              {past.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-muted-foreground" />
                    <h2 className="text-lg font-semibold text-foreground">
                      Past ({past.length})
                    </h2>
                  </div>
                  {past.map(show => (
                    <ShowCostsCard
                      key={show.id}
                      show={show}
                      isPast={true}
                      onCostsChanged={fetchData}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </ProfileShell>
  )
}
