'use client'

// The member's own expenses for one show, on the dedicated show page. Uses the same expense editor as My Shows
// (components/ExpenseEditor.tsx, MAINT-19A: one editing session, one save); nothing about ownership changes. Amounts
// are concealed until the member reveals them (FinancialPrivacy), the read is limited to the session member, and a
// failed read says so rather than showing an empty list.

import { useCallback, useEffect, useId, useState } from 'react'
import { PrivacyToggle, FinancialPrivacyProvider, PrivateValue } from '@/components/FinancialPrivacy'
import { ExpenseList } from '@/components/ExpenseEditor'
import { Button } from '@/components/ui/button'
import { FestivalExpensesOnDay, type FestivalRef } from '@/components/FestivalExpenses'
import { formatMinorUnits, type ShowCost } from '@/lib/costs'
import { answerKeeper, onChange, useFirstAnswer } from '@/lib/page-answers'

/**
 * `festival` is the festival this show is a day of, if any (FT-0097): the section then says it holds this day's expenses, and the
 * festival-wide expenses are shown below it, labelled, read-only.
 */
export function ShowExpenses({ showId, festival = null }: { showId: string; festival?: FestivalRef | null }) {
  // Fresh with the page and never persisted, like My Shows.
  return (
    <FinancialPrivacyProvider followPreference>
      <ExpensesSection showId={showId} festival={festival} />
    </FinancialPrivacyProvider>
  )
}

/** The section inside a page that has its own FinancialPrivacyProvider (My Shows). */
export function ExpensesSection({ showId, festival, headingLevel: Heading = 'h2' }: { showId: string; festival: FestivalRef | null; headingLevel?: 'h2' | 'h4' }) {
  // Several opened shows can stand on one page.
  const headingId = useId()
  const url = `/api/shows/${showId}/costs`
  const first = useFirstAnswer<ShowCost[]>(url)
  const [costs, setCosts] = useState<ShowCost[] | null>(first?.data ?? null)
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
      console.error('Error loading expenses:', error)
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

  const total = (costs ?? []).reduce((sum, cost) => sum + cost.amount_minor, 0)

  return (
    <section className="show-detail-section" aria-labelledby={headingId}>
      <div className="show-detail-section-head">
        <Heading id={headingId} className="text-base font-bold">{festival ? 'Your expenses for this day' : 'Your expenses'}</Heading>
        <div className="flex items-center gap-3">
          {costs && total > 0 && <span className="text-sm font-semibold"><PrivateValue size="sm">{formatMinorUnits(total)}</PrivateValue></span>}
          {/* Nothing to reveal until an expense exists (FC-048, QA-017). */}
          {costs && costs.length > 0 && <PrivacyToggle subject="expenses" />}
        </div>
      </div>
      <p className="mb-2 text-sm text-muted-foreground">Only you can see these. They do not depend on your RSVP.</p>
      {failed && (
        <div role="alert" className="flex items-center gap-3">
          <p className="text-sm text-muted-foreground">Could not load your expenses.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => setAttempt(count => count + 1)}>Try again</Button>
        </div>
      )}
      {costs && <ExpenseList showId={showId} costs={costs} onChange={setCosts} />}
      {festival && (
        <div className="mt-4 border-t border-border pt-3">
          <FestivalExpensesOnDay series={festival} offerToggle={costs !== null && costs.length === 0} />
        </div>
      )}
    </section>
  )
}
