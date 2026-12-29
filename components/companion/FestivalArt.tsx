'use client'

import { useState } from 'react'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import './festival-color.css'

/*
 * A festival's logo and banner (FT-0174 extension, MIG-145), uploaded by an administrator to the trusted store. Both are
 * optional and both step aside when they cannot be shown: no picture, an address from anywhere else, or a picture that does not load
 * (offline, in Festival Mode without signal) leaves the page exactly as it is without one, the group artwork and the festival's name.
 */

export function FestivalBanner({ url, name }: { url: string | null | undefined; name: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  if (!url || !isTrustedBlobUrl(url) || failed === url) return null
  return (
    <div className="festival-banner">
      {/* eslint-disable-next-line @next/next/no-img-element -- trusted-store artwork with a local fallback, as in IdentityThumb */}
      <img src={url} alt={`${name} banner`} referrerPolicy="no-referrer" draggable={false} decoding="async" onError={() => setFailed(url)} />
    </div>
  )
}

/** Decorative beside the festival's name, which is always written: the name is the label, the logo never replaces it. */
export function FestivalLogo({ url, size = 40, className }: { url: string | null | undefined; size?: number; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  if (!url || !isTrustedBlobUrl(url) || failed === url) return null
  return (
    // eslint-disable-next-line @next/next/no-img-element -- trusted-store artwork with a local fallback, as in IdentityThumb
    <img src={url} alt="" className={['festival-logo', className].filter(Boolean).join(' ')} width={size} height={size}
      style={{ width: size, height: size }} referrerPolicy="no-referrer" draggable={false} decoding="async" onError={() => setFailed(url)} />
  )
}
