'use client'

import { useState, type ReactNode } from 'react'
import Image from 'next/image'
import './badge-medal.css'

/**
 * Round badge artwork (or a category placeholder) in unlocked / locked / secret states.
 * Shared by the Badges page and the Home dashboard. Decorative: the badge name is always
 * rendered as text beside it.
 */
export function BadgeMedal({
  state,
  secret = false,
  compact = false,
  imageUrl,
  proxy = false,
  fallback,
}: {
  state: 'unlocked' | 'locked'
  secret?: boolean
  compact?: boolean
  imageUrl?: string | null
  proxy?: boolean
  fallback: ReactNode
}) {
  const src = imageUrl ? (proxy ? `/api/image-proxy?url=${encodeURIComponent(imageUrl)}` : imageUrl) : null
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const size = compact ? 48 : 64
  return (
    <span aria-hidden="true"
      className={`badge-medal badge-medal-${state}${secret ? ' badge-medal-secret' : ''}${compact ? ' badge-medal-compact' : ''}`}>
      <span className="badge-medal-face">
        {state === 'unlocked' && src && failedSrc !== src
          ? <Image unoptimized src={src} width={size} height={size} alt="" onError={() => setFailedSrc(src)} />
          : fallback}
      </span>
    </span>
  )
}
