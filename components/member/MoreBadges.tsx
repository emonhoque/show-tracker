'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { ProfileMedal } from '@/components/member/MemberIntro'
import { ActionButton, Button } from '@/components/ui/button'
import type { MemberProfileBadge, MemberProfileData } from '@/lib/member-profile-read'

/** The full list, once it has been read, and whether it is open. The page keeps it for Back. */
export interface BadgeList { open: boolean; all: MemberProfileBadge[] | null }

interface Props {
  memberId: string
  badges: MemberProfileData['badges']
  list: BadgeList
  onList: (next: BadgeList) => void
}

/**
 * How many badges the member has earned, and the latest of them that are not beside the name already. The full list, those three included
 * so that it is as long as the number says, is read when it is asked for. With few badges everything is here and nothing is asked.
 */
export function MoreBadges({ memberId, badges, list, onList }: Props) {
  const [details, setDetails] = useState(false)
  const [state, setState] = useState<'ready' | 'loading' | 'failed'>('ready')
  const listId = useId()
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  const partial = badges.featured.length + badges.more.length < badges.total
  const all = partial && list.open ? list.all : null
  const shown = all ?? badges.more

  const showAll = async () => {
    if (state === 'loading') return
    if (list.all) return onList({ ...list, open: true })
    const abort = new AbortController()
    request.current = abort
    setState('loading')
    try {
      const response = await fetch(`/api/members/${memberId}/badges`, { signal: abort.signal })
      if (!response.ok) throw new Error('badges')
      const read = await response.json() as { badges: MemberProfileBadge[] }
      // They were earned a moment ago, so an empty answer is a failure to read them.
      if (!read.badges?.length) throw new Error('badges')
      setState('ready')
      onList({ open: true, all: read.badges })
    } catch {
      if (!abort.signal.aborted) setState('failed')
    }
  }

  const note = all ? 'Newest first' : partial ? 'Earned most recently' : badges.more.length === 1 ? 'The other one' : `The other ${badges.more.length}, newest first`
  return (
    <section className="member-section" aria-labelledby="member-badges">
      <div className="member-section-head">
        <h2 id="member-badges">{(all?.length ?? badges.total).toLocaleString('en-US')} badges</h2>
        <Button type="button" variant="link" aria-expanded={details} aria-controls={listId} onClick={() => setDetails(!details)}>
          {details ? 'Hide details' : shown.length === 1 ? 'What is it for?' : 'What are they for?'}
        </Button>
      </div>
      <p className="member-quiet member-badges-note">{note}</p>
      <ul id={listId} className="member-badges" data-open={details ? '' : undefined} data-recent={partial && !all ? '' : undefined}>
        {shown.map((badge) => (
          <li key={badge.id}>
            <ProfileMedal badge={badge} size={56} />
            <span>
              <b>{badge.name}</b>
              {details ? <span>{badge.description}{badge.years.length > 0 && ` ${badge.years.join(', ')}`}</span>
                : badge.years.length > 0 && <span>{badge.years.length} {badge.years.length === 1 ? 'year' : 'years'}</span>}
            </span>
          </li>
        ))}
      </ul>
      {partial && (
        <div className="member-badges-more">
          {state === 'failed' && !all && <p role="alert">The other badges could not be loaded.</p>}
          {/* One button in one place, so the keyboard stays on it. */}
          <ActionButton type="button" loading={state === 'loading'} aria-expanded={!!all} aria-controls={listId}
            onClick={() => (all ? onList({ ...list, open: false }) : void showAll())}>
            {all ? 'Show fewer' : state === 'failed' ? 'Try again' : `Show all ${badges.total.toLocaleString('en-US')} badges`}
          </ActionButton>
        </div>
      )}
    </section>
  )
}
