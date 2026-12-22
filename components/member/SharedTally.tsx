import { cn } from '@/lib/utils'
import '@/components/brand-mark.css'

/** The four beams and the strike of one bundle, in its own 46 by 40 box. */
const BEAMS = ['pink', 'yellow', 'lime', 'cyan'] as const

/**
 * The shows two members attended together, one stroke of the Tally mark for each, bundled in fives in the brand's own colours
 * (components/brand-mark.css, light and dark). Every stroke is a show: a long history gets smaller strokes, never fewer.
 * Decorative: the number stands beside it as text.
 */
export function SharedTally({ count }: { count: number }) {
  const bundles = Array.from({ length: Math.ceil(count / 5) }, (_, index) => Math.min(5, count - index * 5))
  return (
    <span className="member-tally" data-size={count <= 60 ? undefined : count <= 150 ? 'm' : 's'} aria-hidden="true">
      {bundles.map((strokes, bundle) => (
        <svg key={bundle} className={cn('brand-mark')} viewBox={`0 0 ${strokes === 5 ? 46 : 3 + strokes * 9 + 4} 40`} focusable="false">
          {BEAMS.slice(0, strokes).map((id, beam) => (
            <line key={id} data-stroke={id} x1={8 + beam * 9} y1={36} x2={6 + beam * 10} y2={11} strokeWidth={5} strokeLinecap="round" />
          ))}
          {strokes === 5 && <line data-stroke="strike" x1={3} y1={31} x2={43} y2={16} strokeWidth={5} strokeLinecap="round" />}
        </svg>
      ))}
    </span>
  )
}
