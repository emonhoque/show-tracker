'use client'

import Link from '@/components/PressLink'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { useToast } from '@/components/ui/toast'
import { artistPath } from '@/lib/entities'
import { failureText } from '@/lib/failure-text'

// WP-02 (B-91, MIG-053): the administrator's review of members' "this is a different artist" choices. A member who adds
// a Spotify artist next to a same-name artist without a Spotify profile says they are different acts; the choice is
// recorded and waits here. Keep separate confirms it; Dismiss closes it without further action. Neither changes any
// artist. Nothing renders when nothing is waiting. Consolidating two identities is not offered here.

interface Candidate { id: string; name: string; disambiguation: string | null; tier: string; lineup_count: number }
interface Decision {
  id: string
  created_at: string
  spotify_id: string
  artist_id: string | null
  artist_name: string | null
  artist_slug: string | null
  artist_disambiguation: string | null
  decided_by_name: string | null
  candidates: Candidate[]
}

export function IdentityDecisions({ mayMerge }: { mayMerge: boolean }) {
  const { showToast } = useToast()
  const [decisions, setDecisions] = useState<Decision[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    void (async () => {
      try {
        const response = await fetch('/api/artists/identity-decisions?status=open', { cache: 'no-store' })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || 'Could not load the decisions.')
        if (!current) return
        setDecisions(Array.isArray(data.decisions) ? data.decisions : [])
        setError('')
      } catch (caught) {
        if (current) setError(failureText(caught, 'Could not load the decisions.'))
      }
    })()
    return () => { current = false }
  }, [attempt])
  const reload = () => setAttempt((value) => value + 1)

  const review = async (decision: Decision, action: 'keep_separate' | 'dismiss') => {
    setBusyId(decision.id)
    try {
      const response = await fetch(`/api/artists/identity-decisions/${decision.id}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not save the review.')
      setDecisions((current) => current.filter((item) => item.id !== decision.id))
      showToast({ title: action === 'keep_separate' ? 'Kept separate' : 'Dismissed', description: 'The decision was closed.', type: 'success', duration: 3000 })
    } catch (caught) {
      showToast({ title: 'Not saved', description: failureText(caught, 'Could not save the review.'), type: 'error', duration: 4000 })
      reload()
    } finally {
      setBusyId(null)
    }
  }

  if (error) return <p role="alert" className="text-sm text-danger">{error}</p>
  if (decisions.length === 0) return null
  return (
    <div data-testid="identity-decisions">
    <Disclosure as="h3" defaultOpen title={decisions.length === 1 ? '1 artist choice to review' : `${decisions.length} artist choices to review`}>
      <p className="admin-card-lede">
        A member added a Spotify artist next to an artist with the same name and no Spotify profile, and said they are different.
        Confirm it, or dismiss it if nothing more is needed.{mayMerge && ' If they are the same act, use “Merge with another artist…” in the artist’s menu below.'}
      </p>
      <ul className="grid gap-3">
        {decisions.map((decision) => (
          <li key={decision.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 text-sm">
              {decision.artist_id
                ? <Link href={artistPath({ id: decision.artist_id, slug: decision.artist_slug })} className="font-medium underline">{decision.artist_name}</Link>
                : <span className="font-medium">An artist that was later removed</span>}
              {decision.artist_disambiguation ? ` (${decision.artist_disambiguation})` : ''}
              <span className="block text-xs text-muted-foreground">
                {decision.decided_by_name ?? 'A member'} said it differs from{' '}
                {decision.candidates.map((candidate, index) => (
                  <span key={candidate.id}>{index > 0 && ', '}{candidate.name}{candidate.disambiguation ? ` (${candidate.disambiguation})` : ''}</span>
                ))}
              </span>
            </span>
            <span className="flex gap-2">
              <Button type="button" size="sm" variant="outline" disabled={busyId === decision.id} aria-label={`Dismiss the choice about ${decision.artist_name ?? 'a removed artist'}`} onClick={() => void review(decision, 'dismiss')}>Dismiss</Button>
              <Button type="button" size="sm" disabled={busyId === decision.id} aria-label={`Keep ${decision.artist_name ?? 'the artist'} separate`} onClick={() => void review(decision, 'keep_separate')}>Keep separate</Button>
            </span>
          </li>
        ))}
      </ul>
    </Disclosure>
    </div>
  )
}
