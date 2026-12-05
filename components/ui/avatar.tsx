'use client'

import { useState, type CSSProperties } from 'react'
import Image from 'next/image'
import { isTrustedAvatarUrl } from '@/lib/avatar-url'
import { cn } from '@/lib/utils'

function initials(name: string) {
  return name.trim().split(/\s+/u).filter(Boolean).slice(0, 2)
    .map(word => Array.from(word)[0]).join('').toUpperCase() || '?'
}

/** Decorative avatar for use alongside a visible name or an accessible label. */
export function Avatar({ name, url, size, className }: {
  name: string
  url: string | null
  size: number
  className?: string
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const image = url && failedUrl !== url && (
    isTrustedAvatarUrl(url) || url.startsWith('blob:') || /^\/(?![/\\])/.test(url)
  ) ? url : null

  return (
    <span aria-hidden="true" data-slot="avatar" style={{ '--avatar-size': `${size}px` } as CSSProperties}
      className={cn('grid size-[var(--avatar-size)] shrink-0 place-items-center overflow-hidden rounded-full bg-muted font-bold leading-none text-muted-foreground', className)}>
      {image ? (
        <Image unoptimized src={image} alt="" width={size} height={size} referrerPolicy="no-referrer"
          draggable={false} className="size-full object-cover" onError={() => setFailedUrl(image)} />
      ) : initials(name)}
    </span>
  )
}
