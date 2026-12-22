'use client'

import { useState } from 'react'
import Link from 'next/link'
import { UserRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ChecklistItem } from '@/lib/account-checklist'
import './account-checklist.css'

/**
 * The optional account checklist on Home (FT-0018, MAINT-16: calm, no gamification): one quiet line at the foot of the page. A few unfinished optional profile
 * items as plain links, and one control that closes the checklist for good (saved on the account). No count, percentage or
 * progress is shown, and nothing else on the page depends on it. Absent when nothing is left or it was closed.
 */
export function AccountChecklist({ items }: { items: ChecklistItem[] }) {
  const [closed, setClosed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (closed || items.length === 0) return null

  const dismiss = async () => {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/profile/account-checklist', { method: 'POST' })
      if (!response.ok) throw new Error()
      // The card disappears under the pointer or focus: hand focus back to the page, not the document body.
      const main = document.getElementById('main-content')
      setClosed(true)
      main?.focus({ preventScroll: true })
    } catch {
      setError('This could not be closed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="account-checklist" role="region" aria-labelledby="account-checklist-title">
      <UserRound aria-hidden="true" className="account-checklist-icon" />
      <h2 id="account-checklist-title" className="account-checklist-title">Finish your profile <span>whenever you like</span></h2>
      <ul className="account-checklist-items">
        {items.map((item) => (
          <li key={item.id}><Link href={item.href} className="account-checklist-link">{item.label}</Link></li>
        ))}
      </ul>
      <Button type="button" variant="ghost" size="sm" className="account-checklist-hide" disabled={busy} onClick={() => void dismiss()}>
        {busy ? 'Closing…' : 'Hide this'}
      </Button>
      {error && <p role="alert" className="account-checklist-error">{error}</p>}
    </div>
  )
}
