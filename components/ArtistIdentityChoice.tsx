'use client'

import Link from '@/components/PressLink'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { artistPath } from '@/lib/entities'

// WP-02 (B-91): the one place the "this name may already exist" choice is made. The server decides whether a choice is
// needed (it answers 409 `choice_required` and creates nothing); this hook shows the candidates it returned, asks, and
// repeats the same request with the person's decision. No screen matches names on its own.

interface ChoiceCandidate {
  id: string
  artist_name: string
  disambiguation: string | null
  slug: string | null
  tier: 'same_name' | 'close_name'
  lineup_count: number
}
interface ChoiceBody { code: 'choice_required'; candidates: ChoiceCandidate[]; can_link?: boolean }
type Pending = { body: ChoiceBody; resolve: (choice: Choice) => void }
type Choice = { decision: 'separate'; acknowledged: string[] } | { decision: 'link'; acknowledged: string[]; link_artist_id: string } | null

const label = (candidate: ChoiceCandidate) => candidate.disambiguation ? `${candidate.artist_name} (${candidate.disambiguation})` : candidate.artist_name
const shows = (count: number) => count === 1 ? 'on 1 show' : count > 1 ? `on ${count} shows` : 'on no shows yet'

/**
 * `submit` posts JSON (`PATCH` for an edit) and returns the final Response, or `null` when the person cancelled the choice. Render `dialog`
 * next to the component that calls it.
 */
export function useArtistIdentityChoice(): {
  submit: (url: string, body: Record<string, unknown>, method?: 'POST' | 'PATCH') => Promise<Response | null>
  dialog: ReactNode
} {
  const [pending, setPending] = useState<Pending | null>(null)
  const settled = useRef(false)

  const ask = useCallback((body: ChoiceBody) => new Promise<Choice>((resolve) => {
    settled.current = false
    setPending({ body, resolve })
  }), [])

  const submit = useCallback(async (url: string, body: Record<string, unknown>, method: 'POST' | 'PATCH' = 'POST'): Promise<Response | null> => {
    let decision: Record<string, unknown> | undefined
    // A candidate can appear between the person looking and the server checking again; the server then asks again.
    for (let round = 0; round < 3; round++) {
      const response = await fetch(url, {
        method, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(decision ? { ...body, decision } : body),
      })
      if (response.status !== 409) return response
      const data = await response.clone().json().catch(() => null) as ChoiceBody | null
      if (!data || data.code !== 'choice_required') return response
      const choice = await ask(data)
      if (!choice) return null
      decision = choice
    }
    return fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  }, [ask])

  const close = (choice: Choice) => {
    if (!pending || settled.current) return
    settled.current = true
    pending.resolve(choice)
    setPending(null)
  }

  const candidates = pending?.body.candidates ?? []
  const same = candidates.filter((c) => c.tier === 'same_name')
  const acknowledged = candidates.map((c) => c.id)

  const dialog = (
    <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) close(null) }}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>This artist may already be here</DialogTitle>
          <DialogDescription>
            Show Tracker already has {same.length === 1 ? 'an artist' : 'artists'} with this name and no Spotify profile. Adding the Spotify artist
            creates a separate artist. Check first, then choose.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="grid gap-2" data-testid="identity-candidates">
            {candidates.map((candidate) => (
              <li key={candidate.id} className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-border px-3 py-2">
                <span className="min-w-0">
                  <Link href={artistPath(candidate)} className="font-medium underline" target="_blank" rel="noreferrer">{label(candidate)}</Link>
                  <span className="block text-xs text-muted-foreground">
                    {candidate.tier === 'same_name' ? 'Same name' : 'Close name'} · No Spotify profile · {shows(candidate.lineup_count)}
                  </span>
                </span>
                {pending?.body.can_link && (
                  <Button type="button" variant="outline" size="sm" onClick={() => close({ decision: 'link', acknowledged, link_artist_id: candidate.id })}>
                    Use this artist
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            {pending?.body.can_link
              ? 'Use this artist links the Spotify profile to the existing artist, keeping its shows. A different artist is recorded for review.'
              : 'If this is a different artist, say so and it is added as a separate one; an administrator will review the choice. Only an administrator can link a Spotify profile to an existing artist.'}
          </p>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => close(null)}>Cancel</Button>
          <Button type="button" onClick={() => close({ decision: 'separate', acknowledged })}>This is a different artist</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  return { submit, dialog }
}
