'use client'

import { useLayoutEffect, useRef } from 'react'
import { DoorOpen } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { ArtistArt } from '@/components/companion/ArtistArt'
import { artworkOf, showsTimelineNow } from '@/lib/companion/live'
import { clockOf, lengthText, nowAndNext, sortSchedule, type ScheduleItem } from '@/lib/companion/schedule'
import type { ShowArtist } from '@/lib/types'

/*
 * A concert's published timetable as a rail (FT-0171): each set is as tall as it is long, the gaps between sets are gaps on
 * the page, and a line marks the clock while the show is on. The order, the "On now" and "Next" badges and past entries are
 * the same rules as every timetable list (sortSchedule, nowAndNext); the line is decoration, the badges and the board
 * above say the same in words. Nothing is drawn that the timetable does not say.
 */

const MINUTE = 60_000
const time = (value: string) => Date.parse(value)

/**
 * How tall a set's card is. A longer set is taller than a short one, but only gently (V2.1.3): up to an hour keeps the
 * old 1.2 px a minute, past it each extra minute adds 0.4 px, and no card is taller than 132 px, so a three-hour set is
 * clearly the long one without pushing the next act off a phone screen.
 */
function slotHeight(minutes: number): number {
  const base = Math.max(64, Math.min(minutes, 60) * 1.2)
  return Math.min(132, base + Math.max(0, minutes - 60) * 0.4)
}

export function ScheduleRail({ items, now, live, showStart, zone, lineup, labelledBy }: {
  items: readonly ScheduleItem[]
  now: Date
  /** Whether the companion is open: On now and Next only mean something on the day. */
  live: boolean
  /** The show's start: the clock line is drawn from then until the last set ends, never before (V2.1.3). */
  showStart: string
  /** The venue's time zone, null when it has none. */
  zone: string | null | undefined
  /** The lineup, for each set's artwork. */
  lineup?: readonly ShowArtist[]
  labelledBy?: string
}) {
  const list = useRef<HTMLDivElement>(null)
  const line = useRef<HTMLDivElement>(null)
  const fill = useRef<HTMLDivElement>(null)
  const sorted = sortSchedule(items)
  const { current, next } = live ? nowAndNext([...items], now) : { current: [], next: [] }
  const currentIds = new Set(current.map((item) => item.id))
  const nextIds = new Set(next.map((item) => item.id))
  const at = now.getTime()
  const clockLine = live && showsTimelineNow(items, showStart, now)

  // Positions are measured, not computed: a long name that wraps makes its row taller, and the line must follow the rows.
  useLayoutEffect(() => {
    const element = list.current
    if (!element) return
    const place = () => {
      const slots = [...element.querySelectorAll<HTMLElement>('[data-slot-start]')]
      let y = 0
      if (clockLine && slots.length) {
        const starts = slots.map((slot) => Number(slot.dataset.slotStart))
        const ends = slots.map((slot, i) => Number(slot.dataset.slotEnd) || starts[i])
        if (at < starts[0]) y = 0
        else {
          const lastSlot = slots[slots.length - 1]
          y = lastSlot.offsetTop + lastSlot.offsetHeight + 6
          for (let i = 0; i < slots.length; i++) {
            if (ends[i] > starts[i] && at >= starts[i] && at < ends[i]) {
              y = slots[i].offsetTop + ((at - starts[i]) / (ends[i] - starts[i])) * slots[i].offsetHeight
              break
            }
            const following = slots[i + 1]
            if (following && at >= ends[i] && at < starts[i + 1]) {
              const top = slots[i].offsetTop + slots[i].offsetHeight
              y = top + ((at - ends[i]) / (starts[i + 1] - ends[i])) * (following.offsetTop - top)
              break
            }
          }
        }
      }
      if (line.current) {
        line.current.style.top = `${y}px`
        const top = element.getBoundingClientRect().top + y
        const covers = [...element.querySelectorAll('.companion-slot-time > span')].some((label) => {
          const box = label.getBoundingClientRect()
          return box.height > 0 && box.top < top + 11 && box.bottom > top - 13
        })
        line.current.toggleAttribute('data-covers', covers)
      }
      if (fill.current) fill.current.style.height = `${clockLine ? y : 0}px`
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(element)
    return () => observer.disconnect()
  })

  const spans = sorted.map((item, index) => {
    const start = time(item.starts_at)
    const end = item.ends_at ? time(item.ends_at) : null
    const prior = sorted[index - 1]
    const priorEnd = prior ? (prior.kind === 'doors' ? time(prior.starts_at) : prior.ends_at ? time(prior.ends_at) : time(prior.starts_at)) : null
    return { start, end, previousEnd: priorEnd }
  })
  return (
    <div className="companion-rail" ref={list}>
      <div className="companion-rail-spine" aria-hidden="true" />
      <div className="companion-rail-fill" ref={fill} aria-hidden="true" />
      <ol className="companion-slots" aria-labelledby={labelledBy}>
      {sorted.map((item, index) => {
        const doors = item.kind === 'doors'
        const { start, end, previousEnd } = spans[index]
        const gap = previousEnd === null ? 0 : Math.max(0, start - previousEnd) / MINUTE
        const marginTop = previousEnd === null ? 0 : Math.min(60, Math.max(10, gap * 0.7))
        const height = doors ? 44 : slotHeight(end === null ? 30 : (end - start) / MINUTE)
        const isNow = currentIds.has(item.id)
        const isNext = nextIds.has(item.id)
        const over = !doors && !isNow && (end ?? start) <= at
        const state = isNow ? 'now' : isNext ? 'next' : live && over ? 'past' : undefined
        return (
          <li key={item.id} className="companion-slot" data-kind={item.kind} data-state={state} data-slot-start={start} data-slot-end={end ?? ''}
            style={{ marginTop, ['--slot-height' as string]: `${height}px` }}>
            <span className="companion-slot-time">
              <span>{clockOf(item.starts_at, zone)}</span>
              {item.ends_at && !doors && <span className="companion-slot-until">to {clockOf(item.ends_at, zone)}</span>}
            </span>
            <span className="companion-slot-dot" aria-hidden="true" />
            <div className="companion-slot-body">
              {!doors && <ArtistArt artwork={artworkOf(item, lineup)} size={36} />}
              <div className="companion-slot-text">
                <p className="companion-slot-name">
                  {doors && <DoorOpen aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                  <span>{item.label}</span>
                  {isNow && <Badge variant="success">On now</Badge>}
                  {isNext && <Badge variant="outline">Next</Badge>}
                </p>
                {!doors && (end !== null || item.stage) && (
                  <p className="companion-slot-meta">
                    {end !== null ? `${lengthText(Math.round((end - start) / MINUTE))}` : ''}{end !== null && item.stage ? ' · ' : ''}{item.stage ?? ''}
                  </p>
                )}
              </div>
            </div>
          </li>
        )
      })}
      </ol>
      {clockLine && (
        <div className="companion-rail-now" ref={line} aria-hidden="true"><span>{clockOf(now.toISOString(), zone)}</span></div>
      )}
    </div>
  )
}
