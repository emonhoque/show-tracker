'use client'

import { useEffect, useRef, type CSSProperties } from 'react'
import { AwardMedal } from '@/components/achievements/AwardMedal'
import { awardDateLine } from '@/components/achievements/format'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { drawerOf, drawerTones } from '@/lib/achievements/cabinet'
import type { Award } from '@/lib/achievements/present'
import './cabinet.css'

/** On screen this long, a reveal has been seen, whatever the member does next. */
const SEEN_MS = 1000

/**
 * A newly earned medal over the whole screen (FT-0187). It belongs to the Badges page and is opened nowhere else: Home and every
 * other page keep the small notice. One award at a time; Close or Escape leaves it and the ones after it for the next visit.
 */
export function AchievementReveal({ award, open, remaining, still, onSeen, onKeep, onRead, onKeepAll, onLeave }: {
  award: Award | null
  open: boolean
  /** Awards waiting after this one. */
  remaining: number
  /** The member comes back from reading the back: the medal is simply there, it does not arrive again. */
  still: boolean
  onSeen: () => void
  onKeep: () => void
  onRead: () => void
  onKeepAll: () => void
  onLeave: () => void
}) {
  const seen = useRef(onSeen)
  useEffect(() => { seen.current = onSeen })
  const id = open ? award?.id : undefined
  useEffect(() => {
    if (!id) return
    let timer = 0
    // An installed app can be opened and put away at once: only time on screen counts.
    const watch = () => {
      window.clearTimeout(timer)
      if (document.visibilityState === 'visible') timer = window.setTimeout(() => seen.current(), SEEN_MS)
    }
    watch()
    document.addEventListener('visibilitychange', watch)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', watch) }
  }, [id])

  return (
    <Dialog open={open && !!award} onOpenChange={(next) => { if (!next) onLeave() }}>
      {award && (
        <DialogContent key={award.id} className="cab-reveal" data-still={still ? '' : undefined} style={drawerTones(drawerOf(award)) as CSSProperties}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: true })
          }}>
          <span className="status-bar-edge" aria-hidden="true" />
          <div className="cab-reveal-medal"><AwardMedal award={award} size={160} loading="eager" /></div>
          <div className="cab-reveal-text">
            <p>New medal</p>
            <DialogTitle>{award.name}</DialogTitle>
            <DialogDescription>{award.description || 'A secret achievement.'}</DialogDescription>
            <p>{awardDateLine(award)}</p>
          </div>
          <div className="cab-reveal-actions">
            <Button data-first="" className="cab-reveal-keep" onClick={onKeep}>Put it in its drawer</Button>
            <Button variant="outline" onClick={onRead}>Read the back</Button>
            {remaining > 0 && (
              <p>
                {remaining} more to see
                <Button variant="link" onClick={onKeepAll}>Put them all away</Button>
              </p>
            )}
          </div>
        </DialogContent>
      )}
    </Dialog>
  )
}
