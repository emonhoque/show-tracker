'use client'

import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { colorwayFor } from '@/lib/artwork/billing'
import { pixelsOf } from '@/lib/artwork/canvas'
import { accentFrom, accentVariables, huesFromPixels, parseColor, type PosterHues, type RGB } from '@/lib/companion/accent'
import { fitStageColors, type FittedStageColors } from '@/lib/companion/stage-colors'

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
/** What has been read, at hand while drawing: a card drawn again, or opened, has its colour from its first frame (DR-501). */
const known = new Map<string, PosterHues | null>()

/** While a colour is on its way the accent is neutral, so the member's theme colour is never seen turning into the poster's. */
const PENDING = {
  '--show': 'var(--muted-foreground)', '--show-fill': 'var(--muted)', '--show-ink': 'var(--foreground)',
  '--show-2': 'var(--muted-foreground)', '--show-2-fill': 'var(--muted)', '--show-2-ink': 'var(--foreground)',
} as CSSProperties

function sameOriginSource(url: string): string {
  if (url.startsWith('/') && !url.startsWith('//')) return url
  if (url.startsWith('data:') || url.startsWith('blob:')) return url
  return `/api/image-proxy?url=${encodeURIComponent(url)}`
}

/** The hues of the poster at `url`, or null when it cannot be read. Read once per image. */
function readHues(url: string): Promise<PosterHues | null> {
  const started = cache.get(url)
  if (started) return started
  const pending = new Promise<PosterHues | null>((resolve) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => {
      try {
        const width = SAMPLE_WIDTH
        const height = Math.max(8, Math.round((width * image.naturalHeight) / Math.max(1, image.naturalWidth)))
        resolve(huesFromPixels(pixelsOf(image, width, height)))
      } catch {
        resolve(null)
      }
    }
    image.onerror = () => resolve(null)
    image.src = sameOriginSource(url)
  })
  cache.set(url, pending)
  void pending.then((hues) => { known.set(url, hues) })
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

let card: { theme: string; colour: RGB; inks: readonly RGB[] } | null = null

/** The colour cards are drawn in under this theme, read from the page itself: once, because reading it makes the browser style the page. */
function themeColours(theme: string): { colour: RGB; inks: readonly RGB[] } {
  if (card?.theme !== theme) card = { theme, colour: readCardColour(), inks: ['--foreground'].map(readColour).filter((ink): ink is RGB => ink !== null) }
  return card
}
const cardColour = (theme: string) => themeColours(theme).colour

/** A colour of the theme as the browser draws it; null when it cannot be read. */
function readColour(name: string): RGB | null {
  const probe = document.createElement('span')
  probe.style.cssText = `position:absolute;visibility:hidden;background-color:var(${name})`
  document.body.appendChild(probe)
  const parsed = parseColor(getComputedStyle(probe).backgroundColor)
  probe.remove()
  return parsed ?? null
}

function readCardColour(): RGB {
  const parsed = readColour('--card')
  if (parsed) return parsed
  return window.getComputedStyle(document.documentElement).colorScheme.includes('dark') ? [30, 30, 30] : [246, 246, 246]
}

const seededHues = (seed: string | null): PosterHues => ({ primary: seed ? parseColor(colorwayFor(seed).hi) : null, secondary: null })

/**
 * @param posterUrl the show's poster (or, for a festival day, the day's poster else the festival's artwork)
 * @param seed      the show's id, for the fixed colourway of a show with no usable poster
 * @param brand     the festival's own accent colour (#rrggbb) when an administrator set one: it takes the place of the poster's
 *                  hue and is fitted to the member's theme in the same way, so it cannot make text unreadable
 * @returns style variables for the page root: neutral until the poster is read, empty (the theme's accent) when it has no
 *          colour or there is nothing to take one from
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
    const branded = brand ? parseColor(brand) : null
    if (!branded && !url && !seed) return {}
    // The server, and the first render in the browser, know neither the theme nor the poster.
    if (!theme) return PENDING
    if (branded) return accentVariables(accentFrom({ primary: branded, secondary: null }, cardColour(theme))) as CSSProperties
    // Only a poster that has been read for this url counts; a missing or unreadable one takes the seeded colourway.
    const found = !url ? undefined : known.has(url) ? known.get(url) : read?.url === url ? read.hues : undefined
    if (url && found === undefined) return PENDING
    const hues = found ?? seededHues(seed)
    return accentVariables(accentFrom(hues, cardColour(theme))) as CSSProperties
  }, [theme, url, read, seed, brand])
}

/**
 * A festival's stage colours fitted to the member's current theme (lib/companion/stage-colors.ts), refitted when the theme changes.
 * Empty until the theme is known and for a festival with none, so every stage is drawn in the page's own look until then.
 */
export function useStageColors(colours: Record<string, string> | null | undefined): FittedStageColors {
  const theme = useSyncExternalStore(subscribeTheme, themeKey, () => '')
  const key = JSON.stringify(colours ?? {})
  return useMemo(() => {
    if (!theme) return new Map()
    const { colour, inks } = themeColours(theme)
    return fitStageColors(JSON.parse(key) as Record<string, string>, colour, inks)
  }, [theme, key])
}
