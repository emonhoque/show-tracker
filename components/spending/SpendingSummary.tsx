'use client'

import { DollarSign } from 'lucide-react'
import { CostCategoryIcon } from '@/components/CategoryIcon'
import { NothingToConceal, PrivacyToggle, PrivateBarFill, PrivateValue } from '@/components/FinancialPrivacy'
import { hasRecordedSpending, type CostsSummary } from '@/lib/costs'
import './spending.css'

const fmtUSD = (value: number) => '$' + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * The figures of one year, or of every year (lib/costs.ts says what each counts). `waiting`: another year is loading; the panel keeps its
 * size and its figures are covered, so nothing moves and no year shows another's.
 */
export function SpendingSummary({ summary, title, waiting = false }: { summary: CostsSummary; title: string; waiting?: boolean }) {
  const panel = (
    <section className="spending-panel" aria-labelledby="spending-panel-title">
      <h2 id="spending-panel-title" className="spending-panel-title"><DollarSign aria-hidden="true" className="w-4 h-4" />{title}</h2>
      <div data-waiting={waiting ? '' : undefined} aria-busy={waiting || undefined} className="spending-panel-body">
        <div className="spending-panel-privacy">
          <p className="text-xs text-muted-foreground">Only you can see your spending.</p>
          <PrivacyToggle subject="spending amounts" />
        </div>
        <div>
          <div className="spending-hero-value">
            <PrivateValue size="hero">{fmtUSD(summary.total_spend)}</PrivateValue>
          </div>
          <div className="spending-hero-label">Total recorded spend</div>
          <div className="spending-stat-label mt-1">
            <PrivateValue size="sm">{fmtUSD(summary.attended_spend)}</PrivateValue> on attended shows
          </div>
        </div>

        <div className="spending-stats-row">
          <div>
            <div className="spending-stat-label">Avg / attended</div>
            <div className="spending-stat-value">
              <PrivateValue>{fmtUSD(summary.average_per_show)}</PrivateValue>
            </div>
          </div>
          <div>
            <div className="spending-stat-label">Attended</div>
            <div className="spending-stat-value">{summary.total_attended_shows}</div>
          </div>
          <div>
            <div className="spending-stat-label">Tracked</div>
            <div className="spending-stat-value">
              {summary.attended_shows_with_costs}/{summary.total_attended_shows}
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
                <span className="spending-highlight-label">Per artist attendance</span>
                <span className="spending-highlight-value">
                  <PrivateValue size="sm">{fmtUSD(summary.cost_per_artist)}</PrivateValue>
                </span>
              </div>
            )}
          </div>
        )}

        {summary.cost_per_artist !== null && (
          <p className="mt-2 text-xs text-muted-foreground">Counts the artists you saw at each attended show, estimating one for a show with no lineup.</p>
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
                        className="h-full rounded-full bg-primary/70"
                      />
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
  // A year without recorded expenses has nothing to conceal: its zero figures show and no Reveal / Hide is offered.
  return hasRecordedSpending(summary) ? panel : <NothingToConceal>{panel}</NothingToConceal>
}
