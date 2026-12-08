'use client'

import { useId, useState } from 'react'
import { ShoppingBag } from 'lucide-react'
import { medalArtFor } from '@/lib/achievements/artwork'
import { getBadgeImageUrl, type SecretArtwork } from '@/lib/achievements/image'
import { medalAssetName, medalImageUrl, medalSrcSet, type MedalSize } from '@/lib/achievements/medal-assets'
import { detailFor, medalSvg } from '@/lib/achievements/medal-svg'
import './achievement-medal.css'

/**
 * A round achievement medal (MAINT-12 §7.2), identical in every theme. Decorative by default: the name and state are
 * always given as text beside it. Pass `label` where the medal stands alone.
 *
 *   artKey + state      a built-in achievement, earned or locked (greyscale and faded artwork, lock mark)
 *   secret="locked"     the one anonymous medal for every undiscovered secret: "?" on a dark face, dashed gold ring
 *   secret="earned"     configured artwork, then an artist photo inside the gold ring, then the bundled secret medal
 *
 * The artwork is a bundled PNG generated at build time (lib/achievements/medal-assets.ts), never rendered or optimized
 * at run time. The detail level follows the displayed size (labels from 90 px, the full laurel from 64 px), and
 * srcset with sizes lets the browser choose the resolution for the display density, so a compact medal never loads a
 * large image. Medals load lazily unless `loading="eager"`. If a bundled image ever fails, the same drawing is inlined.
 */
export function AchievementMedal({
  artKey, state = 'earned', secret, secretArtwork, size = 96, label, className, loading = 'lazy',
}: {
  artKey?: string
  state?: 'earned' | 'locked'
  secret?: 'locked' | 'earned'
  secretArtwork?: SecretArtwork
  /** One of MEDAL_SIZES: the generated images cover those sizes. */
  size?: MedalSize
  label?: string
  className?: string
  /** Lazy by default; eager for a medal that is visible on arrival (a dialog's hero, the unlock notification). */
  loading?: 'lazy' | 'eager'
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set())
  const markFailed = (source: string) => setFailed((previous) => new Set(previous).add(source))
  const classes = `achievement-medal${className ? ` ${className}` : ''}`
  const a11y = label ? { role: 'img' as const, 'aria-label': label } : { 'aria-hidden': true as const }

  if (!secret && (!artKey || !medalArtFor(artKey))) return null
  const earnedSecret = secret === 'earned' ? secretArtwork : undefined
  const proxy = (url: string) => `/api/image-proxy?url=${encodeURIComponent(url)}`
  const regularCustom = !secret && artKey && state === 'earned' ? getBadgeImageUrl(artKey) : null
  const custom = earnedSecret?.customUrl ? proxy(earnedSecret.customUrl) : regularCustom
  const photo = [earnedSecret?.photoUrl, earnedSecret?.legacyUrl]
    .flatMap((url) => url ? [proxy(url)] : []).find((url) => !failed.has(url))
  const name = medalAssetName({ artKey, state, secret })!
  const detail = detailFor(size)
  const drawing = failed.has(name)
    ? medalSvg({ artKey, state, secret, detail, idPrefix: `m${uid}` })?.replace('width="120" height="120"', `width="${size}" height="${size}"`)
    : null

  return (
    <span className={classes} style={{ width: size, height: size }} data-state={secret ? `secret-${secret}` : state} {...a11y}>
      {custom && !failed.has(custom)
        // eslint-disable-next-line @next/next/no-img-element -- configured artwork with the shared medal fallback
        ? <img key={custom} className="achievement-medal-art" src={custom} width={size} height={size} alt=""
            loading={loading} decoding="async" onError={() => markFailed(custom)} />
        : (
          <>
            {drawing
              // The inlined drawing comes from bundled constants (lib/achievements/medal-svg.ts).
              ? <span className="achievement-medal-art" dangerouslySetInnerHTML={{ __html: drawing }} />
              // eslint-disable-next-line @next/next/no-img-element -- static bundled artwork; next/image would add an optimization request per medal
              : <img className="achievement-medal-art" src={medalImageUrl(name, size)} srcSet={medalSrcSet(name, size)}
                  sizes={`${size}px`} width={size} height={size} alt="" loading={loading} decoding="async" draggable={false}
                  onError={() => markFailed(name)} />}
            {photo && (
              // eslint-disable-next-line @next/next/no-img-element -- the artist photo through the existing image proxy
              <img key={photo} className="achievement-medal-photo" src={photo} alt="" loading={loading} decoding="async" draggable={false}
                onError={() => markFailed(photo)} />
            )}
          </>
        )}
      {earnedSecret?.kind === 'merch' && <span className="achievement-medal-merch"><ShoppingBag /></span>}
    </span>
  )
}
