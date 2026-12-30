'use client'

import { Check, CloudOff } from 'lucide-react'
import { useStudioHost } from '@/components/studio/StudioHost'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { Creation } from '@/lib/studio/client'
import { savingProblem } from '@/lib/studio/problems'
import type { Saving } from '@/lib/studio/store'

/** One quiet word about where a change is. */
export function SavingWord({ saving: { state }, begun = true }: { saving: Saving; begun?: boolean }) {
  return (
    <p className="st-saving" role="status">
      {!begun ? 'Saves by itself' : state === 'saved' ? <><Check aria-hidden="true" />Saved</> : state === 'saving' ? <><Spinner size="sm" />Saving</> : state === 'waiting' ? 'Not saved yet' : <><CloudOff aria-hidden="true" />Not saved</>}
    </p>
  )
}

/** What the member has to decide or should know before the change can be saved. */
export function SavingProblem({ creation, saving }: { creation: Creation; saving: Saving }) {
  const { store } = useStudioHost(), it = creation.kind === 'stub' ? 'stub' : 'festival'
  if (saving.state === 'changed') return (
    <Alert tone="warning">
      <p><b>This {it} was changed on another device.</b> Keep the one you see here, or take the other one.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void store.decide(creation.id, true).catch(() => {})}>Keep this one</Button>
        <Button size="sm" variant="outline" onClick={() => void store.decide(creation.id, false).catch(() => {})}>Take the other one</Button>
      </div>
    </Alert>
  )
  if (saving.state === 'refused') return (
    <Alert tone="warning">
      <p>{savingProblem(saving.why)}</p>
      {saving.why !== 'demo' && <Button size="sm" variant="outline" className="mt-2" onClick={() => store.put(creation, true)}>Try again</Button>}
    </Alert>
  )
  return null
}
