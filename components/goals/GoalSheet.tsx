'use client'

import Link from '@/components/PressLink'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, focusDialogTitle } from '@/components/ui/dialog'
import type { GoalPageGoal, PagePiece } from '@/lib/goal-page'
import { fullDay, periodNote } from '@/lib/goal-words'
import { goalTitle } from '@/lib/goals'
import { showPath } from '@/lib/show-share'
import { Face, type GoalPictures } from './GoalProof'

/** What one goal counted, newest first, and what the member's own plans would add. Every line opens its show. */
export function GoalSheet({ goal, pictures, onClose, onEdit, onRemove }: {
  goal: GoalPageGoal | null
  pictures: GoalPictures
  onClose: () => void
  onEdit: (goal: GoalPageGoal) => void
  onRemove: (goal: GoalPageGoal) => void
}) {
  return (
    <Dialog open={goal !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      {goal && (
        <DialogContent size="form" onOpenAutoFocus={focusDialogTitle}>
          <DialogHeader>
            <DialogTitle tabIndex={-1}>{goalTitle(goal, goal.artist_name)}</DialogTitle>
            <DialogDescription>{goal.current.toLocaleString('en-US')} of {goal.target.toLocaleString('en-US')}. {periodNote(goal, pictures.now)}.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {goal.counted.length === 0 ? <p className="goal-note">Nothing has counted yet.</p>
              : <Pieces label="What counted" pieces={[...goal.counted].reverse()} pictures={pictures} />}
            {goal.current > goal.counted.length && <p className="goal-note goal-pieces-more">The latest {goal.counted.length} of {goal.current.toLocaleString('en-US')}.</p>}
            {goal.ahead.length > 0 && <>
              <h3 className="goal-pieces-heading">Ahead, if you go</h3>
              <Pieces label="Ahead, if you go" pieces={goal.ahead} pictures={pictures} />
            </>}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onRemove(goal)}>Remove</Button>
            <Button type="button" variant="outline" onClick={() => onEdit(goal)}>Edit goal</Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  )
}

function Pieces({ label, pieces, pictures }: { label: string; pieces: PagePiece[]; pictures: GoalPictures }) {
  return (
    <ul className="goal-pieces" aria-label={label}>
      {pieces.map((piece) => {
        const show = pictures.shows[piece.show]
        const name = piece.artist ? pictures.artists[piece.artist]?.name : piece.place ?? show.title
        return (
          <li key={piece.show + (piece.artist ?? '')}>
            <Link href={showPath(show)}>
              {piece.artist ? <Face piece={piece} pictures={pictures} small /> : <ProfilePoster show={show} sizes="48px" />}
              <span><b>{name}</b><small>{[fullDay(show), piece.place === show.venue ? null : show.venue].filter(Boolean).join(', ')}</small></span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
