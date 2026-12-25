'use client'

import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { colorwayFor } from '@/lib/artwork/billing'
import { accentFrom, accentVariables, huesFromPixels, parseColor, type PosterHues, type RGB } from '@/lib/companion/accent'

/*
 * The poster accent of a companion page (see lib/companion/accent.ts): reads the poster in the browser, once per image, and
 * returns the CSS variables the page sets on its root. Until it is read, and for a poster with no colour, the variables are
 * unset and companion.css falls back to the member's theme accent, so there is never a wrong or unreadable moment.
 *
 * A show with no poster, or one that cannot be read, takes one of the four fixed colourways the show artwork already uses,
 * chosen from the show's id, so a show always has the same accent. The poster is read from this origin only: external
 * posters go through the authenticated image proxy, as the artwork exporter does.
 */

const SAMPLE_WIDTH = 56
const cache = new Map<string, Promise<PosterHues | null>>()

function sameOriginSource(url: string): string {
  if (url.startsWith('/') && !url.startsWith('//')) return url
  if (url.startsWith('data:') || url.startsWith('blob:')) return url
  return `/api/image-proxy?url=${encodeURIComponent(url)}`
}

/** The hues of the poster at `url`, or null when it cannot be read. Read once per image. */
function readHues(url: string): Promise<PosterHues | null> {
  const known = cache.get(url)
  if (known) return known
  const pending = new Promise<PosterHues | null>((resolve) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => {
      try {
        const width = SAMPLE_WIDTH
        const height = Math.max(8, Math.round((width * image.naturalHeight) / Math.max(1, image.naturalWidth)))
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) { resolve(null); return }
        context.drawImage(image, 0, 0, width, height)
        resolve(huesFromPixels(context.getImageData(0, 0, width, height).data))
      } catch {
        resolve(null)
      }
    }
    image.onerror = () => resolve(null)
    image.src = sameOriginSource(url)
  })
  cache.set(url, pending)
  return pending
}

/** Changes whenever the member's colour theme or appearance does, so the accent is fitted again. */
function subscribeTheme(listener: () => void) {
  const observer = new MutationObserver(listener)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-theme', 'data-appearance', 'class'] })
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  media.addEventListener('change', listener)
  return () => { observer.disconnect(); media.removeEventListener('change', listener) }
}
const themeKey = () => {
  const root = document.documentElement
  return `${root.dataset.colorTheme ?? ''}|${root.dataset.appearance ?? ''}|${window.matchMedia('(prefers-color-scheme: dark)').matches}`
}

let card: { theme: string; colour: RGB } | null = null

/** The colour cards are drawn in under this theme, read from the page itself: once, because reading it makes the browser style the page. */
function cardColour(theme: string): RGB {
  if (card?.theme !== theme) card = { theme, colour: readCardColour() }
  return card.colour
}

function readCardColour(): RGB {
  const probe = document.createElement('span')
  probe.style.cssText = 'position:absolute;visibility:hidden;background-color:var(--card)'
  document.body.appendChild(probe)
  const parsed = parseColor(getComputedStyle(probe).backgroundColor)
  probe.remove()
  if (parsed) return parsed
  return window.getComputedStyle(document.documentElement).colorScheme.includes('dark') ? [30, 30, 30] : [246, 246, 246]
}

const seededHues = (seed: string | null): PosterHues => ({ primary: seed ? parseColor(colorwayFor(seed).hi) : null, secondary: null })

/**
 * @param posterUrl the show's poster (or, for a festival day, the day's poster else the festival's artwork)
 * @param seed      the show's id, for the fixed colourway of a show with no usable poster
 * @param brand     the festival's own accent colour (#rrggbb) when an administrator set one: it takes the place of the poster's
 *                  hue and is fitted to the member's theme in the same way, so it cannot make text unreadable
 * @returns style variables for the page root; empty until the poster is read or when it has no colour
 */
export function useCompanionAccent(posterUrl: string | null | undefined, seed: string | null, brand?: string | null): CSSProperties {
  const theme = useSyncExternalStore(subscribeTheme, themeKey, () => '')
  const [read, setRead] = useState<{ url: string | null; hues: PosterHues | null } | null>(null)
  const url = posterUrl?.trim() || null

  useEffect(() => {
    let current = true
    if (!url) return
    void readHues(url).then((hues) => { if (current) setRead({ url, hues }) })
    return () => { current = false }
  }, [url])

  return useMemo(() => {
    if (!theme) return {}
    const branded = brand ? parseColor(brand) : null
    if (branded) return accentVariables(accentFrom({ primary: branded, secondary: null }, cardColour(theme))) as CSSProperties
    if (!url && !seed) return {}
    // Only a poster that has been read for this url counts; a missing or unreadable one takes the seeded colourway.
    const hues = !url ? seededHues(seed) : read?.url === url ? (read.hues ?? seededHues(seed)) : null
    if (!hues) return {}
    return accentVariables(accentFrom(hues, cardColour(theme))) as CSSProperties
  }, [theme, url, read, seed, brand])
}
