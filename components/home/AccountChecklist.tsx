'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import type { ChecklistItem } from '@/lib/account-checklist'
import './account-checklist.css'

/**
 * The optional account checklist on Home (FT-0018, MAINT-16: calm, no gamification). A few unfinished optional profile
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
    <Card className="account-checklist" role="region" aria-labelledby="account-checklist-title">
      <div className="account-checklist-head">
        <h2 id="account-checklist-title" className="account-checklist-title">Finish your profile</h2>
        <p className="account-checklist-note">Optional, whenever you like.</p>
      </div>
      <ul className="account-checklist-items">
        {items.map((item) => (
          <li key={item.id}><Link href={item.href} className="account-checklist-link">{item.label}</Link></li>
        ))}
      </ul>
      {error && <p role="alert" className="account-checklist-error">{error}</p>}
      <div className="account-checklist-actions">
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void dismiss()}>
          {busy ? 'Closing…' : 'Hide this'}
        </Button>
      </div>
    </Card>
  )
}
