'use client'

import { useEffect, useState } from 'react'
import { ChevronRight, Lock, Ticket } from 'lucide-react'
import { TicketPicture } from '@/components/studio/Drawn'
import { StudioLink } from '@/components/studio/StudioHost'
import { Skeleton } from '@/components/ui/skeleton'
import type { KeptStub } from '@/lib/studio/client'
import { openStudio } from '@/lib/studio/own'
import { stubOfShow } from '@/lib/studio/requests'
import '@/components/journal/journal.css'
import './studio.css'

/** On the page of a show the member went to, "Your night": its ticket stub, or the ticket to tear. Where Studio cannot be read, nothing.
 * Without `offered` the show did not take place (yet): only a stub that exists is shown. */
export function StubRow({ member, showId, offered }: { member: string; showId: string; offered: boolean }) {
  const [stub, setStub] = useState<KeptStub | null | undefined>(() => openStudio(member)?.read()?.studio.stubs.find((one) => one.showId === showId)), [lost, setLost] = useState(false)
  const known = stub !== undefined
  useEffect(() => {
    if (known) return
    let left = false
    void stubOfShow(showId).then((found) => { if (!left) setStub(found) }).catch(() => { if (!left) setLost(true) })
    return () => { left = true }
  }, [known, showId])
  if (lost || (!offered && !stub)) return null
  if (stub === undefined) return <div className="jg-night" role="status" aria-label="Looking for your ticket stub"><Skeleton className="h-15 w-12 rounded-sm" /><Skeleton className="h-4 w-32" /></div>
  return (
    <StudioLink className="jg-night st-row-stub" to={stub ? { at: 'stub', id: stub.id } : { at: 'ticket', showId }}>
      {stub ? <TicketPicture {...stub} decorative /> : <span className="jg-night-blank" aria-hidden="true"><Ticket /></span>}
      <span>
        <b>{stub ? 'Your ticket stub' : 'Tear your ticket'}</b>
        <small><Lock aria-hidden="true" />Only you can see it.</small>
      </span>
      <ChevronRight aria-hidden="true" />
    </StudioLink>
  )
}
