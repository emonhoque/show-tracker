'use client'

// The member's own expenses for one show, on the dedicated show page. Reuses the existing expense rows, dialog
// and routes from My Shows (components/CostsComponents.tsx); nothing about ownership changes. Amounts are
// concealed until the member reveals them (FinancialPrivacy), the read is limited to the session member, and a
// failed read says so rather than showing an empty list.

import { useCallback, useEffect, useState } from 'react'
import { PrivacyToggle, FinancialPrivacyProvider, PrivateValue } from '@/components/FinancialPrivacy'
import { AddCostRow, CostItemRow, DeleteCostDialog } from '@/components/CostsComponents'
import { Button } from '@/components/ui/button'
import { formatMinorUnits, type ShowCost } from '@/lib/costs'

export function ShowExpenses({ showId }: { showId: string }) {
  // Fresh with the page and never persisted, like My Shows.
  return (
    <FinancialPrivacyProvider followPreference>
      <ExpensesSection showId={showId} />
    </FinancialPrivacyProvider>
  )
}

function ExpensesSection({ showId }: { showId: string }) {
  const [costs, setCosts] = useState<ShowCost[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [deleting, setDeleting] = useState<ShowCost | null>(null)
  const [attempt, setAttempt] = useState(0)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/shows/${showId}/costs`, { headers: { 'Cache-Control': 'no-cache' }, signal })
      if (!response.ok) throw new Error('Could not load expenses')
      const data = await response.json()
      if (signal?.aborted) return
      setCosts(Array.isArray(data) ? data : [])
      setFailed(false)
    } catch (error) {
      if (signal?.aborted) return
      console.error('Error loading expenses:', error)
      setFailed(true)
    }
  }, [showId])

  useEffect(() => {
    const request = new AbortController()
    queueMicrotask(() => { if (!request.signal.aborted) void load(request.signal) })
    return () => request.abort()
  }, [load, attempt])

  const total = (costs ?? []).reduce((sum, cost) => sum + cost.amount_minor, 0)

  return (
    <section className="show-detail-section" aria-labelledby="show-expenses-title">
      <div className="show-detail-section-head">
        <h2 id="show-expenses-title" className="text-base font-bold">Your expenses</h2>
        <div className="flex items-center gap-3">
          {costs && total > 0 && <span className="text-sm font-semibold"><PrivateValue size="sm">{formatMinorUnits(total)}</PrivateValue></span>}
          <PrivacyToggle subject="expenses" />
        </div>
      </div>
      <p className="mb-2 text-sm text-muted-foreground">Only you can see these. They do not depend on your RSVP.</p>
      {failed && (
        <div role="alert" className="flex items-center gap-3">
          <p className="text-sm text-muted-foreground">Could not load your expenses.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => setAttempt(count => count + 1)}>Try again</Button>
        </div>
      )}
      {costs && (
        <div className="space-y-1">
          {costs.length === 0 && <p className="py-1 text-center text-sm text-muted-foreground">No expenses recorded</p>}
          {costs.map(cost => (
            <CostItemRow key={cost.id} cost={cost}
              onUpdated={(updated) => setCosts(list => (list ?? []).map(item => item.id === updated.id ? updated : item))}
              onDelete={setDeleting} />
          ))}
          <AddCostRow showId={showId} onCostAdded={(cost) => setCosts(list => [...(list ?? []), cost])} />
        </div>
      )}
      <DeleteCostDialog open={!!deleting} onOpenChange={(open) => { if (!open) setDeleting(null) }} cost={deleting}
        onDeleted={(costId) => setCosts(list => (list ?? []).filter(item => item.id !== costId))} />
    </section>
  )
}
