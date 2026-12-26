import { useId } from 'react'
import { APPLE_MUSIC_NOTE, APPLE_MUSIC_SQUARE } from '@/components/AppleMusicIcon'

/** The Apple Music icon, Apple's own artwork: the white note on the red square, the same in every theme: a brand's own
 * colors, which the glyph (AppleMusicIcon) never has. Decorative, as the glyph is. */
export function AppleMusicLogo({ className }: { className?: string }) {
  const red = useId()
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 360 360" className={className}>
      <linearGradient id={red} gradientUnits="userSpaceOnUse" x1="180" y1="358.6" x2="180" y2="7.76">
        <stop offset="0" stopColor="#fa233b" />
        <stop offset="1" stopColor="#fb5c74" />
      </linearGradient>
      <path fill={`url(#${red})`} d={APPLE_MUSIC_SQUARE} />
      <path fill="#fff" d={APPLE_MUSIC_NOTE} />
    </svg>
  )
}
