'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ProgressBar } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { fireConfetti } from '@/lib/confetti'
import { goalTitle, periodLabel, type GoalView } from '@/lib/goals'
import { showYear } from '@/lib/show-calendar'
import { GoalDialog } from './GoalDialog'
import './goals.css'

type State = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; goals: GoalView[]; max: number }

/**
 * The member's personal goals (FT-0201): quiet progress lines computed on the server from the same attendance rules as the Recap.
 * A goal that is reached shows a check. Its celebration (one short burst of the existing confetti) plays only for the session that
 * first claims it: the claim is saved on the server, so it is never repeated on another visit, session or device.
 */
export function GoalsSection() {
  const [state, setState] = useState<State>({ phase: 'loading' })
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<GoalView | null>(null)
  const [removing, setRemoving] = useState<GoalView | null>(null)
  const [removeBusy, setRemoveBusy] = useState(false)
  const [removeError, setRemoveError] = useState('')
  const claimed = useRef(new Set<string>())
  const rows = useRef(new Map<string, HTMLElement>())
  const year = showYear(new Date())

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/goals', { headers: { 'Cache-Control': 'no-cache' } })
      const data = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(data?.goals)) throw new Error('load')
      setState({ phase: 'ready', goals: data.goals, max: data.max })
    } catch { setState({ phase: 'error' }) }
  }, [])
  useEffect(() => { queueMicrotask(() => void load()) }, [load])

  // Claim the celebration of every reached goal not yet celebrated, one at a time. Only a claim the server grants counts, and one burst
  // plays for the whole visit however many goals were reached.
  useEffect(() => {
    if (state.phase !== 'ready') return
    const waiting = state.goals.filter((goal) => goal.reached && !goal.celebrated_at && !claimed.current.has(goal.id))
    if (waiting.length === 0) return
    for (const goal of waiting) claimed.current.add(goal.id)
    void (async () => {
      let played = false
      for (const goal of waiting) {
        try {
          const response = await fetch(`/api/goals/${goal.id}/celebrate`, { method: 'POST' })
          const data = response.ok ? await response.json() as { celebrate?: boolean } : null
          if (data?.celebrate && !played) { played = true; fireConfetti(rows.current.get(goal.id)) }
        } catch { claimed.current.delete(goal.id) /* the next visit asks again */ }
      }
    })()
  }, [state])

  const remove = async () => {
    if (!removing) return
    setRemoveBusy(true); setRemoveError('')
    try {
      const response = await fetch(`/api/goals/${removing.id}`, { method: 'DELETE' })
      if (!response.ok && response.status !== 404) throw new Error('remove')
      setRemoving(null)
      await load()
    } catch { setRemoveError('Could not remove the goal. Try again.') }
    setRemoveBusy(false)
  }

  const goals = state.phase === 'ready' ? state.goals : []
  const order = (goal: GoalView) => (goal.state === 'ended' && !goal.reached ? 2 : goal.reached ? 1 : 0)
  const sorted = [...goals].sort((a, b) => order(a) - order(b))
  const full = state.phase === 'ready' && goals.length >= state.max

  return (
    <section className="goals" aria-labelledby="goals-heading">
      <div className="goals-head">
        <h2 id="goals-heading">Goals</h2>
        {state.phase === 'ready' && goals.length > 0 && (
          <Button type="button" variant="outline" size="sm" disabled={full} onClick={() => setAdding(true)}><Plus aria-hidden="true" />Add goal</Button>
        )}
      </div>
      {state.phase === 'loading' && <Skeleton className="h-24 w-full" />}
      {state.phase === 'error' && <ErrorState title="Could not load your goals" description="Check your connection and try again." onRetry={() => { setState({ phase: 'loading' }); void load() }} />}
      {state.phase === 'ready' && goals.length === 0 && (
        <div className="goal-empty">
          <p className="goal-note">No goals yet. Set a target for shows, artists, venues and more. Only you see your goals.</p>
          <Button type="button" onClick={() => setAdding(true)}><Plus aria-hidden="true" />Add goal</Button>
        </div>
      )}
      {sorted.length > 0 && (
        <ul className="goal-list motion-arrive">
          {sorted.map((goal) => (
            <li key={goal.id} className="goal-row" data-reached={goal.reached ? '' : undefined} ref={(node) => { if (node) rows.current.set(goal.id, node); else rows.current.delete(goal.id) }}>
              <div className="goal-main">
                <p className="goal-title">{goalTitle(goal, goal.artist_name)}</p>
                <p className="goal-period">{periodLabel(goal, year)}{goal.state === 'upcoming' ? ' · not started' : goal.state === 'ended' && !goal.reached ? ' · ended' : ''}</p>
              </div>
              <p className="goal-figure">
                {goal.reached && <Check aria-hidden="true" />}
                <span>{Math.min(goal.current, goal.target)} of {goal.target}</span>
                {goal.reached && <span className="sr-only"> reached</span>}
              </p>
              <ProgressBar className="goal-bar" value={Math.min(goal.current, goal.target)} max={goal.target} size="sm" tone={goal.reached ? 'success' : 'primary'} decorative />
              <div className="goal-actions">
                <IconButton label={`Edit goal: ${goalTitle(goal, goal.artist_name)}`} size="icon" variant="ghost" onClick={() => setEditing(goal)}>
                  <Pencil aria-hidden="true" />
                </IconButton>
                <IconButton label={`Remove goal: ${goalTitle(goal, goal.artist_name)}`} size="icon" variant="ghost" onClick={() => { setRemoveError(''); setRemoving(goal) }}>
                  <Trash2 aria-hidden="true" />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {full && <p className="goal-note">You have {state.phase === 'ready' ? state.max : 12} goals, the most you can keep. Remove one to add another.</p>}
      <GoalDialog open={adding} onOpenChange={setAdding} year={year} onCreated={() => void load()} />
      <GoalDialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null) }} year={year} goal={editing} onCreated={() => void load()} />
      <ConfirmDialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null) }} title="Remove this goal?"
        description={removing ? <><strong>{goalTitle(removing, removing.artist_name)}</strong> ({periodLabel(removing, year)}) will be removed. Your shows and history are not affected.</> : ''}
        confirmLabel="Remove goal" loadingLabel="Removing…" loading={removeBusy} error={removeError} onConfirm={() => void remove()} />
    </section>
  )
}
