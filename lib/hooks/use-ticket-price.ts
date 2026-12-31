'use client'

import { useState } from 'react'
import { useToast } from '@/components/ui/toast'
import { parseAmountToMinorUnits, type CostRecord } from '@/lib/costs'
import type { ExpenseRequest, TicketPriceQuestion } from '@/lib/ticket-price'

const overNetwork: ExpenseRequest = (url, init) => fetch(url, init)

/** One answer to the ticket price question, saved as the expense editor saves one. Shared by the question in the page and the review after the show. */
export function useTicketPrice({ question, onClose, request = overNetwork }: { question: TicketPriceQuestion; onClose: () => void; request?: ExpenseRequest }) {
  const { showToast } = useToast()
  const [amount, setAmount] = useState('')
  const [costs, setCosts] = useState(question.costs)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const refuse = (message: string) => { setError(message); return false }

  /** Saves what was typed, or a free ticket. True once the ticket is recorded. */
  const save = async (free = false): Promise<boolean> => {
    if (saving) return false
    const cents = free ? 0 : parseAmountToMinorUnits(amount, 0)
    if (cents === null) return refuse('Enter an amount such as 45 or 45.50, or 0 if it was free.')
    setSaving(true)
    setError('')
    try {
      const response = await request(question.endpoint, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected: costs.map(({ id, updated_at }) => ({ id, updated_at })), inserts: [{ category: 'ticket', amount_minor: cents, note: null }] }),
      })
      if (response.status === 409) {
        // Changed meanwhile: on another device, or by an answer that arrived although it seemed to fail. A ticket that is new there is the answer.
        const reading = await request(question.endpoint, { cache: 'no-store' })
        if (!reading.ok) throw new Error('Expenses could not be read')
        const now = await reading.json() as CostRecord[]
        const known = new Set(question.costs.map((cost) => cost.id))
        if (now.some((cost) => cost.category === 'ticket' && !known.has(cost.id))) {
          showToast({ title: 'Your ticket was already recorded', type: 'info', duration: 3000 })
          onClose()
          return true
        }
        setCosts(now)
        return refuse('Your expenses changed on another device. Save again to add this.')
      }
      if (!response.ok) throw new Error('save failed')
      showToast({ title: cents === 0 ? 'Free ticket added to your spending' : 'Ticket added to your spending', type: 'success', duration: 3000 })
      onClose()
      return true
    } catch {
      return refuse('Couldn’t save that. Try again, or add it later from the show.')
    } finally {
      setSaving(false)
    }
  }

  return { amount, setAmount: (value: string) => { setAmount(value); setError('') }, error, saving, save }
}
