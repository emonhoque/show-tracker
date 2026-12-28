'use client'

import { useMemo } from 'react'
import { Plus } from 'lucide-react'
import { PosterPicture } from '@/components/studio/Drawn'
import { StudioLink, useShelf, useStudioHost } from '@/components/studio/StudioHost'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { billFromSeen, billWords, newFestival } from '@/lib/studio/festival'
import { openingProblem } from '@/lib/studio/problems'
import { seenArtists } from '@/lib/studio/wall'

/** Every festival the member has begun, the newest first. */
export function FestivalList() {
  const { shelf, problem, again } = useShelf(), { go } = useStudioHost(), festivals = shelf?.studio.festivals
  if (problem) return <ErrorState title="Studio could not be opened" description={openingProblem(problem)} onRetry={again} />
  if (!festivals) return <div className="st-festivals" role="status" aria-label="Opening your festivals">{[0, 1].map((i) => <Skeleton key={i} className="aspect-[4/5] w-full rounded-sm" />)}</div>
  if (!festivals.length) return (
    <section className="st-beginning">
      <NewFestivalSheet decorative />
      <h2>Put together the festival you would travel for.</h2>
      <p>Any artist, any order, on a poster. It stays apart from your shows and counts.</p>
      <Button onClick={() => go({ at: 'festival' })}><Plus aria-hidden="true" />Make a festival</Button>
    </section>
  )
  return (
    <>
      <Button className="self-start" onClick={() => go({ at: 'festival' })}><Plus aria-hidden="true" />New festival</Button>
      <ul className="st-festivals">
        {festivals.map(({ id, document }) => (
          <li key={id}><StudioLink to={{ at: 'festival', id }}><PosterPicture festival={document} decorative /><b>{document.name.trim() || 'Untitled'}</b><small>{billWords(document)}</small></StudioLink></li>
        ))}
      </ul>
    </>
  )
}

/** A poster as it could be, from the artists the member has seen. */
export function NewFestivalSheet({ decorative }: { decorative?: boolean }) {
  const { shelf } = useShelf(), shows = shelf?.studio.shows
  const festival = useMemo(() => ({ ...billFromSeen({ ...newFestival(), name: 'Dream festival' }, seenArtists(shows ?? []).slice(0, 14)), design: 'dusk' as const }), [shows])
  return <PosterPicture festival={festival} decorative={decorative} />
}
