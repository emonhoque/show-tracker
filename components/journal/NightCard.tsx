'use client'

import { useEffect, useState } from 'react'
import { ChevronRight, Lock, NotebookPen } from 'lucide-react'
import { CardPicture } from '@/components/journal/CardPicture'
import { JournalLink, useFollowsChanges } from '@/components/journal/JournalHost'
import { Skeleton } from '@/components/ui/skeleton'
import { serverJournal, type CardSummary } from '@/lib/journal/client'
import { mayHaveDrafts, type Draft } from '@/lib/journal/drafts'
import { onShelfForgotten, readShelf, shelved } from '@/lib/journal/shelf'
import './journal.css'

interface Found { card?: CardSummary; draft?: Draft; possible: boolean }

/** On a past show's page, "Your night": the member's card for it, or the way to make one. Where the Journal cannot be read, nothing. */
export function NightCard({ member, showId }: { member: string; showId: string }) {
  const [found, setFound] = useState<Found | null | undefined>(() => { const card = shelved(member)?.cards.find((one) => one.showId === showId); return card && !mayHaveDrafts() ? { card, possible: true } : undefined })
  const [asked, setAsked] = useState(0)
  useFollowsChanges()
  // "I went" was just pressed, or the show was changed: whether it can have a card is asked again.
  useEffect(() => onShelfForgotten(() => setAsked((n) => n + 1)), [])
  useEffect(() => {
    let left = false
    async function read(): Promise<Found> {
      // The code that opens drafts comes only where there may be one.
      const drafts = mayHaveDrafts() ? await (await import('@/lib/journal/open')).readUnfinished(member, serverJournal) : []
      const { cards, shows } = await readShelf(member, serverJournal), card = cards.find((one) => one.showId === showId)
      return { card, draft: drafts.find((one) => one.showId === showId), possible: Boolean(card) || shows.some((one) => one.showId === showId) }
    }
    void read().catch(() => null).then((next) => { if (!left) setFound(next) })
    return () => { left = true }
  }, [asked, member, showId])

  if (found === undefined) return <div className="jg-night" role="status" aria-label="Looking for your card"><Skeleton className="h-15 w-12 rounded-sm" /><Skeleton className="h-4 w-32" /></div>
  if (!found || !(found.possible || found.draft)) return null
  const { card, draft } = found
  return (
    <JournalLink className="jg-night" to={draft ? { at: 'edit', id: draft.cardId } : card ? { at: 'card', id: card.id } : { at: 'new', showId }}>
      {card ? <CardPicture id={card.id} url={card.previewUrl} facts={card.facts} eager /> : <span className="jg-night-blank" aria-hidden="true"><NotebookPen /></span>}
      <span>
        <b>{draft ? (card ? 'Finish the changes to your card' : 'Finish your card') : card ? 'Your card' : 'Make a card'}</b>
        <small><Lock aria-hidden="true" />Only you can see it.</small>
      </span>
      <ChevronRight aria-hidden="true" />
    </JournalLink>
  )
}
