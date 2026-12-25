'use client'

import { useState } from 'react'
import { Check, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { ProgressBar } from '@/components/ui/progress'
import { goalTitle, periodLabel } from '@/lib/goals'
import '@/components/goals/goals.css'

// "Goals", interactive (WS-L): the goal row as the Goals page draws it (same wording helpers, same styles and progress bar), for a
// made-up target. Changing the target or adding an attended show changes this component's state only.
const PERIOD = { period_kind: 'year', period_start: '2027-01-01', period_end: '2027-12-31' } as const

export function GoalsDemo() {
  const [target, setTarget] = useState(12)
  const [seen, setSeen] = useState(3)
  const reached = seen >= target
  return (
    <div className="explore-demo-body">
      <ul className="goal-list" aria-label="Example goal">
        <li className="goal-row" data-reached={reached ? '' : undefined}>
          <div className="goal-main">
            <p className="goal-title">{goalTitle({ kind: 'shows', target }, null)}</p>
            <p className="goal-period">{periodLabel(PERIOD, 2027)}</p>
          </div>
          <p className="goal-figure" aria-live="polite">
            {reached && <Check aria-hidden="true" />}
            <span>{Math.min(seen, target)} of {target}</span>
            {reached && <span className="sr-only"> reached</span>}
          </p>
          <ProgressBar className="goal-bar" value={Math.min(seen, target)} max={target} size="sm" tone={reached ? 'success' : 'primary'} decorative />
        </li>
      </ul>
      <Field label="Target">
        <Input type="number" inputMode="numeric" min={1} max={50} step={1} value={target}
          onChange={(event) => { const value = Math.round(Number(event.target.value)); if (value >= 1 && value <= 50) setTarget(value) }} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => setSeen((count) => count + 1)}><Plus aria-hidden="true" />I went to a show</Button>
        <Button type="button" variant="ghost" onClick={() => { setTarget(12); setSeen(3) }}>Reset demo</Button>
      </div>
      <p className="explore-demo-meta">{reached ? 'Goal reached. Real goals celebrate once, then stay quiet.' : 'Progress follows the shows you confirm you attended. You never count them by hand.'}</p>
    </div>
  )
}
