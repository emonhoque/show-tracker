'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import Image from 'next/image'
import { ActionButton } from '@/components/ui/button'
import { useCompanionAccent } from '@/components/companion/useCompanionAccent'
import { entityMonogram } from '@/lib/entities'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import './detail.css'

export function EntityArt({
  src,
  name,
  shape,
}: {
  src?: string | null
  name: string
  shape: 'round' | 'square' | 'poster'
}) {
  return <EntityArtInner key={src ?? ''} src={src ?? null} name={name} shape={shape} />
}

function EntityArtInner({
  src,
  name,
  shape,
}: {
  src: string | null
  name: string
  shape: 'round' | 'square' | 'poster'
}) {
  const [failed, setFailed] = useState(false)
  const valid = Boolean(src) && !failed

  return (
    <div className="detail-art" data-shape={shape} aria-hidden="true">
      {valid && src ? (
        <Image
          src={src}
          alt=""
          fill
          sizes="(max-width: 759px) 144px, 240px"
          className="object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="detail-monogram">{entityMonogram(name)}</span>
      )}
    </div>
  )
}

/**
 * Clamps long descriptions to four lines below 760px, rendering the Read more / Show less toggle
 * only when text is actually truncated below 760px.
 */
function Description({ text }: { text: string }) {
  const id = useId()
  const ref = useRef<HTMLParagraphElement>(null)
  const mobile = useMediaQuery('(max-width: 759.98px)')
  const [open, setOpen] = useState(false)
  const [clamped, setClamped] = useState(false)

  useEffect(() => {
    const element = ref.current
    if (!element || open || !mobile) return
    const check = () => setClamped(element.scrollHeight > element.clientHeight + 1)
    check()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(check)
    observer.observe(element)
    return () => observer.disconnect()
  }, [open, text, mobile])

  const showControl = mobile && (clamped || open)

  return (
    <div className="detail-about">
      <p id={id} ref={ref} className="detail-description" data-open={open ? '' : undefined}>
        {text}
      </p>
      {showControl && (
        <ActionButton
          type="button"
          variant="ghost"
          className="-ms-3"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((current) => !current)}
        >
          {open ? 'Show less' : 'Read more'}
        </ActionButton>
      )}
    </div>
  )
}

/** A name longer than this is set smaller on an artist or venue page, so it does not push the shows down a phone screen. */
const LONG_NAME = 32

/**
 * Shared masthead for artist, venue, event group and community member detail pages (MAINT-13B, refreshed with the show
 * page). DOM order: art, identity (h1, meta), description, actions, figures. The page's own artwork tints it, the way a
 * poster tints the show page and Concert Day (the same accent, fitted to the member's theme); with no usable artwork the
 * entity's id picks one of the fixed colourways, and without either the theme's own accent stays. An event group's and My Shows'
 * figures run along the foot; an artist and a venue are compact (FT-0377): who or where, the actions, and the community facts
 * beside them where there is room.
 */
export function EntityHeader({
  art,
  title,
  meta,
  description,
  actions,
  figures,
  aside,
  accentSrc,
  accentSeed,
  brand,
  headingLevel = 1,
  variant,
}: {
  art: ReactNode
  title: string
  meta: ReactNode
  description?: string | null
  actions?: ReactNode
  figures?: ReactNode
  /** A quiet column beside the name on a wide screen (an artist's or a venue's community facts). */
  aside?: ReactNode
  /** The artwork the accent is read from (a trusted image URL); omit for none. */
  accentSrc?: string | null
  /** The entity's id: the fixed colourway of a page whose artwork has no colour or no artwork. */
  accentSeed?: string | null
  /** A festival's own color (#rrggbb): it takes the place of the artwork's, and the masthead becomes a tinted card. */
  brand?: string | null
  /** 2 where the page already has its own h1 (the Profile pages: the shell's visually hidden title). */
  headingLevel?: 1 | 2
  /** Which page this is (V2.1.6): each keeps the shared masthead but is composed for what it is about. */
  variant?: 'artist' | 'venue' | 'tour' | 'mine'
}) {
  const accent = useCompanionAccent(accentSrc, accentSeed ?? null, brand)
  const Heading = headingLevel === 2 ? 'h2' : 'h1'
  return (
    <header className="detail-header" style={accent} data-variant={variant} data-branded={brand ? '' : undefined} data-figures={figures ? '' : undefined} data-aside={aside ? '' : undefined}>
      {art}
      <div className="detail-identity">
        <Heading className="detail-title" data-long={title.length > LONG_NAME ? '' : undefined}>{title}</Heading>
        <div className="detail-meta">{meta}</div>
      </div>
      {description && <Description key={description} text={description} />}
      {actions && <div className="detail-actions">{actions}</div>}
      {figures && <div className="detail-figures">{figures}</div>}
      {aside && <div className="detail-aside">{aside}</div>}
    </header>
  )
}
