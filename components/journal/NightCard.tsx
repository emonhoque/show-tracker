'use client'

import { useEffect, useState } from 'react'
import { ChevronRight, Lock, NotebookPen } from 'lucide-react'
import { CardPicture } from '@/components/journal/CardPicture'
import { JournalLink, useFollowsChanges } from '@/components/journal/JournalHost'
import { Skeleton } from '@/components/ui/skeleton'
import { serverJournal, type CardSummary } from '@/lib/journal/client'
import { mayHaveDrafts, type Draft } from '@/lib/journal/drafts'
import { onShelfForgotten, shelved } from '@/lib/journal/shelf'
import './journal.css'

interface Found { card?: CardSummary | null; draft?: Draft }

/** On the page of a show the member went to, "Your night": their card for it, or the way to make one. Where the Journal cannot be read, nothing.
 * Without `offered` the show did not take place (yet): only a card that exists is shown, and a draft without one waits in the Journal. */
export function NightCard({ member, showId, offered }: { member: string; showId: string; offered: boolean }) {
  const [found, setFound] = useState<Found | null | undefined>(() => { const card = shelved(member)?.cards.find((one) => one.showId === showId); return card && !mayHaveDrafts() ? { card } : undefined })
  const [asked, setAsked] = useState(0)
  useFollowsChanges()
  // "I went" was just pressed, or the show was changed: its card is asked for again.
  useEffect(() => onShelfForgotten(() => setAsked((n) => n + 1)), [])
  useEffect(() => {
    let left = false
    async function read(): Promise<Found> {
      // The code that opens drafts comes only where there may be one.
      const drafts = mayHaveDrafts() ? await (await import('@/lib/journal/open')).readUnfinished(member, serverJournal) : []
      // One card, not the whole Journal, unless that is here already.
      const shelf = shelved(member), card = shelf ? shelf.cards.find((one) => one.showId === showId) : await serverJournal.cardOfShow(showId)
      return { card, draft: drafts.find((one) => one.showId === showId) }
    }
    void read().catch(() => null).then((next) => { if (!left) setFound(next) })
    return () => { left = true }
  }, [asked, member, showId])

  if (!offered && !found?.card) return null
  if (found === undefined) return <div className="jg-night" role="status" aria-label="Looking for your card"><Skeleton className="h-15 w-12 rounded-sm" /><Skeleton className="h-4 w-32" /></div>
  if (!found) return null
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
