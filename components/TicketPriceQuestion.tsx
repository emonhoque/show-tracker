'use client'

import { useId } from 'react'
import { ActionButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTicketPrice } from '@/lib/hooks/use-ticket-price'
import type { ExpenseRequest, TicketPriceQuestion as Question } from '@/lib/ticket-price'

/**
 * "What did your ticket cost?" (FT-0062), inline beneath the RSVP controls once the member says the ticket is secured, for a member who shows
 * Spending. Always optional: Skip records nothing, and the question comes once more after the show if no ticket was entered by then. The ticket is
 * already saved when this appears, so nothing here can undo it.
 */
export function TicketPriceQuestion({ question, onClose, request }: { question: Question; onClose: () => void; request?: ExpenseRequest }) {
  const { amount, setAmount, error, saving, save } = useTicketPrice({ question, onClose, request })
  const id = useId()
  return (
    <form noValidate role="group" aria-labelledby={`${id}-label`} aria-busy={saving || undefined} className="show-ticket-question show-price-question" data-slot="ticket-price"
      onSubmit={(event) => { event.preventDefault(); void save() }}>
      <div>
        <p id={`${id}-label`} className="show-ticket-question-label">{question.festival ? `What did your ${question.name} pass cost?` : 'What did your ticket cost?'}</p>
        <p id={`${id}-note`} className="show-price-note">Optional, and only you can see it.</p>
      </div>
      <div className="show-ticket-question-actions">
        <span className="show-price-amount">
          <span aria-hidden="true">$</span>
          <Input type="text" inputMode="decimal" enterKeyHint="done" autoComplete="off" placeholder="0.00" aria-label="Amount in dollars" value={amount} disabled={saving}
            aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : `${id}-note`} onChange={(event) => setAmount(event.target.value)} />
        </span>
        <ActionButton type="submit" loading={saving}>Save</ActionButton>
        <ActionButton type="button" disabled={saving} onClick={() => void save(true)}>It was free</ActionButton>
        <ActionButton type="button" variant="ghost" disabled={saving} onClick={onClose}>Skip</ActionButton>
      </div>
      {error && <p id={`${id}-error`} className="show-ticket-question-error">{error}</p>}
    </form>
  )
}
