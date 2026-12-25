'use client'

// What opens an artist or venue page (FT-0377): one sentence about the viewer, then their first, latest and next show, each with its
// poster and number. Everything comes from the shows the page already holds (lib/entity-history.ts); the full list is Past shows below.

import { useId, type ReactNode } from 'react'
import Link from '@/components/PressLink'
import { Target } from 'lucide-react'
import { openMyHistory } from '@/components/detail/ShowHistory'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import { ActionButton } from '@/components/ui/button'
import { artistShowBilling, venuePath } from '@/lib/entities'
import { goalLine, historyHighlights, historySentence, ordinal, setsLine, shortDay, writtenDay, type ArtistGoal, type EntityKind, type PersonalHistory as History } from '@/lib/entity-history'
import type { PersonalStats } from '@/lib/entity-stats'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { showPlace } from '@/lib/place-label'
import { showPath } from '@/lib/show-share'
import type { Show } from '@/lib/types'
import './entity-page.css'

/** The heading of the list the "N more" tile leads to. */
export const PAST_SHOWS_ID = 'past-shows'
const ROLES = { Headliner: null, Support: 'opening', 'Local support': 'as local support' } as const

const ShowLink = ({ show }: { show: Show }) => <Link href={showPath(show)} prefetch={false}>{show.title}</Link>
const VenueLink = ({ show }: { show: Show }) => (show.venue_id
  ? <Link href={venuePath({ id: show.venue_id, slug: show.venue_slug })} prefetch={false}>{show.venue}</Link>
  : show.venue)

export function PersonalHistory({ kind, id, name, history, goals = [], sets }: {
  kind: EntityKind
  /** The artist or venue. */
  id: string
  name: string
  history: History<Show>
  /** An artist page: the viewer's running goals for this artist. */
  goals?: readonly ArtistGoal[]
  /** An artist page: the viewer's sets, shown only when they say more than the number of shows. */
  sets?: PersonalStats['sets']
}) {
  const headingId = useId()
  const wide = useMediaQuery('(min-width: 760px)')
  const { shown, folded, next } = historyHighlights(history, wide ? 5 : 3)
  const { seen, missed, soonest } = history
  const setText = seen.length > 0 ? setsLine(sets) : null

  const tile = (show: Show, nth: number, planned = false) => {
    const billing = kind === 'artist' ? artistShowBilling(show, id) : null
    const role = billing && ROLES[billing]
    return (
      <li key={show.id} data-planned={planned ? '' : undefined}>
        <Link href={showPath(show)} className="entity-highlight" prefetch={false}>
          <ProfilePoster show={{ id: show.id, title: show.title, venue: show.venue, city: showPlace(show), poster_url: show.poster_url }} sizes="(min-width: 1100px) 88px, (min-width: 760px) 19vw, 30vw" eager />
          <span className="entity-highlight-text">
            <b>{planned && <span className="sr-only">Upcoming, would be your </span>}{ordinal(nth)}{planned && <span aria-hidden="true">?</span>}<span className="sr-only">: </span></b>
            <span className="entity-highlight-name">{kind === 'artist' ? show.venue : show.title}</span>
            <span className="entity-highlight-when">{shortDay(show)}{role && `, ${role}`}</span>
          </span>
        </Link>
      </li>
    )
  }

  let lead: ReactNode = null
  if (seen.length === 0) {
    const plan = history.next
    lead = kind === 'artist' ? (
      <>
        {plan && <><ShowLink show={plan} /> at <VenueLink show={plan} />. </>}
        {!plan && soonest && <>The next chance is {writtenDay(soonest)} at <VenueLink show={soonest} />. </>}
        {missed && <>You were at <ShowLink show={missed} />, but marked that you didn’t see their set.</>}
      </>
    ) : plan ? <><ShowLink show={plan} />. Your Passport stamp is inked once you’ve been.</>
      : soonest && <>The next show here is <ShowLink show={soonest} /> on {writtenDay(soonest)}.</>
    if (kind === 'artist' && !plan && !soonest && !missed) lead = null
  }

  return (
    <section className="entity-you" aria-labelledby={headingId}>
      <div className="entity-you-head">
        <h2 id={headingId} className="entity-say">{historySentence(kind, name, history)}</h2>
        {goals.map((goal) => (
          <Link key={goal.id} href="/profile/goals" className="entity-goal" prefetch={false}><Target aria-hidden="true" /><span>{goalLine(goal)}</span></Link>
        ))}
      </div>
      {setText && <p className="entity-sets">{setText}</p>}
      {shown.length > 0 && (
        <ul className="entity-highlights" data-few={shown.length + (next ? 1 : 0) <= 2 ? '' : undefined} data-folded={folded > 0 ? '' : undefined} aria-label={kind === 'artist' ? `Your shows with ${name}` : 'Your shows here'}>
          {shown.map(({ show, nth }, index) => (index === 0 && folded > 0
            ? [tile(show, nth), (
              <li key="more" className="entity-fold-item">
                <ActionButton type="button" variant="secondary" className="entity-fold" onClick={() => openMyHistory(PAST_SHOWS_ID)}>
                  <span><b>{folded}</b> more</span><span className="sr-only">: see all {seen.length} in Past shows</span>
                </ActionButton>
              </li>
            )]
            : tile(show, nth)))}
          {next && tile(next.show, next.nth, true)}
        </ul>
      )}
      {lead && <p className="entity-lead">{lead}</p>}
    </section>
  )
}
