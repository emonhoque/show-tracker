import { TALLY_STROKE_WIDTH, TALLY_STROKES } from '@/lib/brand/tally'
import { cn } from '@/lib/utils'
import './brand-mark.css'

// The Tally mark (DEC-500): the application's logo beside the "Show Tracker" wordmark in the header, the sign-in and
// onboarding pages and the legal pages. Light-ground colours in Light, dark-ground colours in Dark (brand-mark.css); the
// colours are the brand's own in every theme, like the provider marks. Decorative: the text beside it is the name.
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 100 100" className={cn('brand-mark', className)}>
      {TALLY_STROKES.map(({ id, from, to }) => (
        <line key={id} data-stroke={id} x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} strokeWidth={TALLY_STROKE_WIDTH} strokeLinecap="round" />
      ))}
    </svg>
  )
}
