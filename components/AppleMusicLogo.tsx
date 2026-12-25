import { APPLE_MUSIC_NOTE } from '@/components/AppleMusicIcon'

/** The Apple Music logo as Apple draws it: the white note on the red square, the same in every theme: a brand's own
 * colors, which the glyph (AppleMusicIcon) never has. Decorative, as the glyph is. */
export function AppleMusicLogo({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 90 90" fill="#fff" className={className} style={{ borderRadius: '22.5%', background: 'linear-gradient(#fb5c74, #fa233b)' }}>
      <path d={APPLE_MUSIC_NOTE} />
    </svg>
  )
}
