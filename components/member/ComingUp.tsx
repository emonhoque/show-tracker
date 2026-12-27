'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import Link from '@/components/PressLink'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { PlanRsvpDialog } from '@/components/member/PlanRsvpDialog'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { venuePath } from '@/lib/entities'
import type { MemberProfileData, ProfilePlan } from '@/lib/member-profile-read'
import { showPath } from '@/lib/show-share'
import { formatUserTime } from '@/lib/time'

/** Plans in the gallery; the rest are in the full list. */
const GALLERY = 12

const MINE = { going: 'You’re going', maybe: 'You said maybe', not_going: 'You’re not going' } as const

interface Props {
  plans: readonly ProfilePlan[]
  viewer: MemberProfileData['viewer']
  /** The full list instead of the gallery. */
  all: boolean
  onAll: (all: boolean) => void
  onAnswer: (showId: string, mine: ProfilePlan['mine']) => void
}

/** The member's upcoming plans: a row of posters that scrolls sideways, and every plan as a list when asked for. */
export function ComingUp({ plans, viewer, all, onAll, onAnswer }: Props) {
  const listId = useId()
  const [asking, setAsking] = useState<ProfilePlan | null>(null)
  const { ref, ends, move } = useSideways()

  const answer = (plan: ProfilePlan) => (
    <span className="member-answers">
      <Badge variant={plan.status === 'going' ? 'success' : 'warning'}>{plan.status === 'going' ? 'Going' : 'Maybe'}</Badge>
      {viewer && (
        <button type="button" className="member-mine" onClick={() => setAsking(plan)} aria-haspopup="dialog"
          aria-label={plan.mine ? `${MINE[plan.mine]}. Change your RSVP for ${plan.title}` : `Are you going to ${plan.title}?`}>
          {plan.mine && <Avatar name={viewer.displayName} url={viewer.avatarUrl} size={20} className="text-[0.5rem]" />}
          {plan.mine ? MINE[plan.mine] : 'Are you going?'}
        </button>
      )}
    </span>
  )

  return (
    <section className="member-section" aria-labelledby="member-coming-up">
      <div className="member-section-head">
        <h2 id="member-coming-up">Coming up</h2>
        <div className="member-head-actions">
          {plans.length > 1 && (all || plans.length > 2) && (
            <Button type="button" variant="link" aria-expanded={all} aria-controls={listId} onClick={() => onAll(!all)}>
              {all ? 'Show posters' : `All ${plans.length} plans`}
            </Button>
          )}
          {!all && (ends.start || ends.end) && (
            <span className="member-arrows">
              <IconButton label="Earlier plans" variant="outline" disabled={!ends.start} onClick={() => move(-1)}><ChevronLeft aria-hidden="true" /></IconButton>
              <IconButton label="Later plans" variant="outline" disabled={!ends.end} onClick={() => move(1)}><ChevronRight aria-hidden="true" /></IconButton>
            </span>
          )}
        </div>
      </div>
      {all ? (
        <ul id={listId} className="member-plan-list">
          {plans.map((plan) => (
            <li key={plan.id}>
              <ProfilePoster show={plan} sizes="48px" />
              <div className="member-show-text">
                <time dateTime={plan.date_time}>{formatUserTime(plan.date_time, '', plan.venue_time_zone)}</time>
                <Link href={showPath(plan)} prefetch={false} className="member-title">{plan.title}</Link>
                <PlanPlace plan={plan} />
              </div>
              {answer(plan)}
            </li>
          ))}
        </ul>
      ) : (
        <ul id={listId} ref={ref} className="member-gallery" data-one={plans.length === 1 ? '' : undefined}>
          {plans.slice(0, GALLERY).map((plan, index) => (
            <li key={plan.id}>
              <Link href={showPath(plan)} prefetch={false}>
                <ProfilePoster show={plan} sizes="190px" eager={index < 3} />
                <span className="member-show-text">
                  <time dateTime={plan.date_time}>{formatUserTime(plan.date_time, '', plan.venue_time_zone)}</time>
                  <span className="member-title">{plan.title}</span>
                </span>
              </Link>
              <PlanPlace plan={plan} />
              {answer(plan)}
            </li>
          ))}
        </ul>
      )}
      {asking && (
        <PlanRsvpDialog key={asking.id} plan={asking} onClose={() => setAsking(null)} onAnswer={(mine) => onAnswer(asking.id, mine)} />
      )}
    </section>
  )
}

const PlanPlace = ({ plan }: { plan: ProfilePlan }) => (
  <p className="member-place">
    {plan.venue_id ? <Link href={venuePath({ id: plan.venue_id })} prefetch={false}>{plan.venue}</Link> : plan.venue} · {plan.city}
  </p>
)

/** Whether a sideways list has more on either side, and a step of about one screen. Touch, trackpad and keyboard scroll it themselves. */
function useSideways() {
  const list = useRef<HTMLUListElement | null>(null)
  const [ends, setEnds] = useState({ start: false, end: false })
  const [node, setNode] = useState<HTMLUListElement | null>(null)
  const ref = useCallback((element: HTMLUListElement | null) => { list.current = element; setNode(element) }, [])
  useEffect(() => {
    if (!node) return
    const check = () => {
      const start = node.scrollLeft > 4
      const end = node.scrollLeft + node.clientWidth < node.scrollWidth - 4
      setEnds((current) => (current.start === start && current.end === end ? current : { start, end }))
    }
    check()
    node.addEventListener('scroll', check, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check)
    observer?.observe(node)
    return () => { node.removeEventListener('scroll', check); observer?.disconnect() }
  }, [node])
  const move = (direction: 1 | -1) => {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    list.current?.scrollBy({ left: direction * list.current.clientWidth * 0.8, behavior: calm ? 'instant' : 'smooth' })
  }
  return { ref, ends, move }
}
