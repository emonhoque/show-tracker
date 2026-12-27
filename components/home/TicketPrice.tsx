'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import type { AttendanceRequest } from '@/components/ArtistsSeen'
import { parseAmountToMinorUnits, type CostRecord } from '@/lib/costs'

/*
 * "What did you pay for the ticket?" (FT-0062): one optional field after a finished review, for a member who shows Spending. It is asked
 * once, because the review that leads to it is offered once, and never when a ticket is already among the member's own expenses. The
 * amount goes where the expense editor puts it, by the same route, and nobody else can read it.
 */

export interface TicketQuestion {
  /** The member's own expenses of the show, or of the festival edition. */
  endpoint: string
  name: string
  festival: boolean
  /** What was there when the question was decided: the save is refused when it has changed since. */
  costs: readonly CostRecord[]
}

const read = async (request: AttendanceRequest, endpoint: string) => {
  const response = await request(endpoint, { cache: 'no-store' })
  if (!response.ok) throw new Error('Expenses could not be read')
  return await response.json() as CostRecord[]
}
const hasTicket = (costs: readonly CostRecord[]) => costs.some((cost) => cost.category === 'ticket')

/** The question for a show, or for a festival edition with these days; null when a ticket is recorded, or when that could not be found out. */
export async function ticketQuestion(request: AttendanceRequest, about: { name: string; showIds: readonly string[]; festivalId?: string | null }): Promise<TicketQuestion | null> {
  // A festival's pass may be kept with the edition or with one of its days; a new one goes to the edition.
  const places = [...(about.festivalId ? [`/api/series/${about.festivalId}/costs`] : []), ...about.showIds.map((id) => `/api/shows/${id}/costs`)]
  try {
    const found = await Promise.all(places.map((url) => read(request, url)))
    return found.some(hasTicket) ? null : { endpoint: places[0], name: about.name, festival: Boolean(about.festivalId), costs: found[0] }
  } catch {
    return null
  }
}

export function TicketPriceDialog({ question, request, onClose }: { question: TicketQuestion; request: AttendanceRequest; onClose: () => void }) {
  const { showToast } = useToast()
  const [amount, setAmount] = useState('')
  const [costs, setCosts] = useState(question.costs)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const save = async () => {
    const cents = parseAmountToMinorUnits(amount)
    if (cents === null) return setError('Enter an amount greater than zero, such as 45 or 45.50.')
    setSaving(true)
    setError('')
    try {
      const response = await request(question.endpoint, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected: costs.map(({ id, updated_at }) => ({ id, updated_at })), inserts: [{ category: 'ticket', amount_minor: cents, note: null }] }),
      })
      if (response.status === 409) {
        // Changed on another device meanwhile. A ticket entered there is the answer.
        const now = await read(request, question.endpoint)
        if (hasTicket(now)) { showToast({ title: 'Your ticket was already recorded', type: 'info', duration: 3000 }); return onClose() }
        setCosts(now)
        return setError('Your expenses changed on another device. Save again to add this.')
      }
      if (!response.ok) throw new Error('save failed')
      showToast({ title: 'Ticket added to your spending', type: 'success', duration: 3000 })
      onClose()
    } catch {
      setError('Couldn’t save that. Try again, or skip it and add it later from the show.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !saving) onClose() }}>
      <DialogContent size="form" busy={saving}>
        <DialogHeader>
          <DialogTitle>{question.festival ? 'What did you pay for your pass?' : 'What did you pay for the ticket?'}</DialogTitle>
          <DialogDescription>{question.name}. Optional, and only you can see it.</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={(event) => { event.preventDefault(); void save() }} className="contents">
          <DialogBody>
            <Field label="Amount in dollars" error={error || undefined}>
              <Input type="text" inputMode="decimal" enterKeyHint="done" autoComplete="off" placeholder="0.00" value={amount} disabled={saving}
                onChange={(event) => { setAmount(event.target.value); setError('') }} />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Skip</Button>
            <Button type="submit" loading={saving}>{saving ? 'Saving…' : 'Save'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
