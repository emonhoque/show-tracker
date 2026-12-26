'use client'

// "Your records": what the member keeps for themselves, after the celebration has ended. Every amount is a PrivateValue,
// so it is not in the page at all until revealed, and a category's bar, whose length would tell the amount, is drawn only
// then. Counts of merchandise are not money and stay visible (WS-Q, Q-06). Nothing here reaches the community, the story,
// the artwork or the copied summary.
import type { ReactNode } from 'react'
import Link from '@/components/PressLink'
import { Lock } from 'lucide-react'
import { formatMinorUnits, hasRecordedSpending, type CostsSummary } from '@/lib/costs'
import type { MerchFigures } from '@/lib/merch-figures'
import type { RecapPeriod } from '@/lib/recap-stats'
import { CostCategoryIcon } from '@/components/CategoryIcon'
import { useFeature } from '@/components/features/FeatureVisibility'
import { PrivacyToggle, PrivateValue, useFinancialPrivacy } from '@/components/FinancialPrivacy'
import { Skeleton } from '@/components/ui/skeleton'
import { InlineError, listNames, plural, type Load } from './RecapParts'

const dollars = (amount: number) => formatMinorUnits(Math.round(amount * 100))

function Entry({ label, note, children }: { label: ReactNode; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="recap-entry">
      <dt>{label}{note && <span>{note}</span>}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function Merch({ merch }: { merch: MerchFigures }) {
  const kinds = [merch.signed > 0 && `${merch.signed} signed`, merch.limited > 0 && `${merch.limited} limited`].filter((part): part is string => !!part)
  return (
    <div className="recap-merch">
      <h4>Merch you brought home</h4>
      <p><b>{merch.items}</b> {merch.items === 1 ? 'item' : 'items'}</p>
      <p className="recap-quiet">{kinds.length ? listNames(kinds) : 'None signed or limited'}</p>
    </div>
  )
}

function Spending({ summary, year }: { summary: CostsSummary; year: RecapPeriod }) {
  const top = summary.most_expensive_show
  return (
    <div>
      <h4 id="recap-spending-figures">Spending</h4>
      <dl className="recap-entries" aria-labelledby="recap-spending-figures">
        <Entry label="Shows you attended" note={`Recorded for ${summary.attended_shows_with_costs} of ${plural(summary.total_attended_shows, 'attended show')}`}>
          <PrivateValue size="md">{dollars(summary.attended_spend)}</PrivateValue>
        </Entry>
        <Entry label="Average per attended show">
          {summary.total_attended_shows > 0 ? <PrivateValue size="md">{dollars(summary.average_per_show)}</PrivateValue> : '—'}
        </Entry>
        {year === 'all' && (
          <Entry label="Per artist attendance">
            {summary.cost_per_artist === null ? '—' : <PrivateValue size="md">{dollars(summary.cost_per_artist)}</PrivateValue>}
          </Entry>
        )}
        <Entry label="Everything recorded" note={`${plural(summary.total_shows_with_costs, 'show')} with expenses, including upcoming or missed ones`}>
          <PrivateValue size="md">{dollars(summary.total_spend)}</PrivateValue>
        </Entry>
        {summary.festival_spend > 0 && (
          <Entry label="Whole-festival expenses" note="Passes, lodging and travel for a whole festival. Counted once, in the total above, and never added to a day.">
            <PrivateValue size="md">{dollars(summary.festival_spend)}</PrivateValue>
          </Entry>
        )}
        {top && <Entry label="Priciest show"><PrivateValue size="text">{`${top.title} · ${dollars(top.total)}`}</PrivateValue></Entry>}
      </dl>
      {year === 'all' && (
        <p className="recap-footnote">All time includes expenses on shows dated in later years, so it can be more than the annual Recaps added together.</p>
      )}
    </div>
  )
}

function Categories({ summary }: { summary: CostsSummary }) {
  const { revealed } = useFinancialPrivacy()
  const most = Math.max(1, ...summary.spend_by_category.map((category) => category.total))
  return (
    <div>
      <h4 id="recap-spending-categories">By category</h4>
      <dl className="recap-entries" aria-labelledby="recap-spending-categories">
        {summary.spend_by_category.map((category) => (
          <Entry key={category.category} label={<><CostCategoryIcon category={category.category} className="size-4" />{category.label}</>}>
            <PrivateValue size="sm">{dollars(category.total)}</PrivateValue>
            <span className="recap-entry-bar" aria-hidden="true">{revealed && <span style={{ width: `${(category.total / most) * 100}%` }} />}</span>
          </Entry>
        ))}
      </dl>
    </div>
  )
}

export function RecapRecords({ year, load, onRetry, quiet = false }: {
  year: RecapPeriod
  load: Load<CostsSummary>
  onRetry: () => void
  /** A period without shows says nothing about records when there are none. */
  quiet?: boolean
}) {
  // What the member hides is not a record to miss either (FT-0384): with both hidden there is no section.
  const withSpending = useFeature('spending'), withMerch = useFeature('merch')
  const summary = load.state === 'ready' ? load.data : null
  const spent = withSpending && !!summary && hasRecordedSpending(summary)
  const merch = withMerch ? summary?.merch ?? null : null
  const nothing = !!summary && !spent && !merch
  if (!withSpending && !withMerch) return null
  if (quiet && (nothing || load.state === 'loading')) return null
  return (
    <section className="recap-records" aria-labelledby="recap-spending">
      <div className="recap-records-head">
        <div>
          <h3 id="recap-spending" className="recap-head-title"><Lock aria-hidden="true" />Your records</h3>
          <p className="recap-head-note">
            {nothing
              ? <>{`No ${[withSpending && 'expenses', withMerch && 'merch'].filter(Boolean).join(' or ')} recorded ${year === 'all' ? 'yet' : `for ${year}`}.`} {withSpending ? <Link href="/profile/spending" className="recap-link">Add expenses in Spending</Link> : <Link href="/profile/merch" className="recap-link">Add merch</Link>}</>
              : 'Only you can see this. It never reaches the community, your story, your artwork or the copied summary.'}
          </p>
        </div>
        {spent && <PrivacyToggle subject="spending" />}
      </div>
      {load.state === 'loading' ? <Skeleton className="h-28 rounded-control" /> : load.state === 'error' ? <InlineError what="records" onRetry={onRetry} /> : !nothing && (
        <div className="recap-records-groups" data-merch={merch ? '' : undefined} data-spent={spent ? '' : undefined}>
          {merch && <Merch merch={merch} />}
          {spent && <Spending summary={summary!} year={year} />}
          {spent && summary!.spend_by_category.length > 0 && <Categories summary={summary!} />}
        </div>
      )}
    </section>
  )
}
