'use client'

// Badges a corrected show date made possible (FT-0404, DEC-957): nobody gets one before an administrator says yes. Shown above the venues only while some wait.
import { useEffect, useState } from 'react'
import { useToast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { countLabel } from '@/lib/admin-directories'
import { failureText } from '@/lib/failure-text'
import type { HeldBadge } from '@/lib/venue-dates/held'
import './admin-directories.css'

export function HeldBadges() {
  const { showToast } = useToast()
  const [badges, setBadges] = useState<HeldBadge[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => {
    const request = new AbortController()
    fetch('/api/venues/held-badges', { cache: 'no-store', signal: request.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (!request.signal.aborted && Array.isArray(data?.badges)) setBadges(data.badges) })
      .catch(() => {})
    return () => request.abort()
  }, [])
  const waiting = badges.filter((badge) => badge.awarded === null)
  if (waiting.length === 0) return null

  const answer = async (badge: HeldBadge, award: boolean) => {
    setBusy(badge.id)
    try {
      const response = await fetch('/api/venues/held-badges', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: badge.id, award }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok && response.status !== 409) throw new Error(data.error || 'Your answer could not be saved.')
      setBadges((now) => now.map((row) => (row.id === badge.id ? { ...row, awarded: award } : row)))
      showToast(response.ok
        ? { title: award ? 'Badge allowed' : 'Badge not awarded', description: `${badge.member ?? 'A member'}: ${badge.badge}${award ? '. It arrives the next time their badges are checked.' : ''}`, type: 'success', duration: 5000 }
        : { title: 'Answered already', description: data.error, type: 'info', duration: 5000 })
    } catch (caught) {
      showToast({ title: 'Not saved', description: failureText(caught, 'Your answer could not be saved.'), type: 'error' })
    } finally {
      setBusy(null)
    }
  }
  return (
    <Disclosure as="h2" title={`${countLabel(waiting.length, 'badge')} waiting for your answer`} summary="A corrected show date made them possible.">
      <ul className="admin-cards">
        {waiting.map((badge) => (
          <li key={badge.id} className="admin-card">
            <p className="admin-card-title">{badge.badge}{badge.scope_year ? ` ${badge.scope_year}` : ''}</p>
            <p className="admin-card-lede">{badge.member ?? 'A member'} · {badge.shows.join(', ')}</p>
            <div className="admin-card-actions">
              <Button variant="outline" disabled={busy !== null} onClick={() => void answer(badge, false)}>Do not award</Button>
              <Button loading={busy === badge.id} disabled={busy !== null && busy !== badge.id} onClick={() => void answer(badge, true)}>Award</Button>
            </div>
          </li>
        ))}
      </ul>
    </Disclosure>
  )
}
