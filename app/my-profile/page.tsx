'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { ProfileShell } from '@/components/ProfileShell'
import { useToast } from '@/components/ui/toast'
import { DollarSign, ChevronDown, CalendarDays, History } from 'lucide-react'
import {
  type CostsSummary,
  type ShowWithCosts,
} from '@/lib/costs'
import { ShowCostsCard } from '@/components/CostsComponents'
import {
  FinancialPrivacyProvider,
  PrivacyToggle,
  PrivateBarFill,
  PrivateValue,
} from '@/components/FinancialPrivacy'
import { Skeleton } from '@/components/ui/skeleton'
import { YearSelector } from '@/components/ui/year-selector'
import { CostCategoryIcon } from '@/components/CategoryIcon'
import { EmptyState } from '@/components/ui/state-panel'
import { useIsClient } from '@/lib/hooks/browser-state'
import { Spinner } from '@/components/ui/spinner'
import './my-shows.css'

interface Profile {
  display_name: string
  avatar_url: string | null
  is_admin: boolean
}

const fmtUSD = (value: number) =>
  '$' + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function MyShowsPage() {
  // Spending is concealed by default on every visit; the provider's state
  // is created fresh with the page and never persisted.
  return (
    <FinancialPrivacyProvider>
      <MyShowsContent />
    </FinancialPrivacyProvider>
  )
}

function MyShowsContent() {
  const mounted = useIsClient()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear())
  const [summary, setSummary] = useState<CostsSummary | null>(null)
  const [upcoming, setUpcoming] = useState<ShowWithCosts[]>([])
  const [past, setPast] = useState<ShowWithCosts[]>([])
  const [loading, setLoading] = useState(false)
  const [spendingOpen, setSpendingOpen] = useState(false)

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
          <Spinner size="lg" className="mx-auto" />
          <p className="mt-2 text-muted-foreground">Loading...</p>
        </div>
      </div>
    )
  }

  return (
    <ProfileShell title="My Shows">
      <div className="my-shows-layout">
        {/* Year selector -- sits above the concert history it filters on desktop */}
        <div className="my-shows-years">
          <YearSelector years={generateYearOptions()} value={selectedYear} onValueChange={setSelectedYear} />
        </div>

        {/* Spending summary -- redesigned hierarchy (hero total, then
            secondary stats, highlights, category breakdown). On mobile this
            sits right under the year selector, not buried below the list;
            on desktop it's the 35% sidebar alongside concert history. */}
        {summary && summary.total_attended_shows > 0 && (
          <div className="my-shows-sidebar">
            <div className="spending-panel">
              <div className="spending-panel-header">
                {/* Under lg the title doubles as the collapse control; from lg
                    the summary is always open, so it is a plain heading. */}
                <button
                  type="button"
                  onClick={() => setSpendingOpen(o => !o)}
                  aria-expanded={spendingOpen}
                  aria-controls="spending-panel-body"
                  className="spending-panel-collapse"
                >
                  <span className="spending-panel-title">
                    <DollarSign aria-hidden="true" className="w-4 h-4" />
                    {selectedYear} Spending
                  </span>
                  <ChevronDown aria-hidden="true" className={`w-4 h-4 text-muted-foreground transition-transform duration-200 ${spendingOpen ? 'rotate-180' : ''}`} />
                </button>
                <h3 className="spending-panel-title spending-panel-heading">
                  <DollarSign aria-hidden="true" className="w-4 h-4" />
                  {selectedYear} Spending
                </h3>
                <PrivacyToggle subject="spending amounts" />
              </div>

              <div id="spending-panel-body" className={`spending-panel-body lg:flex ${spendingOpen ? 'flex' : 'hidden'}`}>
                <div>
                  <div className="spending-hero-value">
                    <PrivateValue size="hero">{fmtUSD(summary.total_spend)}</PrivateValue>
                  </div>
                  <div className="spending-hero-label">Total spend</div>
                </div>

                <div className="spending-stats-row">
                  <div>
                    <div className="spending-stat-label">Avg / show</div>
                    <div className="spending-stat-value">
                      <PrivateValue>{fmtUSD(summary.average_per_show)}</PrivateValue>
                    </div>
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
                        <span className="spending-highlight-title">
                          <PrivateValue size="text">{summary.most_expensive_show.title}</PrivateValue>
                        </span>
                        <span className="spending-highlight-value">
                          <PrivateValue size="sm">{fmtUSD(summary.most_expensive_show.total)}</PrivateValue>
                        </span>
                      </div>
                    )}
                    {summary.cheapest_show && (
                      <div className="spending-highlight-row">
                        <span className="spending-highlight-label">Cheapest</span>
                        <span className="spending-highlight-title">
                          <PrivateValue size="text">{summary.cheapest_show.title}</PrivateValue>
                        </span>
                        <span className="spending-highlight-value">
                          <PrivateValue size="sm">{fmtUSD(summary.cheapest_show.total)}</PrivateValue>
                        </span>
                      </div>
                    )}
                    {summary.cost_per_artist !== null && (
                      <div className="spending-highlight-row">
                        <span className="spending-highlight-label">Per artist</span>
                        <span className="spending-highlight-value">
                          <PrivateValue size="sm">{fmtUSD(summary.cost_per_artist)}</PrivateValue>
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {summary.spend_by_category.length > 0 && (
                  <div className="spending-categories">
                    <h4 className="mb-3 text-sm font-semibold text-foreground">Spend by category</h4>
                    <ul className="spending-category-list">
                      {summary.spend_by_category.map(cat => {
                        const maxTotal = summary.spend_by_category[0]?.total || 1
                        const percentage = (cat.total / maxTotal) * 100
                        return (
                          <li key={cat.category} className="spending-category-row">
                            <CostCategoryIcon category={cat.category} className="size-4 shrink-0 text-muted-foreground" />
                            <span className="spending-category-name">{cat.label}</span>
                            <span className="spending-category-amount">
                              <PrivateValue size="sm">{fmtUSD(cat.total)}</PrivateValue>
                            </span>
                            <div className="spending-category-track">
                              <PrivateBarFill
                                percent={Math.max(percentage, 2)}
                                className="h-full rounded-full bg-primary/70 transition-all duration-300"
                              />
                            </div>
                          </li>
                        )
                      })}
                    </ul>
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
              <Skeleton className="h-20 rounded-card" />
              <Skeleton className="h-20 rounded-card" />
              <Skeleton className="h-20 rounded-card" />
            </div>
          ) : upcoming.length === 0 && past.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="No Shows Yet"
              description="RSVP &quot;Going&quot; on Shows to see them here."
              actionLabel="Go to Shows"
              onAction={() => router.push('/shows')}
            />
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
