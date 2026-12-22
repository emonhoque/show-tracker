'use client'

import { useRef, type ReactNode } from 'react'
import { RotateCw } from 'lucide-react'
import { medalBack } from '@/lib/achievements/medal-svg'
import { prefersReducedMotion } from '@/lib/motion'

const DRAG_STARTS = 5
const DRAG_TURNS = 60

/**
 * An earned medal that turns over: tapped, dragged sideways, or with Enter or Space. The back is the medal's own metal with the
 * engraving set as text. Whatever the back says is also written out below the medal, so nobody has to turn it, and with reduced
 * motion the sides change without turning.
 */
export function TurningMedal({ artKey, over, onTurn, front, children }: {
  /** The built-in achievement whose metal the back shows; null for a secret. */
  artKey: string | null
  over: boolean
  onTurn: (over: boolean) => void
  front: ReactNode
  /** The engraving. */
  children: ReactNode
}) {
  const turn = useRef<HTMLSpanElement>(null)
  const drag = useRef<{ x: number; by: number } | null>(null)
  const dragged = useRef(false)
  const back = medalBack(artKey ? { artKey, idPrefix: 'back' } : { secret: 'earned', idPrefix: 'back' })

  const settle = () => {
    if (!turn.current) return
    turn.current.style.transition = ''
    turn.current.style.transform = ''
  }
  return (
    <button
      type="button"
      className="cab-coin"
      data-over={over ? '' : undefined}
      aria-label={over ? 'Turn to the front' : 'Turn the medal over'}
      onPointerDown={(event) => {
        if (event.button) return
        dragged.current = false
        drag.current = { x: event.clientX, by: 0 }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (!drag.current) return
        drag.current.by = event.clientX - drag.current.x
        if (Math.abs(drag.current.by) <= DRAG_STARTS) return
        dragged.current = true
        if (!turn.current || prefersReducedMotion()) return
        turn.current.style.transition = 'none'
        turn.current.style.transform = `rotateY(${(over ? 180 : 0) + drag.current.by * 0.9}deg)`
      }}
      onPointerUp={() => {
        if (dragged.current && drag.current && Math.abs(drag.current.by) > DRAG_TURNS) onTurn(!over)
        drag.current = null
        settle()
      }}
      onPointerCancel={() => { drag.current = null; settle() }}
      onClick={() => {
        // The click that ends a drag turns nothing by itself.
        if (dragged.current) { dragged.current = false; return }
        onTurn(!over)
      }}
    >
      <span ref={turn} className="cab-turn">
        <span className="cab-face">{front}</span>
        <span className="cab-face cab-back" style={{ color: back?.ink }}>
          {/* The drawing comes from bundled constants (lib/achievements/medal-svg.ts). */}
          {back && <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: back.svg }} />}
          <span className="cab-engraving">{children}</span>
        </span>
      </span>
      <span className="cab-cue"><RotateCw aria-hidden="true" />{over ? 'Turn it back' : 'Turn it over'}</span>
    </button>
  )
}
