// ---------------------------------------------------------------------------
// The one medal drawing (MAINT-12 §7.2, approved construction): a pure, deterministic SVG string. The asset generator
// (scripts/generate-achievement-art.mjs) rasterizes it into the bundled images, and the medal component falls back to it
// inline only if a bundled PNG fails to load. Same inputs, same bytes: no randomness, no clock, no fonts.
//
// Detail follows the size the medal is shown at, not the raster resolution, so a compact medal stays legible on a
// high-density screen:
//   compact   shown under 64 px: the laurel thins to a plain ring, the keyline and symbols thicken, no label
//   standard  shown at 64 to 89 px: full ornament, enlarged centre, no label
//   detailed  shown at 90 px and up: full ornament and the label under the centre
// ---------------------------------------------------------------------------

import { GLYPHS, KEYLINE, SECRET, medalArtFor, strokeText, type FaceTone, type MedalArt, type RimTone } from '@/lib/achievements/artwork'

export type MedalDetail = 'compact' | 'standard' | 'detailed'
export type MedalState = 'earned' | 'locked'

/** The detail drawn for a medal shown at `size` CSS pixels. */
export const detailFor = (size: number): MedalDetail => (size < 64 ? 'compact' : size < 90 ? 'standard' : 'detailed')

export interface MedalSpec {
  /** A built-in achievement's active key (a superseded key uses its successor's artwork). */
  artKey?: string
  state?: MedalState
  /** The anonymous locked secret, or an earned secret's frame (its photo, if any, is laid over the face separately). */
  secret?: 'locked' | 'earned'
  detail: MedalDetail
  /** Prefix for element ids, unique within the page when the SVG is inlined. */
  idPrefix?: string
}

const rad = Math.PI / 180
const P = (x: number, y: number) => `${x.toFixed(2)} ${y.toFixed(2)}`

const RAYS = Array.from({ length: 24 }, (_, i) => {
  const a = i * 15 * rad, w = 4.2 * rad
  return `M${P(60 + 50 * Math.cos(a - w), 60 + 50 * Math.sin(a - w))}L${P(60 + 59.5 * Math.cos(a), 60 + 59.5 * Math.sin(a))}L${P(60 + 50 * Math.cos(a + w), 60 + 50 * Math.sin(a + w))}Z`
}).join('')

const LAUREL = (() => {
  const leaf = (phi: number, dir: number) => {
    const c = [60 + 47 * Math.cos(phi), 60 + 47 * Math.sin(phi)]
    const t = [-Math.sin(phi) * dir, Math.cos(phi) * dir]
    const n = [Math.cos(phi), Math.sin(phi)]
    const L = 5.2, W = 2.5
    const p0 = [c[0] - t[0] * L, c[1] - t[1] * L], p1 = [c[0] + t[0] * L, c[1] + t[1] * L]
    return `M${P(p0[0], p0[1])}Q${P(c[0] + n[0] * W, c[1] + n[1] * W)} ${P(p1[0], p1[1])}Q${P(c[0] - n[0] * W, c[1] - n[1] * W)} ${P(p0[0], p0[1])}Z`
  }
  let d = ''
  for (let k = 0; k < 6; k++) d += leaf((101 + k * 12.5) * rad, 1) + leaf((79 - k * 12.5) * rad, -1)
  return d
})()

const CROWN = Array.from({ length: 10 }, (_, i) => {
  const r = i % 2 ? 3.4 : 8, a = (-90 + i * 36) * rad
  return `${i ? 'L' : 'M'}${P(60 + r * Math.cos(a), 9 + r * Math.sin(a))}`
}).join('') + 'Z'

/** The centre: a stroked symbol, or a numeral in the bundled stroke font, and the label beneath when it fits. */
function centre(art: Pick<MedalArt, 'glyph' | 'numeral' | 'sub'>, ink: string, detail: MedalDetail): string {
  const small = detail === 'compact'
  const sub = detail === 'detailed' && art.sub ? art.sub : null
  const parts: string[] = []
  if (art.glyph) parts.push(`<path d="${art.glyph}" stroke-width="${small ? 5.2 : 4.2}"/>`)
  if (art.numeral) {
    const length = art.numeral.length
    const height = sub ? [26, 26, 23, 19, 15][Math.min(length, 4)] : [32, 32, 28, 22, 17][Math.min(length, 4)]
    const middle = sub ? 53 : 60
    parts.push(`<path d="${strokeText(art.numeral, 60, middle - height / 2, height)}" stroke-width="${Math.max(3.2, height * 0.16)}"/>`)
  }
  if (sub) parts.push(`<path d="${strokeText(sub, 60, art.numeral ? 75 : 84, 8, 2.6)}" stroke-width="1.7"/>`)
  return `<g fill="none" stroke="${ink}" stroke-linecap="round" stroke-linejoin="round">${parts.join('')}</g>`
}

/** One hex colour between two others. */
const between = (a: string, b: string, t: number) =>
  `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('')}`

/**
 * The medal as a standalone SVG document in a 120 × 120 view box, or null for an unknown key. Locked artwork is
 * desaturated and faded with an SVG filter (not CSS, so every renderer agrees); the keyline and the lock mark are drawn
 * outside the faded group, so a locked medal keeps its edge contrast.
 */
export function medalSvg(spec: MedalSpec): string | null {
  return draw(spec, false)
}

/**
 * The other side of an earned medal: the same rim and ornament around a plain field of the rim's own metal, where the detail view
 * sets the engraving as text. Drawn in the browser when a detail opens, so it adds no image. `ink` is the engraving's colour.
 */
export function medalBack(spec: Pick<MedalSpec, 'artKey' | 'idPrefix'> & { secret?: 'earned' }): { svg: string; ink: string } | null {
  const svg = draw({ ...spec, detail: 'detailed' }, true)
  const rim = spec.secret ? SECRET.rim : spec.artKey ? medalArtFor(spec.artKey)?.rim : null
  return svg && rim ? { svg, ink: rim.rimDeep } : null
}

function draw({ artKey, state = 'earned', secret, detail, idPrefix = 'm' }: MedalSpec, back: boolean): string | null {
  const art = secret ? null : artKey ? medalArtFor(artKey) : null
  let rim: RimTone, face: FaceTone, prestige: MedalArt['prestige']
  if (secret === 'locked') { rim = SECRET.rim; face = SECRET.face; prestige = 0 }
  else if (secret === 'earned') { rim = { ...SECRET.rim, rimLight: SECRET.earnedRimLight }; face = SECRET.earnedFace; prestige = 1 }
  else if (art) { rim = art.rim; face = art.face; prestige = art.prestige }
  else return null

  if (back) {
    const light = secret ? SECRET.earnedRimLight : rim.rimLight
    face = { ...face, face: light, faceDeep: between(light, secret ? '#8d7340' : rim.rim, 0.5) }
  }

  const small = detail === 'compact'
  const locked = !secret && state === 'locked'
  const faceId = `${idPrefix}-face`, rimId = `${idPrefix}-rim`, greyId = `${idPrefix}-grey`
  const body: string[] = []
  if (prestige >= 3) body.push(`<path d="${RAYS}" fill="${rim.rimLight}" stroke="${rim.rimDeep}" stroke-width="0.6"/>`)
  body.push(`<circle cx="60" cy="60" r="52" fill="url(#${rimId})" stroke="${rim.rimDeep}" stroke-width="1.5"/>`)
  if (prestige === 1) body.push(`<circle cx="60" cy="60" r="47" fill="none" stroke="${rim.rimLight}" stroke-width="2.6" stroke-dasharray="0 6.15" stroke-linecap="round"/>`)
  if (prestige >= 2) body.push(`<circle cx="60" cy="60" r="50" fill="none" stroke="${rim.rimLight}" stroke-opacity="0.7" stroke-width="1"/>`)
  if (prestige >= 2 && !small) body.push(`<path d="${LAUREL}" fill="${rim.rimLight}" stroke="${rim.rimDeep}" stroke-width="0.5"/>`)
  if (prestige >= 2 && small) body.push(`<circle cx="60" cy="60" r="46.5" fill="none" stroke="${rim.rimLight}" stroke-width="2.4"/>`)
  body.push(`<circle cx="60" cy="60" r="42" fill="url(#${faceId})" stroke="${rim.rimDeep}" stroke-width="1.2"/>`)
  body.push(`<circle cx="60" cy="60" r="37.5" fill="none" stroke="${face.ink}" stroke-opacity="0.22" stroke-width="1"/>`)
  if (!back) body.push(centre(secret === 'locked' ? { numeral: '?' } : secret === 'earned' ? { glyph: GLYPHS.sparkle } : art!, face.ink, detail))
  if (prestige >= 3) body.push(`<path d="${CROWN}" fill="${rim.rimLight}" stroke="${rim.rimDeep}" stroke-width="1"/>`)

  const outer: string[] = []
  if (secret) outer.push(`<circle cx="60" cy="60" r="57" fill="none" stroke="${SECRET.ring}" stroke-width="3"${secret === 'locked' ? ' stroke-dasharray="5 4"' : ''}/>`)
  outer.push(`<circle cx="60" cy="60" r="53.6" fill="none" stroke="${KEYLINE}" stroke-width="${small ? 1.8 : 1.3}"/>`)
  if (locked) {
    outer.push('<g><circle cx="97" cy="97" r="17" fill="#2b2b2e" stroke="#f2f2f2" stroke-width="2.4"/>' +
      '<g transform="translate(86.5 86.5) scale(0.875)" fill="none" stroke="#f2f2f2" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">' +
      '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></g></g>')
  }

  // Greyscale, then contrast 0.9 around mid-grey: the same result the earlier CSS filter gave in browsers.
  const grey = locked
    ? `<filter id="${greyId}" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0"/>` +
      '<feComponentTransfer><feFuncR type="linear" slope="0.9" intercept="0.05"/><feFuncG type="linear" slope="0.9" intercept="0.05"/>' +
      '<feFuncB type="linear" slope="0.9" intercept="0.05"/></feComponentTransfer></filter>'
    : ''
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">' +
    '<defs>' +
    `<radialGradient id="${faceId}" cx="38%" cy="32%" r="75%"><stop offset="0" stop-color="${face.face}"/><stop offset="1" stop-color="${face.faceDeep}"/></radialGradient>` +
    `<linearGradient id="${rimId}" x1="0.1" y1="0" x2="0.9" y2="1"><stop offset="0" stop-color="${rim.rimLight}"/><stop offset="0.45" stop-color="${rim.rim}"/><stop offset="1" stop-color="${rim.rimDeep}"/></linearGradient>` +
    grey + '</defs>' +
    `<g${locked ? ` filter="url(#${greyId})" opacity="0.5"` : ''}>${body.join('')}</g>` +
    outer.join('') + '</svg>'
}
