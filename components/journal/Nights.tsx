'use client'

import Image from 'next/image'
import { useCallback, useMemo, useState } from 'react'
import { GeneratedShowArt } from '@/components/artwork/GeneratedShowArt'
import { SearchField } from '@/components/ui/search-field'
import Link from '@/components/PressLink'
import { placeHref } from '@/components/journal/JournalHost'
import type { CardShow } from '@/lib/journal/client'
import type { Draft } from '@/lib/journal/drafts'
import { penOf } from '@/lib/journal/draw/canvas'
import { dayWords, placeOf } from '@/lib/journal/facts'

/** A night without a finished card: a show the member went to, or a draft. */
export interface Night { key: string; facts: CardShow['facts']; posterUrl: string | null; draft?: Draft; showId: string | null }

/** Drafts first, then the shows without a card, the newest first. */
export function nightsOf(shows: readonly CardShow[], drafts: readonly Draft[]): Night[] {
  const begun = drafts.filter(({ baseRevision }) => baseRevision === 0), taken = new Set(begun.map(({ showId }) => showId))
  return [
    ...begun.map((draft) => ({ key: draft.cardId, facts: draft.facts, posterUrl: draft.posterUrl ?? null, draft, showId: draft.showId })),
    ...shows.filter(({ showId }) => !taken.has(showId)).map(({ showId, facts, posterUrl }) => ({ key: showId, facts, posterUrl, showId })),
  ]
}
export const nightPlace = ({ draft, showId }: Night) => (draft ? { at: 'edit', id: draft.cardId } as const : { at: 'new', showId: showId ?? undefined } as const)

/** The draft as it was left, else the show's poster. */
export function NightPicture({ night: { draft, facts, posterUrl, showId } }: { night: Night }) {
  const [failed, setFailed] = useState(false), picture = draft?.picture
  const show = useCallback((canvas: HTMLCanvasElement | null) => {
    if (canvas && picture) void createImageBitmap(new Blob([picture], { type: 'image/jpeg' })).then((image) => { penOf(canvas).drawImage(image, 0, 0, canvas.width, canvas.height); image.close() }).catch(() => {})
  }, [picture])
  return (
    <span className="jn-picture">
      {picture ? <canvas ref={show} width={324} height={405} aria-hidden="true" />
        : posterUrl && !failed ? <Image src={posterUrl} alt="" fill sizes="118px" draggable={false} onError={() => setFailed(true)} />
        : <GeneratedShowArt id={showId} title={facts.showName} venue={facts.venue} city={facts.city} />}
    </span>
  )
}

const SEARCH_FROM = 13
const plain = (text: string) => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** "Which night?": every show that can get a card, or whatever `hrefOf` leads to. */
export function NightList({ nights, onChoose, hrefOf = (night) => placeHref(nightPlace(night)) }: { nights: readonly Night[]; onChoose?: () => void; hrefOf?: (night: Night) => string }) {
  const [query, setQuery] = useState('')
  const found = useMemo(() => {
    const words = plain(query).split(/\s+/).filter(Boolean)
    return words.length ? nights.filter(({ facts }) => { const all = plain([facts.showName, facts.venue, facts.city, dayWords(facts.day).long, ...facts.artists].join(' ')); return words.every((word) => all.includes(word)) }) : nights
  }, [nights, query])
  return (
    <div className="jn-list">
      {nights.length >= SEARCH_FROM && <SearchField label="Search your shows" placeholder="Show, artist, place or month" value={query} onValueChange={setQuery} />}
      {found.length === 0 ? <p className="jn-none" role="status">No show matches your search.</p> : (
        <ul>
          {found.map((night) => (
            <li key={night.key}>
              <Link href={hrefOf(night)} onClick={onChoose}>
                <NightPicture night={night} />
                <span><b>{night.facts.showName}</b><small>{dayWords(night.facts.day).long}</small><small>{night.draft ? <em>Draft, not finished</em> : placeOf(night.facts)}</small></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
