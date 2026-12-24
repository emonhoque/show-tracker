'use client'

import { useCallback, useEffect, useRef, type CSSProperties } from 'react'
import { AwardMedal } from '@/components/achievements/AwardMedal'
import { awardDateLine } from '@/components/achievements/format'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { drawerOf, drawerTones } from '@/lib/achievements/cabinet'
import { medalBack } from '@/lib/achievements/medal-svg'
import { artworkKeyOf, type Award } from '@/lib/achievements/present'
import { MOTION, prefersReducedMotion, whenReadyToMove } from '@/lib/motion'
import './cabinet.css'

/** On screen this long, a reveal has been seen, whatever the member does next. */
const SEEN_MS = 1000

/**
 * A newly earned medal over the whole screen (FT-0187). It belongs to the Badges page and is opened nowhere else: Home and every
 * other page keep the small notice. One award at a time; Close or Escape leaves it and the ones after it for the next visit.
 *
 * It is made for an iPhone's compositor (PWA-2): the ground fades in with nothing else moving, then the medal turns by transform
 * alone, with its shadow painted into the turning faces. Nothing that has to be drawn anew for each frame (a filter, a shadow, a
 * gradient, layout) may move here.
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

  // The medal moves once it can be drawn without work, not in the frame that opened the window (cabinet.css "Movement").
  const arrive = useCallback((medal: HTMLDivElement | null) => {
    const stage = medal?.closest<HTMLElement>('.cab-reveal')
    if (!medal || !stage || prefersReducedMotion()) return
    return whenReadyToMove(medal, MOTION.base, () => { stage.dataset.play = '' })
  }, [])
  const back = award && medalBack(award.secret ? { secret: 'earned', idPrefix: 'reveal' } : { artKey: artworkKeyOf(award), idPrefix: 'reveal' })

  return (
    <Dialog open={open && !!award} onOpenChange={(next) => { if (!next) onLeave() }}>
      {award && (
        <DialogContent key={award.id} className="cab-reveal" data-still={still ? '' : undefined} style={drawerTones(drawerOf(award)) as CSSProperties}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: true })
          }}>
          <span className="status-bar-edge" aria-hidden="true" />
          <div ref={arrive} className="cab-reveal-medal">
            <div className="cab-reveal-face"><AwardMedal award={award} size={160} loading="eager" /></div>
            {/* The drawing comes from bundled constants (lib/achievements/medal-svg.ts). */}
            {back && <div className="cab-reveal-face cab-reveal-back" aria-hidden="true" dangerouslySetInnerHTML={{ __html: back.svg }} />}
          </div>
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
