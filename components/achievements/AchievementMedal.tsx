'use client'

import { useId, useState } from 'react'
import { medalArtFor } from '@/lib/achievements/artwork'
import { getBadgeImageUrl } from '@/lib/achievements/image'
import { medalAssetName, medalImageUrl, medalSrcSet, type MedalSize } from '@/lib/achievements/medal-assets'
import { detailFor, medalSvg } from '@/lib/achievements/medal-svg'

/**
 * A round achievement medal (MAINT-12 §7.2), identical in every theme. Decorative by default: the name and state are
 * always given as text beside it. Pass `label` where the medal stands alone.
 *
 *   artKey + state      a built-in achievement, earned or locked (greyscale and faded artwork, lock mark)
 *   secret="locked"     the one anonymous medal for every undiscovered secret: "?" on a dark face, dashed gold ring
 *   secret="earned"     an earned secret: its artist photo (through the image proxy) inside the solid gold ring
 *
 * The artwork is a bundled PNG generated at build time (lib/achievements/medal-assets.ts), never rendered or optimized
 * at run time. The detail level follows the displayed size (labels from 90 px, the full laurel from 64 px), and
 * srcset with sizes lets the browser choose the resolution for the display density, so a compact medal never loads a
 * large image. Medals load lazily unless `loading="eager"`. If a bundled image ever fails, the same drawing is inlined.
 */
export function AchievementMedal({
  artKey, state = 'earned', secret, imageUrl, size = 96, label, className, bundled = false, loading = 'lazy',
}: {
  artKey?: string
  state?: 'earned' | 'locked'
  secret?: 'locked' | 'earned'
  imageUrl?: string | null
  /** One of MEDAL_SIZES: the generated images cover those sizes. */
  size?: MedalSize
  label?: string
  className?: string
  /** Draw only the bundled artwork: no configured image and no secret photo (story slides load nothing external). */
  bundled?: boolean
  /** Lazy by default; eager for a medal that is visible on arrival (a dialog's hero, the unlock notification). */
  loading?: 'lazy' | 'eager'
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [failed, setFailed] = useState<string | null>(null)
  const classes = `achievement-medal${className ? ` ${className}` : ''}`
  const a11y = label ? { role: 'img' as const, 'aria-label': label } : { 'aria-hidden': true as const }

  if (!secret && (!artKey || !medalArtFor(artKey))) return null
  const custom = !bundled && !secret && artKey && state === 'earned' ? getBadgeImageUrl(artKey) : null
  if (custom && failed !== custom) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- optional configured artwork (R-19); the bundled medal is the fallback
      <img src={custom} width={size} height={size} alt={label ?? ''} aria-hidden={label ? undefined : true} loading={loading}
        decoding="async" className={classes} onError={() => setFailed(custom)} />
    )
  }

  const name = medalAssetName({ artKey, state, secret })!
  const detail = detailFor(size)
  const photo = !bundled && secret === 'earned' && imageUrl && failed !== imageUrl
    ? `/api/image-proxy?url=${encodeURIComponent(imageUrl)}` : null
  const drawing = failed === name
    ? medalSvg({ artKey, state, secret, detail, idPrefix: `m${uid}` })?.replace('width="120" height="120"', `width="${size}" height="${size}"`)
    : null

  return (
    <span className={classes} style={{ width: size, height: size }} data-state={secret ? `secret-${secret}` : state} {...a11y}>
      {drawing
        // The inlined drawing is generated from bundled constants only (lib/achievements/medal-svg.ts), never input.
        ? <span className="achievement-medal-art" dangerouslySetInnerHTML={{ __html: drawing }} />
        // eslint-disable-next-line @next/next/no-img-element -- static bundled artwork; next/image would add an optimization request per medal
        : <img className="achievement-medal-art" src={medalImageUrl(name, size)} srcSet={medalSrcSet(name, size)}
            sizes={`${size}px`} width={size} height={size} alt="" loading={loading} decoding="async" draggable={false}
            onError={() => setFailed(name)} />}
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element -- the artist photo through the existing image proxy
        <img className="achievement-medal-photo" src={photo} alt="" loading={loading} decoding="async" draggable={false}
          onError={() => setFailed(imageUrl ?? null)} />
      )}
    </span>
  )
}
