'use client'

import { useState } from 'react'
import { ShowRsvp, type RsvpStatus } from '@/components/ShowRsvp'
import { Button } from '@/components/ui/button'

// "Say you are going", interactive (WS-L): the real RSVP control on a made-up show. The choice lives in this component only.
const OTHERS = 2
const WORDS: Record<RsvpStatus, string> = { going: 'Going', maybe: 'Maybe', not_going: 'Not going' }

export function GoingDemo() {
  const [status, setStatus] = useState<RsvpStatus | null>(null)
  const going = OTHERS + (status === 'going' ? 1 : 0)
  return (
    <div className="explore-demo-body">
      <div>
        <p className="explore-demo-title">Fixture Warehouse Night</p>
        <p className="explore-demo-meta">Saturday, 8:00 PM · Example Hall</p>
      </div>
      <ShowRsvp isPast={false} status={status} title="Fixture Warehouse Night" onChange={setStatus} />
      <p className="explore-demo-meta" aria-live="polite">
        {status ? `You chose ${WORDS[status]}. ` : 'You have not answered yet. '}{going === 1 ? '1 member is going.' : `${going} members are going.`}
      </p>
      <Button type="button" variant="ghost" className="w-fit" onClick={() => setStatus(null)} disabled={status === null}>Reset demo</Button>
    </div>
  )
}
