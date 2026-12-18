'use client'

import { Check, DoorOpen, Plus, TriangleAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { clockOf, nowAndNext, overlapsOf, type ScheduleItem } from '@/lib/companion/schedule'
import type { MemberIdentity } from '@/lib/types'

/*
 * A published timetable as one list (FT-0171), shared by Concert Day Mode and Festival Mode. Rows are in time order; the
 * entries on now and next carry a text badge, so the state is never colour alone, and past entries are quieter. Planning
 * controls appear only where the caller passes `planning` (Festival Mode): a plan is the member's own intention, never
 * attendance, and overlapping plans stay allowed with a warning.
 */

export interface SchedulePlanning {
  viewerId: string
  mine: ReadonlySet<string>
  planners: Readonly<Record<string, ReadonlyArray<MemberIdentity>>>
  busy: ReadonlySet<string>
  onToggle: (item: ScheduleItem, planned: boolean) => void
}

/** "You and Ava", "Ava, Ben and 3 more": the member first, as "You". */
export function plannerText(planners: ReadonlyArray<MemberIdentity>, viewerId: string): string | null {
  const names = [...planners].sort((a, b) => Number(b.userId === viewerId) - Number(a.userId === viewerId))
    .map((member) => (member.userId === viewerId ? 'You' : member.displayName))
  if (names.length === 0) return null
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
}

export function ScheduleList({ items, context = items, now, live = true, planning, labelledBy }: {
  /** The entries shown (a filtered view). */
  items: readonly ScheduleItem[]
  /** The whole day's timetable, for what is on now, what is next and overlaps, so a filter never hides a clash. */
  context?: readonly ScheduleItem[]
  now: Date
  /** Whether the companion is open: On now and Next only mean something on the day, never for a set weeks away. */
  live?: boolean
  planning?: SchedulePlanning
  labelledBy?: string
}) {
  const { current, next } = live ? nowAndNext([...context], now) : { current: [], next: [] }
  const currentIds = new Set(current.map((item) => item.id))
  const nextIds = new Set(next.map((item) => item.id))
  const planned = planning ? context.filter((item) => item.kind === 'set' && planning.mine.has(item.id)) : []
  const overlaps = overlapsOf(planned)
  const labelOf = new Map(context.map((item) => [item.id, item.label]))
  const at = now.getTime()

  return (
    <ol className="companion-schedule" aria-labelledby={labelledBy}>
      {items.map((item) => {
        const isNow = currentIds.has(item.id)
        const isNext = nextIds.has(item.id)
        const over = item.kind !== 'doors' && !isNow && Date.parse(item.ends_at ?? item.starts_at) <= at
        const isMine = item.kind === 'set' && (planning?.mine.has(item.id) ?? false)
        const planners = planning?.planners[item.id] ?? []
        const clash = overlaps.get(item.id)
        return (
          <li key={item.id} className="companion-slot" data-state={isNow ? 'now' : isNext ? 'next' : over ? 'past' : undefined} data-kind={item.kind}>
            <span className="companion-slot-time">
              <span>{clockOf(item.starts_at)}</span>
              {item.ends_at && <span className="companion-slot-until">to {clockOf(item.ends_at)}</span>}
            </span>
            <div className="companion-slot-body">
              <p className="companion-slot-name">
                {item.kind === 'doors' && <DoorOpen aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                <span>{item.label}</span>
                {isNow && <Badge variant="success">On now</Badge>}
                {isNext && <Badge variant="outline">Next</Badge>}
              </p>
              {item.stage && <p className="companion-slot-meta">{item.stage}</p>}
              {planning && item.kind === 'set' && planners.length > 0 && (
                <p className="companion-slot-meta">
                  <span className="sr-only">Planning to see it: </span>{plannerText(planners, planning.viewerId)}
                </p>
              )}
              {clash && (
                <p className="companion-slot-warning">
                  <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
                  <span>Overlaps {clash.map((id) => labelOf.get(id)).filter(Boolean).join(', ')}</span>
                </p>
              )}
            </div>
            {planning && item.kind === 'set' && (
              <Button type="button" variant={isMine ? 'secondary' : 'outline'}
                className="companion-slot-plan" aria-pressed={isMine} disabled={planning.busy.has(item.id)}
                onClick={() => planning.onToggle(item, !isMine)}>
                {/* One fixed name ("Plan <set>") whose state is aria-pressed: the label never contradicts the state. */}
                {isMine ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
                Plan<span className="sr-only"> {item.label}</span>
              </Button>
            )}
          </li>
        )
      })}
    </ol>
  )
}
