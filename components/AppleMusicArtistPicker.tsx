'use client'

import { ExternalLink } from 'lucide-react'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { matchKey } from '@/lib/apple-music-matching'
import type { AppleMusicCandidate } from '@/lib/apple-music'
import './apple-music-picker.css'

// MAINT-20: the one Apple Music candidate list, shared by the artist Apple Music dialog and Bulk matching. Apple gives a
// name, an identifier, a profile link and (sometimes) a primary genre, nothing more, so that is all it shows. Nothing is
// ever pre-selected here (the matcher decides what a strong suggestion is), a matching name is only a label, and a profile
// another artist already holds cannot be chosen. Selection is a native radio group.

export function AppleCandidateList({ name, candidates, value, onChange, groupName, legend, ownerId }: {
  /** The name being matched, so a same-name result is labelled (never chosen for the administrator). */
  name: string
  candidates: readonly AppleMusicCandidate[]
  value: string | null
  onChange: (candidate: AppleMusicCandidate) => void
  groupName: string
  legend: string
  /** The Show Tracker artist being edited: a profile it already holds is not "taken". */
  ownerId?: string
}) {
  const same = matchKey(name)
  return (
    <fieldset className="apple-candidates">
      <legend className="sr-only">{legend}</legend>
      {candidates.map((candidate) => {
        const selected = value === candidate.id
        const id = `${groupName}-${candidate.id}`
        const holder = candidate.show_tracker && candidate.show_tracker.id !== ownerId ? candidate.show_tracker : null
        return (
          <div key={candidate.id} className="apple-candidate" data-selected={selected} data-taken={Boolean(holder)} data-focus-proxy="">
            <label htmlFor={id}>
              <input id={id} type="radio" name={groupName} checked={selected} disabled={Boolean(holder)} onChange={() => onChange(candidate)} />
              <span className="apple-candidate-glyph" aria-hidden="true"><AppleMusicIcon /></span>
              <span className="apple-candidate-text">
                <span className="apple-candidate-name">{candidate.name}</span>
                <span className="apple-candidate-meta">
                  <span>{candidate.genre ?? 'No genre listed'}</span>
                  {matchKey(candidate.name) === same && <Badge variant="outline">Same name</Badge>}
                  {holder && <Badge variant="info">Already linked to “{holder.artist_name}”</Badge>}
                </span>
              </span>
            </label>
            <Button variant="link" size="sm" asChild className="apple-candidate-open">
              <a href={candidate.profile_url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${candidate.name} on Apple Music (opens in a new tab)`}>
                Open on Apple Music<ExternalLink aria-hidden="true" />
              </a>
            </Button>
          </div>
        )
      })}
    </fieldset>
  )
}
