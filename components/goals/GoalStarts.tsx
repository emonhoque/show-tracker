'use client'

import { ChevronRight } from 'lucide-react'
import { useFeature } from '@/components/features/FeatureVisibility'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import { Button } from '@/components/ui/button'
import type { TemplateStart } from '@/lib/goal-page'
import { GOAL_TEMPLATES } from '@/lib/goals'
import { Face, type GoalPictures } from './GoalProof'

/**
 * The Goals page of a member without goals: the same suggestions the form starts from, each with where the member already stands and the
 * latest things it would count. Choosing one opens the form filled in; nothing is created until it is saved.
 */
export function GoalStarts({ starts, pictures, onStart }: { starts: TemplateStart[]; pictures: GoalPictures; onStart: (template: string | null) => void }) {
  const listing = useFeature('bucket_list')
  const faces = starts.find((start) => start.latest.some((piece) => piece.artist))?.latest ?? []
  return (
    <div className="goal-first">
      <h2>What would you like to do next?</h2>
      <p className="goal-note">Pick one and change anything about it. Only you see your goals.</p>
      <ul className="goal-starts">
        {GOAL_TEMPLATES.map((template, index) => {
          if (template.kind === 'bucket_list' && !listing) return null
          const { count, latest } = starts[index] ?? { count: 0, latest: [] }
          const pieces = template.kind === 'artist' ? faces : latest
          return (
            <li key={template.label}>
              <button type="button" onClick={() => onStart(template.label)}>
                <span className="goal-start-pictures" aria-hidden="true">
                  {pieces.length > 0
                    ? pieces.map((piece) => <span key={piece.show + (piece.artist ?? '')}>{piece.artist ? <Face piece={piece} pictures={pictures} small /> : <ProfilePoster show={pictures.shows[piece.show]} sizes="48px" />}</span>)
                    : [0, 1, 2].map((blank) => <span key={blank} data-open="" />)}
                </span>
                <span><b>{template.label}</b>
                  <small>{template.kind === 'artist' ? 'You choose who' : count >= template.target ? 'You’ve already done this one' : count > 0 ? `You’re already at ${count}` : 'Starts from zero'}</small></span>
                <ChevronRight aria-hidden="true" />
              </button>
            </li>
          )
        })}
      </ul>
      <Button type="button" variant="outline" onClick={() => onStart(null)}>Start from scratch</Button>
    </div>
  )
}
