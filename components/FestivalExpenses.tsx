'use client'

// Festival-wide expenses (FT-0097, DEC-573): what a member spent on a whole festival (a pass, lodging, travel), separate from the
// expenses of single days. Counted once, at festival level: never divided across the days and never added into a day's total.
//   * <FestivalExpenses> is the festival page's section: add, edit and remove, with the same one-session editor as a day.
//   * <FestivalExpensesOnDay> shows the same expenses on a day's page, read-only and labelled "Whole festival", with the way to the
//     festival page where they are edited. Editing in one place keeps one set of rows and one total.
//   * <WholeFestivalExpenses> is that read-only list; My Shows puts it inside the opened row of a festival day.
// Owner-only, like every expense: the read is limited to the session member by the database, amounts stay concealed until revealed
// (FinancialPrivacy), and nothing here is shown to anyone else.

import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'
import Link from '@/components/PressLink'
import { CostCategoryIcon } from '@/components/CategoryIcon'
import { ExpenseList } from '@/components/ExpenseEditor'
import { FinancialPrivacyProvider, PrivacyToggle, PrivateValue } from '@/components/FinancialPrivacy'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { answerKeeper, onChange, useFirstAnswer } from '@/lib/page-answers'
import { formatMinorUnits, getCategoryLabel, type FestivalCost } from '@/lib/costs'
import { seriesPath } from '@/lib/show-share'

export interface FestivalRef {
  id: string
  slug?: string | null
  name: string
}

/** The member's festival-wide expenses for one festival, loaded once; `null` while loading, `failed` after an error. */
function useFestivalCosts(seriesId: string) {
  const url = `/api/series/${seriesId}/costs`
  const first = useFirstAnswer<FestivalCost[]>(url)
  const [costs, setCosts] = useState<FestivalCost[] | null>(first?.data ?? null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const keep = answerKeeper(url)
      const response = await fetch(url, { headers: { 'Cache-Control': 'no-cache' }, signal })
      if (!response.ok) throw new Error('Could not load expenses')
      const data = await response.json()
      if (signal?.aborted) return
      keep(data)
      setCosts(Array.isArray(data) ? data : [])
      setFailed(false)
    } catch (error) {
      if (signal?.aborted) return
      console.error('Error loading festival expenses:', error)
      setFailed(true)
    }
  }, [url])

  const given = first?.current === true && attempt === 0
  useEffect(() => {
    if (given) return
    const request = new AbortController()
    queueMicrotask(() => { if (!request.signal.aborted) void load(request.signal) })
    return () => request.abort()
  }, [load, attempt, given])
  // The ticket price question on the same page saves here too: read again after any change.
  useEffect(() => onChange((pathname) => { if (pathname === url) setAttempt((count) => count + 1) }), [url])

  return { costs, setCosts, failed, retry: () => setAttempt((count) => count + 1) }
}

const totalOf = (costs: readonly FestivalCost[]) => costs.reduce((sum, cost) => sum + cost.amount_minor, 0)

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="flex items-center gap-3">
      <p className="text-sm text-muted-foreground">Could not load your festival expenses.</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>Try again</Button>
    </div>
  )
}

/** The festival page's section: the member's own whole-festival expenses, with the same editor as a day. */
export function FestivalExpenses({ series }: { series: FestivalRef }) {
  return (
    <FinancialPrivacyProvider followPreference>
      <FestivalExpensesSection series={series} />
    </FinancialPrivacyProvider>
  )
}

function FestivalExpensesSection({ series }: { series: FestivalRef }) {
  const { costs, setCosts, failed, retry } = useFestivalCosts(series.id)
  const total = totalOf(costs ?? [])
  return (
    <section aria-labelledby="festival-expenses-title" className="detail-section">
      <div className="detail-section-head">
        <h2 id="festival-expenses-title">Festival-wide expenses</h2>
        <div className="flex items-center gap-3">
          {costs && total > 0 && <span className="text-sm font-semibold"><PrivateValue size="sm">{formatMinorUnits(total)}</PrivateValue></span>}
          {/* Nothing to reveal until an expense exists (FC-048, QA-017). */}
          {costs && costs.length > 0 && <PrivacyToggle subject="festival expenses" />}
        </div>
      </div>
      <p className="mb-2 text-sm text-muted-foreground">
        Only you can see these. Use them for what covers the whole festival, such as a pass, lodging or travel. They are counted once
        in your spending, never added to a single day. Each day keeps its own expenses on its show page.
      </p>
      {failed && <LoadFailed onRetry={retry} />}
      {costs && <ExpenseList endpoint={`/api/series/${series.id}/costs`} subject="festival" costs={costs} onChange={setCosts} />}
    </section>
  )
}

/** A day's page: the same festival-wide expenses, read-only, labelled as the whole festival, with the way to edit them. */
export function FestivalExpensesOnDay({ series, offerToggle = false }: {
  series: FestivalRef
  /** Offer Reveal / Hide here: when the day has no expense of its own, the day's own control is not shown. */
  offerToggle?: boolean
}) {
  const { costs, failed, retry } = useFestivalCosts(series.id)
  // A day with no festival-wide expense says nothing: the festival page is where they are added.
  if (costs && costs.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Expenses for the whole festival go on the <Link href={seriesPath(series)} className="font-medium underline-offset-4 hover:underline">festival page</Link>, not on a day.
      </p>
    )
  }
  return (
    <WholeFestivalExpenses series={series} costs={costs} toggle={offerToggle && <PrivacyToggle subject="festival expenses" />}>
      {failed && <LoadFailed onRetry={retry} />}
    </WholeFestivalExpenses>
  )
}

/** The whole-festival expenses inside a day, read-only and labelled; `costs` is null while they load. */
export function WholeFestivalExpenses({ series, costs, toggle, children }: {
  series: FestivalRef
  costs: readonly FestivalCost[] | null
  toggle?: ReactNode
  children?: ReactNode
}) {
  const titleId = useId()
  const total = totalOf(costs ?? [])
  return (
    <div className="grid gap-2" aria-labelledby={titleId} role="group">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={titleId} className="flex items-center gap-2 text-sm font-bold">
          Whole festival <Badge variant="info">Not just this day</Badge>
        </h3>
        <div className="flex items-center gap-3">
          {costs && total > 0 && <span className="text-sm font-semibold"><PrivateValue size="sm">{formatMinorUnits(total)}</PrivateValue></span>}
          {toggle}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        These cover every day of {series.name}. They are counted once for the festival and are not part of this day&apos;s total.
      </p>
      {children}
      {costs && (
        <ul className="expense-rows">
          {costs.map((cost) => (
            <li key={cost.id} className="expense-row">
              <CostCategoryIcon category={cost.category} className="size-4 shrink-0 text-muted-foreground" />
              <span className="expense-row-category">{getCategoryLabel(cost.category)}</span>
              <span className="expense-row-amount"><PrivateValue size="sm">{formatMinorUnits(cost.amount_minor)}</PrivateValue></span>
              {cost.note && <span className="expense-row-note">{cost.note}</span>}
            </li>
          ))}
        </ul>
      )}
      <Button asChild variant="outline" size="sm" className="justify-self-start">
        <Link href={seriesPath(series)}>Edit on the festival page</Link>
      </Button>
    </div>
  )
}
