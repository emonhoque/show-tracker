'use client'

import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import type { AttendanceRequest } from '@/components/ArtistsSeen'
import { useTicketPrice } from '@/lib/hooks/use-ticket-price'
import type { TicketPriceQuestion } from '@/lib/ticket-price'

/*
 * "What did you pay for the ticket?" after a finished review (FT-0062). The price is asked when the ticket is secured (TicketPriceQuestion.tsx); this
 * is the fallback, once, for a member who shows Spending and still has no ticket among their own expenses. A free ticket counts as recorded.
 */

export function TicketPriceDialog({ question, request, onClose }: { question: TicketPriceQuestion; request: AttendanceRequest; onClose: () => void }) {
  const { amount, setAmount, error, saving, save } = useTicketPrice({ question, onClose, request })
  return (
    <Dialog open onOpenChange={(next) => { if (!next && !saving) onClose() }}>
      <DialogContent size="form" busy={saving}>
        <DialogHeader>
          <DialogTitle>{question.festival ? 'What did you pay for your pass?' : 'What did you pay for the ticket?'}</DialogTitle>
          <DialogDescription>{question.name}. Optional, and only you can see it.</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={(event) => { event.preventDefault(); void save() }} className="contents">
          <DialogBody>
            <Field label="Amount in dollars" description="Enter 0 if it was free." error={error || undefined}>
              <Input type="text" inputMode="decimal" enterKeyHint="done" autoComplete="off" placeholder="0.00" value={amount} disabled={saving}
                onChange={(event) => setAmount(event.target.value)} />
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
