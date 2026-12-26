'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, DollarSign } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { FinancialPrivacyProvider, PrivateValue } from '@/components/FinancialPrivacy'
import Link from '@/components/PressLink'
import { ProfileShell } from '@/components/ProfileShell'
import { SpendingShowRow } from '@/components/spending/SpendingShowRow'
import { SpendingSummary } from '@/components/spending/SpendingSummary'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { YearSelector } from '@/components/ui/year-selector'
import { hasShowStarted } from '@/lib/attendance'
import { formatMinorUnits, yearHistoryUrl, type CostsSummary, type FestivalWithCosts, type ShowWithCosts } from '@/lib/costs'
import { useProfileOverview, yearsToOffer } from '@/lib/hooks/use-profile-overview'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { answerKeeper, keptAnswer, useFirstAnswer, useOpensDrawn } from '@/lib/page-answers'
import { PageMemoryContext, useRememberedIn } from '@/lib/page-memory'
import { showYear, appYear } from '@/lib/show-calendar'
import { seriesPath } from '@/lib/show-share'
import '@/components/detail/detail.css'

type Period = number | 'all'
interface YearAnswer { summary: CostsSummary; upcoming: ShowWithCosts[]; past: ShowWithCosts[]; festivals: FestivalWithCosts[] }
/** One answer, kept with the period it is for, so its figures never stand under another year. */
interface Year extends YearAnswer { period: Period }
const NONE: never[] = []
const yearOf = (period: Period, data: Partial<YearAnswer>): Year => ({ period, summary: data.summary!, upcoming: data.upcoming ?? NONE, past: data.past ?? NONE, festivals: data.festivals ?? NONE })

/**
 * What the member's concerts cost them (FT-0385), a page of its own in Profile, for them alone. The figures are the ones My Shows had
 * (lib/costs.ts). Under them stand exactly the records they count: every show of the period with an expense, whatever the member answered,
 * and each festival with an expense for the whole of it, once. Shows without an expense follow, so one can be added.
 */
export default function SpendingPage() {
  // Amounts are concealed on every visit unless the member chose otherwise; nothing about that is kept.
  return <FinancialPrivacyProvider followPreference><Spending /></FinancialPrivacyProvider>
}

function Spending() {
  const drawn = useOpensDrawn()
  const router = useRouter()
  const memory = useReturnMemory('spending')
  const [period, setPeriod] = useRememberedIn<Period>(memory, 'year', () => appYear(new Date()))
  const [othersOpen, setOthersOpen] = useRememberedIn(memory, 'others', false)
  const first = useFirstAnswer<YearAnswer>(yearHistoryUrl(period))
  const [year, setYear] = useState<Year | null>(() => first && yearOf(period, first.data))
  const [failed, setFailed] = useState(false)
  const { figures, loading: figuresLoading } = useProfileOverview(false)

  // Only the newest request counts: another year chosen meanwhile, or another save, takes its place. A quiet one (after an expense is
  // saved) leaves what is on the page, so the opened row, the focus and the place stay.
  const request = useRef<AbortController | null>(null)
  const wanted = useRef<Period | null>(null)
  const load = useCallback(async (quiet = false) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    if (!quiet) setFailed(false)
    try {
      const keep = answerKeeper(yearHistoryUrl(period))
      const response = await fetch(yearHistoryUrl(period), { signal: controller.signal })
      const data = response.ok ? await response.json() as Partial<YearAnswer> : null
      if (controller.signal.aborted) return
      if (!data?.summary) throw new Error('Could not load your spending')
      const changed = keep(data)
      setYear((shown) => (shown?.period === period && !changed ? shown : yearOf(period, data)))
    } catch (error) {
      if (controller.signal.aborted) return
      console.error('Error fetching spending:', error)
      // The saved expense is already on its row; only the totals around it wait for the next load.
      if (!quiet) setFailed(true)
    }
  }, [period])

  const given = first?.current === true
  useEffect(() => {
    let active = true
    wanted.current = period
    queueMicrotask(() => {
      if (!active || given) return
      const kept = keptAnswer<YearAnswer>(yearHistoryUrl(period))
      if (kept) setYear((shown) => (shown?.period === period ? shown : yearOf(period, kept)))
      void load(kept !== null)
    })
    return () => {
      active = false
      wanted.current = null
      request.current?.abort()
    }
  }, [period, load, given])
  // A row may still be saving when the member chooses another year or leaves: it then asks for nothing.
  const reloadQuietly = useCallback(() => { if (wanted.current === period) void load(true) }, [period, load])

  const current = year?.period === period ? year : null
  useReturnedScroll(memory, drawn && current !== null)
  const festivals = current?.festivals ?? NONE
  const festivalOf = useMemo(() => new Map(festivals.flatMap((festival) => festival.show_ids.map((id) => [id, festival] as const))), [festivals])
  // The answer also lists what is ahead in other years. A show belongs to its own year here, as in the figures.
  const { paid, others } = useMemo(() => {
    const shows = [...[...(current?.upcoming ?? NONE)].reverse(), ...(current?.past ?? NONE)]
    const mine = shows.filter((show) => period === 'all' || showYear(show.date_time, show.venue_time_zone) === period)
    return {
      paid: mine.filter((show) => show.costs.length > 0),
      others: mine.filter((show) => show.costs.length === 0),
    }
  }, [current, period])
  // Every answer lists all that is ahead, so a later year with an expense keeps its chip while another year loads or cannot be read.
  const latest = useMemo(() => Math.max(0, ...(year?.upcoming ?? NONE).filter((show) => show.costs.length > 0).map((show) => showYear(show.date_time, show.venue_time_zone))), [year])

  const allTime = period === 'all'
  const spentOn = festivals.filter((festival) => festival.costs.length > 0)
  const nothing = paid.length === 0 && spentOn.length === 0
  // While another year loads, the panel keeps its size with its figures covered; after a failure there is no panel.
  const summary = (current ?? (failed ? null : year))?.summary ?? null
  const row = (show: ShowWithCosts) => <SpendingShowRow key={show.id} show={show} festival={festivalOf.get(show.id)} isPast={hasShowStarted(show.date_time)} onCostsChanged={reloadQuietly} />

  return (
    <ProfileShell title="Spending">
      <PageMemoryContext value={memory}>
        <div className="spending-page">
          <div className="spending-years"><YearSelector years={yearsToOffer(period, figures, figuresLoading, latest)} value={period} onValueChange={setPeriod} allTime="All time" /></div>
          <div className="spending-side">
            {summary ? <SpendingSummary summary={summary} title={allTime ? 'All-time spending' : `${period} spending`} waiting={!current} />
              : !failed && <Skeleton className="h-72 rounded-card" />}
          </div>
          <div className="spending-lists">
            {failed && !current ? <ErrorState title="Your spending could not be loaded" description="Check your connection and try again." onRetry={() => void load()} />
              : !current ? <div className="space-y-3" aria-hidden="true"><Skeleton className="h-16 rounded-card" /><Skeleton className="h-16 rounded-card" /><Skeleton className="h-16 rounded-card" /></div>
              : nothing && others.length === 0 ? (
                <EmptyState icon={DollarSign} title={allTime ? 'No expenses yet' : `Nothing in ${period}`} description="Answer Going to a show, and what it cost you can be recorded here or on its page."
                  actionLabel="Go to Shows" onAction={() => router.push('/shows')} />
              ) : (
                <>
                  {paid.length > 0 ? (
                    <section aria-labelledby="spending-shows">
                      <div className="spending-list-head"><h2 id="spending-shows">Shows with expenses</h2><span className="detail-count">{paid.length}</span></div>
                      <ul className="spending-rows">{paid.map(row)}</ul>
                    </section>
                  ) : spentOn.length === 0 && <p className="spending-list-note">{allTime ? 'No expenses recorded yet.' : `No expenses recorded for ${period}.`} Choose a show below to add one.</p>}
                  {spentOn.length > 0 && (
                    <section aria-labelledby="spending-festivals">
                      <div className="spending-list-head"><h2 id="spending-festivals">Whole festivals</h2><span className="detail-count">{spentOn.length}</span></div>
                      <p className="spending-list-note">Passes, lodging and travel for a whole festival. Counted once, not per day; change them on the festival’s page.</p>
                      <ul className="spending-rows">
                        {spentOn.map((festival) => (
                          <li key={festival.series_id} className="focus-inset-stack">
                            <Link href={seriesPath({ id: festival.series_id, slug: festival.slug })} className="spending-row-head" prefetch={false}>
                              <div><h3>{festival.name}</h3></div>
                              <span className="spending-row-total"><PrivateValue size="sm">{formatMinorUnits(festival.total_cents)}</PrivateValue></span>
                              <ChevronRight aria-hidden="true" />
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  {others.length > 0 && (
                    <section aria-labelledby="spending-others">
                      <h2 id="spending-others">
                        <button type="button" className="spending-more" aria-expanded={othersOpen || nothing} onClick={() => setOthersOpen(!othersOpen)} disabled={nothing}>
                          Nothing recorded<span className="detail-count">{others.length}</span><ChevronDown aria-hidden="true" />
                        </button>
                      </h2>
                      {(othersOpen || nothing) && <ul className="spending-rows">{others.map(row)}</ul>}
                    </section>
                  )}
                </>
              )}
          </div>
        </div>
      </PageMemoryContext>
    </ProfileShell>
  )
}
