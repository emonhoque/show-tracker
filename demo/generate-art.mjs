// Generates the demo's synthetic artwork (TD-01b, owner corrections D-03 to D-06): show posters, release covers, artist
// images and merchandise photos, written to demo/art as WebP. Everything is drawn here from code (SVG and CSS rendered
// by Chromium, encoded by sharp): no photographs, no outside services, no real artists or trademarks. The names, venues
// and items come from demo/seed.mjs, so the artwork always matches the data. Posters carry no dates, because the demo
// moves its dates forward every week.
//
// The output is committed; the demo build only copies it (demo/prepare.mjs). Run this again only to change the artwork:
//   DEMO_PLAYWRIGHT=file:///…/playwright-core/index.mjs CHROMIUM_PATH=…/chrome.exe node demo/generate-art.mjs [kind] [name] [--missing]
// --missing draws only the pictures that are not in demo/art yet.
// Fonts: Satoshi (the application's own) and Geist / Geist Mono (SIL OFL, shipped with Next.js), plus a few Windows
// display faces for variety, all rasterised into the images.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { ARTISTS, GROUPS, MERCH, RELEASES, SHOWS, VENUES, art } from './seed.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const out = join(here, 'art')
const onlyMissing = process.argv.includes('--missing') // draw only the pictures that are not there yet
const [onlyKind, onlyName] = process.argv.slice(2).filter((word) => word !== '--missing')

const font = (path) => readFileSync(join(root, path)).toString('base64')
const SATOSHI = font('public/assets/fonts/satoshi-variable.woff2')
const GEIST = font('node_modules/next/dist/next-devtools/server/font/geist-latin.woff2')
const GEIST_MONO = font('node_modules/next/dist/next-devtools/server/font/geist-mono-latin.woff2')

// --- utilities ------------------------------------------------------------------------------------------------------

const hash = (s) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261)
function rng(seed) {
  let a = hash(seed)
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const between = (r, a, b) => a + (b - a) * r()
const pick = (r, list) => list[Math.floor(r() * list.length)]
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const f = (n) => Math.round(n * 10) / 10
/** Brightness of a colour, 0 to 255: whether an image is a light or a dark one. */
const luma = (color) => { const n = parseInt(color.slice(1), 16); return 0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255) }
let uid = 0
const id = (name) => `${name}${++uid}`

/** Fractal-noise grain over the whole image. */
function grain(w, h, opacity = 0.18, freq = 0.85, seed = 3) {
  const g = id('grain')
  return `<filter id="${g}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="2" seed="${seed}" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter>
    <rect width="${w}" height="${h}" filter="url(#${g})" opacity="${opacity}" style="mix-blend-mode:overlay"/>`
}
const blur = (std) => { const b = id('blur'); return [b, `<filter id="${b}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${std}"/></filter>`] }
const glow = (std) => { const g = id('glow'); return [g, `<filter id="${g}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${std}" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`] }
const shadow = (dy, std, opacity) => { const s = id('shadow'); return [s, `<filter id="${s}" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="${dy}" stdDeviation="${std}" flood-color="#000" flood-opacity="${opacity}"/></filter>`] }
const linear = (stops, x2 = 0, y2 = 1) => { const g = id('lin'); return [g, `<linearGradient id="${g}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</linearGradient>`] }
const radial = (stops, cx = 0.5, cy = 0.5, rr = 0.5) => { const g = id('rad'); return [g, `<radialGradient id="${g}" cx="${cx}" cy="${cy}" r="${rr}">${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</radialGradient>`] }

/** A smooth closed or open path through points (Catmull-Rom to Bezier). */
function smooth(points, closed = false) {
  const p = closed ? [points.at(-1), ...points, points[0], points[1]] : [points[0], ...points, points.at(-1)]
  let d = `M${f(p[1][0])},${f(p[1][1])}`
  for (let i = 1; i < p.length - 2; i++) {
    const [p0, p1, p2, p3] = [p[i - 1], p[i], p[i + 1], p[i + 2]]
    d += ` C${f(p1[0] + (p2[0] - p0[0]) / 6)},${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)},${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])},${f(p2[1])}`
  }
  return d + (closed ? 'Z' : '')
}
const ridge = (r, w, y, rough, steps = 9) => Array.from({ length: steps + 1 }, (_, i) => [(w * i) / steps, y + between(r, -rough, rough)])

// --- identities -----------------------------------------------------------------------------------------------------
// Each fictional artist has a palette, a motif and a typeface, shared by its posters, covers, image and merchandise.

const ID = {
  aurora: { bg: '#0a0f2a', c: ['#31e3c4', '#7b5cff', '#ff5fa2'], ink: '#f4f1ff', type: 'Satoshi', weight: 800, motif: 'aurora', members: [['long', 1]] },
  static: { bg: '#f1d5cf', c: ['#e88c9a', '#f6b89a', '#b9a3d9'], ink: '#3a2230', type: 'Georgia', italic: true, weight: 400, motif: 'bloom', members: [['short', 0.92], ['long', 1], ['curly', 0.96], ['bob', 0.9]] },
  glass: { bg: '#dcebf5', c: ['#2f6db5', '#e63b2e', '#f7efe2'], ink: '#10243d', type: 'Bahnschrift', weight: 700, condensed: true, motif: 'glass', members: [['cap', 0.95], ['short', 1], ['long', 0.92], ['short', 0.97]] },
  mira: { bg: '#f2ead8', c: ['#c99a3b', '#1d1a17', '#8a2f2a'], ink: '#1d1a17', type: 'Georgia', weight: 400, motif: 'sun', members: [['bun', 1]] },
  night: { bg: '#0d0d0d', c: ['#d7ff3a', '#5b5b5b', '#ffffff'], ink: '#d7ff3a', type: 'GeistMono', weight: 700, motif: 'grid', members: [['headphones', 1], ['short', 0.96]] },
  hollow: { bg: '#e9dcc3', c: ['#2f4a3a', '#a4552c', '#6d7f73'], ink: '#2a2a22', type: 'Georgia', weight: 700, caps: true, motif: 'coast', members: [['beanie', 0.95], ['long', 1], ['hat', 0.98]] },
  paper: { bg: '#e8e2f4', c: ['#9c8ad8', '#8fd3c1', '#f2a7c3'], ink: '#2c2a4a', type: 'Satoshi', weight: 500, motif: 'orbit', members: [['bob', 0.95], ['short', 1], ['ponytail', 0.92]] },
  kestrel: { bg: '#18181b', c: ['#e8e8e8', '#ff3b30', '#6e6e73'], ink: '#f2f2f2', type: 'Bahnschrift', weight: 700, motif: 'wing', members: [['headphones', 1]] },
  lumen: { bg: '#1b0f2e', c: ['#ffb347', '#ff4f8b', '#7a3cff'], ink: '#fff3e6', type: 'Satoshi', weight: 300, motif: 'rays', members: [['curly', 1]] },
  coral: { bg: '#14213d', c: ['#ff6f61', '#2ec4f1', '#ffd23f'], ink: '#fff7f0', type: 'GeistMono', weight: 800, motif: 'pixels', members: [['bob', 1], ['cap', 0.96]] },
  saltwater: { bg: '#dfe8e6', c: ['#3d6b73', '#8fb3ad', '#1f3a40'], ink: '#1f3a40', type: 'Georgia', italic: true, weight: 400, motif: 'waves', members: [['long', 0.86], ['short', 0.9], ['bun', 0.95], ['beanie', 0.88], ['curly', 0.84]] },
  neon: { bg: '#1d0b30', c: ['#c6ff3d', '#ff8a1f', '#d946ef'], ink: '#fdf4ff', type: 'Satoshi', italic: true, weight: 900, motif: 'disco', members: [['curly', 1], ['bob', 0.94], ['cap', 0.97]] },
  quiet: { bg: '#0c0c0e', c: ['#ff7a1a', '#ffcf8a', '#3a3a40'], ink: '#f5efe6', type: 'Satoshi', weight: 300, spaced: true, motif: 'horizon', members: [['short', 0.9], ['long', 0.95], ['beanie', 1], ['short', 0.93]] },
  juniper: { bg: '#e7e3d4', c: ['#5b6b4f', '#2d2d2a', '#b08a5a'], ink: '#2d2d2a', type: 'Rockwell', weight: 700, motif: 'branch', members: [['hat', 1], ['long', 0.95]] },
  ferry: { bg: '#06122b', c: ['#35e0ff', '#2a5cff', '#f8f3c4'], ink: '#e8faff', type: 'Satoshi', weight: 700, motif: 'ferry', members: [['cap', 1]] },
  lowtide: { bg: '#f4f1ea', c: ['#111111', '#ffe14d', '#e5412d'], ink: '#111111', type: 'Impact', weight: 400, motif: 'xerox', members: [['spiky', 1], ['beanie', 0.95], ['long', 0.97], ['short', 0.93]] },
}
const SERIES_ID = {
  solstice: { bg: '#ffb267', c: ['#ff6b4a', '#1f6f78', '#ffe08a'], ink: '#2b1a12', type: 'Satoshi', weight: 900, motif: 'solstice', foot: '#0e3d43', footInk: '#fff6e5' },
  bloom: { bg: '#e9f6ef', c: ['#ff8fb1', '#ffd166', '#6cc5a3'], ink: '#24413a', type: 'Satoshi', weight: 800, motif: 'springbloom', foot: '#ffffff', footInk: '#24413a' },
  ferryrun: { ...ID_FERRY_SERIES() },
  hollowrun: { bg: '#d9e3ea', c: ['#23384a', '#8fb0c4', '#ffffff'], ink: '#18242f', type: 'Georgia', weight: 700, caps: true, motif: 'winterrun' },
}
function ID_FERRY_SERIES() { return { bg: '#071633', c: ['#35e0ff', '#ff4fd8', '#f8f3c4'], ink: '#e8faff', type: 'Satoshi', weight: 900, motif: 'harbor' } }
const fontStack = (type) => ({
  Satoshi: "'Satoshi', sans-serif", Georgia: "Georgia, 'Times New Roman', serif", Bahnschrift: "Bahnschrift, 'Segoe UI', sans-serif",
  GeistMono: "'GeistMono', Consolas, monospace", Rockwell: "Rockwell, Georgia, serif", Impact: "Impact, 'Arial Black', sans-serif",
}[type] ?? "'Satoshi', sans-serif")

// --- motifs: full-bleed SVG artwork, (w, h, palette, random) -> SVG elements ----------------------------------------------

const MOTIFS = {
  aurora(w, h, P, r) {
    const [bg, bgDefs] = linear([[0, '#050819'], [0.6, P.bg], [1, '#1a1446']])
    const [b, blurDef] = blur(w * 0.03)
    const [b2, blurDef2] = blur(w * 0.012)
    const bands = [0, 1, 2, 3].map((i) => {
      const y = h * (0.12 + 0.11 * i)
      const top = ridge(r, w * 1.2, y, h * 0.09, 6).map(([x, yy]) => [x - w * 0.1, yy])
      const thick = h * between(r, 0.08, 0.16)
      const [g, gd] = linear([[0, P.c[i % 3], 0], [0.35, P.c[i % 3], 0.85], [1, P.c[(i + 1) % 3], 0]])
      const d = smooth(top) + ' L' + [...top].reverse().map(([x, yy]) => `${f(x)},${f(yy + thick)}`).join(' L') + 'Z'
      return `<defs>${gd}</defs><path d="${d}" fill="url(#${g})" filter="url(#${i % 2 ? b2 : b})" opacity="${between(r, 0.55, 0.9)}"/>`
    }).join('')
    const stars = Array.from({ length: 90 }, () => `<circle cx="${f(between(r, 0, w))}" cy="${f(between(r, 0, h * 0.7))}" r="${f(between(r, 0.4, 1.6))}" fill="#fff" opacity="${f(between(r, 0.2, 0.9))}"/>`).join('')
    const far = ridge(r, w, h * 0.78, h * 0.05, 12)
    const near = ridge(r, w, h * 0.86, h * 0.04, 7)
    return `<defs>${bgDefs}${blurDef}${blurDef2}</defs><rect width="${w}" height="${h}" fill="url(#${bg})"/>${stars}${bands}
      <path d="M0,${h} L${far.map(([x, y]) => `${f(x)},${f(y)}`).join(' L')} L${w},${h}Z" fill="#0b1233"/>
      <path d="${smooth(near)} L${w},${h} L0,${h}Z" fill="#04060f"/>`
  },
  bloom(w, h, P, r) {
    const [b, bd] = blur(w * 0.07)
    const [s, sd] = blur(`${w * 0.09} ${w * 0.012}`)
    const cx = w * between(r, 0.35, 0.65), cy = h * between(r, 0.3, 0.55)
    const petals = Array.from({ length: 9 }, (_, i) => {
      const a = (i / 9) * Math.PI * 2 + between(r, -0.2, 0.2), d = w * between(r, 0.12, 0.26)
      return `<ellipse cx="${f(cx + Math.cos(a) * d)}" cy="${f(cy + Math.sin(a) * d)}" rx="${f(w * between(r, 0.1, 0.2))}" ry="${f(w * between(r, 0.16, 0.28))}" transform="rotate(${f((a * 180) / Math.PI + 90)} ${f(cx + Math.cos(a) * d)} ${f(cy + Math.sin(a) * d)})" fill="${P.c[i % 3]}" opacity="0.8"/>`
    }).join('')
    return `<defs>${bd}${sd}</defs><rect width="${w}" height="${h}" fill="${P.bg}"/>
      <g filter="url(#${b})">${petals}<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(w * 0.11)}" fill="#fff6ee"/></g>
      <g filter="url(#${s})" opacity="0.55"><rect x="0" y="${f(cy - h * 0.04)}" width="${w}" height="${f(h * 0.05)}" fill="#fff"/><rect x="0" y="${f(cy + h * 0.2)}" width="${w}" height="${f(h * 0.03)}" fill="${P.c[2]}"/></g>
      ${grain(w, h, 0.5, 0.7)}`
  },
  glass(w, h, P, r) {
    const vx = w * 0.5, vy = h * 0.46
    const [sky, skyDefs] = linear([[0, '#f7fbff'], [1, P.bg]])
    const lines = Array.from({ length: 11 }, (_, i) => `<line x1="${vx}" y1="${vy}" x2="${f(-w * 0.5 + (i * w * 2) / 10)}" y2="${h}" stroke="#fff" stroke-width="1.4" opacity="0.7"/>`).join('')
    const shards = Array.from({ length: 9 }, (_, i) => {
      const x = between(r, -0.1, 1) * w, y = between(r, -0.1, 0.8) * h, s = w * between(r, 0.12, 0.34)
      const pts = [[x, y], [x + s * between(r, 0.4, 1), y + s * between(r, -0.3, 0.3)], [x + s * between(r, 0, 0.8), y + s * between(r, 0.5, 1.1)]]
      if (r() > 0.5) pts.push([x - s * between(r, 0, 0.3), y + s * between(r, 0.3, 0.8)])
      return `<polygon points="${pts.map(([a, b]) => `${f(a)},${f(b)}`).join(' ')}" fill="${P.c[i % 2]}" opacity="${f(between(r, 0.18, 0.6))}" stroke="#fff" stroke-width="${r() > 0.6 ? 1.5 : 0}" style="mix-blend-mode:multiply"/>`
    }).join('')
    const px = w * 0.72, py = h * 0.2, ps = w * 0.09
    return `<defs>${skyDefs}</defs><rect width="${w}" height="${h}" fill="url(#${sky})"/>
      <polygon points="${vx},${vy} ${w * 1.4},${h} ${-w * 0.4},${h}" fill="${P.c[0]}" opacity="0.12"/>${lines}
      <line x1="${vx}" y1="${vy}" x2="${vx}" y2="${h}" stroke="${P.c[2]}" stroke-width="6" stroke-dasharray="18 22"/>${shards}
      <polygon points="${px},${py} ${f(px + ps * 1.6)},${f(py - ps * 0.5)} ${f(px + ps * 0.6)},${f(py + ps * 0.5)}" fill="${P.c[1]}"/>
      <polygon points="${f(px + ps * 0.6)},${f(py + ps * 0.5)} ${f(px + ps * 1.6)},${f(py - ps * 0.5)} ${f(px + ps * 0.75)},${f(py + ps * 0.95)}" fill="#b72a20"/>
      ${grain(w, h, 0.14)}`
  },
  sun(w, h, P, r) {
    const cx = w * 0.5, cy = h * 0.43, R = w * 0.31
    const [g, gd] = radial([[0, '#f0cf7a'], [0.7, P.c[0]], [1, '#a77a24']], 0.4, 0.35, 0.7)
    const arcs = Array.from({ length: 7 }, (_, i) => `<circle cx="${cx}" cy="${cy}" r="${f(R + 18 + i * 13)}" fill="none" stroke="${P.c[1]}" stroke-width="0.9" stroke-dasharray="${f(between(r, 40, 220))} ${f(between(r, 30, 120))}" opacity="0.55"/>`).join('')
    const s = R / 120, ox = cx - 30 * s, oy = cy - 90 * s
    const profile = `M${f(ox)},${f(oy)} C${f(ox + 40 * s)},${f(oy - 10 * s)} ${f(ox + 62 * s)},${f(oy + 30 * s)} ${f(ox + 58 * s)},${f(oy + 70 * s)} L${f(ox + 78 * s)},${f(oy + 98 * s)} L${f(ox + 62 * s)},${f(oy + 104 * s)} C${f(ox + 66 * s)},${f(oy + 116 * s)} ${f(ox + 60 * s)},${f(oy + 120 * s)} ${f(ox + 64 * s)},${f(oy + 128 * s)} C${f(ox + 58 * s)},${f(oy + 136 * s)} ${f(ox + 62 * s)},${f(oy + 146 * s)} ${f(ox + 50 * s)},${f(oy + 152 * s)} C${f(ox + 40 * s)},${f(oy + 160 * s)} ${f(ox + 20 * s)},${f(oy + 156 * s)} ${f(ox + 14 * s)},${f(oy + 180 * s)}`
    return `<defs>${gd}</defs><rect width="${w}" height="${h}" fill="${P.bg}"/>${arcs}
      <circle cx="${cx}" cy="${cy}" r="${R}" fill="url(#${g})"/>
      <path d="${profile}" fill="none" stroke="${P.c[1]}" stroke-width="${f(2.2 * s)}" stroke-linecap="round"/>
      <line x1="${f(w * 0.08)}" y1="${f(cy + R * 0.62)}" x2="${f(w * 0.92)}" y2="${f(cy + R * 0.62)}" stroke="${P.c[1]}" stroke-width="1.2"/>
      <circle cx="${f(cx + R * 0.82)}" cy="${f(cy - R * 0.74)}" r="${f(w * 0.028)}" fill="${P.c[2]}"/>${grain(w, h, 0.22)}`
  },
  grid(w, h, P, r) {
    const step = w / 12
    const grid = Array.from({ length: 13 }, (_, i) => `<line x1="${f(i * step)}" y1="0" x2="${f(i * step)}" y2="${h}" stroke="#262626" stroke-width="1"/>`).join('')
      + Array.from({ length: Math.ceil(h / step) + 1 }, (_, i) => `<line x1="0" y1="${f(i * step)}" x2="${w}" y2="${f(i * step)}" stroke="#262626" stroke-width="1"/>`).join('')
    const cx = step * Math.round(between(r, 4, 9)), cy = step * Math.round(between(r, 6.5, 8.5))
    const bars = Array.from({ length: 28 }, (_, i) => `<rect x="${f(w * 0.62 + i * step * 0.16)}" y="${f(h - step * 2.2)}" width="${f(step * between(r, 0.03, 0.11))}" height="${f(step * 1.1)}" fill="${P.c[2]}" opacity="0.85"/>`).join('')
    const bx = step * pick(r, [1, 2, 7]), by = step * pick(r, [3.5, 4, 4.5]), bw = step * pick(r, [3, 4]), bh = step * pick(r, [4, 5, 6])
    return `<rect width="${w}" height="${h}" fill="${P.bg}"/>${grid}
      <rect x="${f(bx)}" y="${f(by)}" width="${f(bw)}" height="${f(bh)}" fill="${P.c[0]}"/>
      <rect x="${f(bx + step * 0.5)}" y="${f(by + step * 0.5)}" width="${f(bw - step)}" height="${f(bh - step)}" fill="none" stroke="${P.bg}" stroke-width="2"/>
      <circle cx="${cx}" cy="${cy}" r="${f(step * 2.4)}" fill="none" stroke="${P.c[0]}" stroke-width="2.5"/>
      <circle cx="${cx}" cy="${cy}" r="${f(step * 1.2)}" fill="none" stroke="${P.c[0]}" stroke-width="1" stroke-dasharray="4 6"/>
      <line x1="${f(cx - step * 3)}" y1="${cy}" x2="${f(cx + step * 3)}" y2="${cy}" stroke="${P.c[0]}" stroke-width="1"/>
      <line x1="${cx}" y1="${f(cy - step * 3)}" x2="${cx}" y2="${f(cy + step * 3)}" stroke="${P.c[0]}" stroke-width="1"/>
      ${bars}${grain(w, h, 0.25)}`
  },
  coast(w, h, P, r, opts = {}) {
    const layers = opts.winter
      ? ['#5d7a8f', '#3b5568', '#23384a']
      : [P.c[2], '#4c6a52', P.c[0]]
    const sun = `<circle cx="${f(w * between(r, 0.6, 0.8))}" cy="${f(h * 0.24)}" r="${f(w * 0.12)}" fill="${opts.winter ? '#f4f8fb' : P.c[1]}" opacity="${opts.winter ? 0.9 : 1}"/>`
    const hatch = id('hatch')
    const cliffs = layers.map((color, i) => {
      const y = h * (0.42 + i * 0.1)
      const pts = []
      let x = -10, yy = y
      while (x < w * (0.75 - i * 0.12)) { pts.push([x, yy]); x += between(r, 20, 60); yy = y + between(r, -h * 0.06, h * 0.02) }
      pts.push([x + 30, h * 0.72])
      return `<path d="M-10,${h} L${pts.map(([a, b]) => `${f(a)},${f(b)}`).join(' L')} L${f(x + 30)},${h}Z" fill="${color}"/><path d="M-10,${h} L${pts.map(([a, b]) => `${f(a)},${f(b)}`).join(' L')} L${f(x + 30)},${h}Z" fill="url(#${hatch})" opacity="0.25"/>`
    }).join('')
    const waves = Array.from({ length: 14 }, (_, i) => {
      const y = h * 0.72 + i * h * 0.022, amp = 3 + i * 0.4, len = 26 + i * 3
      let d = `M0,${f(y)}`
      for (let x = 0; x <= w; x += len) d += ` q${f(len / 4)},${-amp} ${f(len / 2)},0 t${f(len / 2)},0`
      return `<path d="${d}" fill="none" stroke="${opts.winter ? '#23384a' : P.c[0]}" stroke-width="${f(1 + i * 0.12)}" opacity="${f(0.45 + i * 0.03)}"/>`
    }).join('')
    const birds = Array.from({ length: 5 }, () => { const x = between(r, 0.1, 0.6) * w, y = between(r, 0.12, 0.32) * h, s = between(r, 6, 12); return `<path d="M${f(x - s)},${f(y)} q${f(s / 2)},${f(-s / 2)} ${f(s)},0 q${f(s / 2)},${f(-s / 2)} ${f(s)},0" fill="none" stroke="${P.ink ?? '#222'}" stroke-width="1.6"/>` }).join('')
    const snow = opts.winter ? Array.from({ length: 140 }, () => `<circle cx="${f(between(r, 0, w))}" cy="${f(between(r, 0, h))}" r="${f(between(r, 0.8, 2.6))}" fill="#fff" opacity="${f(between(r, 0.5, 0.95))}"/>`).join('') : ''
    return `<defs><pattern id="${hatch}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><line x1="0" y1="0" x2="0" y2="6" stroke="#000" stroke-width="1.2"/></pattern></defs>
      <rect width="${w}" height="${h}" fill="${opts.winter ? '#d9e3ea' : P.bg}"/>${sun}${birds}${cliffs}
      <rect x="0" y="${f(h * 0.715)}" width="${w}" height="${f(h * 0.3)}" fill="${opts.winter ? '#c4d3dd' : '#d8c8a8'}" opacity="0.6"/>${waves}${snow}${grain(w, h, 0.3)}`
  },
  orbit(w, h, P, r) {
    const cx = w * 0.5, cy = h * 0.45
    const [planet, pd] = radial([[0, '#ffffff'], [0.35, P.c[1]], [1, P.c[0]]], 0.35, 0.3, 0.8)
    const [sh, sd] = shadow(6, 6, 0.18)
    const orbits = Array.from({ length: 5 }, (_, i) => `<ellipse cx="${cx}" cy="${cy}" rx="${f(w * (0.22 + i * 0.09))}" ry="${f(w * (0.08 + i * 0.035))}" fill="none" stroke="${P.ink}" stroke-width="1.2" opacity="0.35" ${i % 2 ? 'stroke-dasharray="3 7"' : ''} transform="rotate(-18 ${cx} ${cy})"/>`).join('')
    const sat = (x, y, s, a) => `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(a)}) scale(${f(s)})"><rect x="-9" y="-7" width="18" height="14" rx="2" fill="${P.ink}"/><rect x="-40" y="-5" width="27" height="10" fill="${P.c[2]}" stroke="${P.ink}" stroke-width="1.2"/><rect x="13" y="-5" width="27" height="10" fill="${P.c[2]}" stroke="${P.ink}" stroke-width="1.2"/><line x1="-31" y1="-5" x2="-31" y2="5" stroke="${P.ink}"/><line x1="-22" y1="-5" x2="-22" y2="5" stroke="${P.ink}"/><line x1="22" y1="-5" x2="22" y2="5" stroke="${P.ink}"/><line x1="31" y1="-5" x2="31" y2="5" stroke="${P.ink}"/><line x1="0" y1="-7" x2="0" y2="-16" stroke="${P.ink}" stroke-width="1.5"/><circle cx="0" cy="-17" r="2.5" fill="${P.ink}"/></g>`
    const sats = [0, 1, 2].map((i) => { const a = between(r, 0, Math.PI * 2), rx = w * (0.31 + i * 0.09), ry = w * (0.115 + i * 0.035); const x = cx + Math.cos(a) * rx, y = cy + Math.sin(a) * ry; const rot = -18 * Math.PI / 180; return sat(cx + (x - cx) * Math.cos(rot) - (y - cy) * Math.sin(rot), cy + (x - cx) * Math.sin(rot) + (y - cy) * Math.cos(rot), w / 600 * between(r, 0.8, 1.3), between(r, -40, 40)) }).join('')
    const cuts = Array.from({ length: 4 }, (_, i) => `<circle cx="${f(pick(r, [0.08, 0.92]) * w + between(r, -30, 30))}" cy="${f(between(r, 0.05, 0.95) * h)}" r="${f(w * between(r, 0.05, 0.12))}" fill="${P.c[i % 3]}" filter="url(#${sh})"/>`).join('')
    const stars = Array.from({ length: 30 }, () => `<circle cx="${f(between(r, 0, w))}" cy="${f(between(r, 0, h))}" r="${f(between(r, 0.6, 1.8))}" fill="${P.ink}" opacity="0.4"/>`).join('')
    return `<defs>${pd}${sd}</defs><rect width="${w}" height="${h}" fill="${P.bg}"/>${stars}${cuts}${orbits}<circle cx="${cx}" cy="${cy}" r="${f(w * 0.16)}" fill="url(#${planet})" filter="url(#${sh})"/>${sats}${grain(w, h, 0.2)}`
  },
  wing(w, h, P, r) {
    const px = w * 0.32, py = h * 0.62
    const feathers = Array.from({ length: 12 }, (_, i) => {
      const a = (-160 + i * 11 + between(r, -2, 2)) * Math.PI / 180, len = w * (0.42 + i * 0.03)
      const a2 = a + 0.13
      return `<polygon points="${f(px)},${f(py)} ${f(px + Math.cos(a) * len)},${f(py + Math.sin(a) * len)} ${f(px + Math.cos(a2) * len * 0.92)},${f(py + Math.sin(a2) * len * 0.92)}" fill="${['#3a3a3f', '#55555c', '#77777f', '#9a9aa2'][i % 4]}" opacity="0.92"/>`
    }).join('')
    const lines = Array.from({ length: 16 }, (_, i) => `<line x1="${f(-w * 0.2 + i * w * 0.1)}" y1="${h}" x2="${f(i * w * 0.1 + w * 0.3)}" y2="0" stroke="#fff" stroke-width="0.6" opacity="0.08"/>`).join('')
    return `<rect width="${w}" height="${h}" fill="${P.bg}"/>${lines}${feathers}
      <circle cx="${f(w * 0.74)}" cy="${f(h * 0.3)}" r="${f(w * 0.075)}" fill="${P.c[1]}"/>
      <line x1="${f(w * 0.08)}" y1="${f(h * 0.82)}" x2="${f(w * 0.92)}" y2="${f(h * 0.82)}" stroke="${P.c[0]}" stroke-width="1.5" opacity="0.6"/>${grain(w, h, 0.28)}`
  },
  rays(w, h, P, r) {
    const cx = w * 0.5, cy = h * 0.34
    const [orb, od] = radial([[0, '#fff6e0'], [0.18, P.c[0]], [0.5, P.c[1], 0.55], [1, P.c[2], 0]])
    const [beam, bd] = linear([[0, P.c[0], 0.55], [1, P.c[1], 0]])
    const [b, blurDef] = blur(3)
    const beams = Array.from({ length: 11 }, (_, i) => { const x = -w * 0.3 + (i * w * 1.6) / 10, spread = w * 0.04; return `<polygon points="${cx},${cy} ${f(x - spread)},${h} ${f(x + spread)},${h}" fill="url(#${beam})" opacity="${f(between(r, 0.18, 0.4))}" filter="url(#${b})"/>` }).join('')
    const dust = Array.from({ length: 70 }, () => `<circle cx="${f(between(r, 0, w))}" cy="${f(between(r, h * 0.2, h))}" r="${f(between(r, 0.5, 2))}" fill="${P.c[0]}" opacity="${f(between(r, 0.2, 0.8))}"/>`).join('')
    return `<defs>${od}${bd}${blurDef}</defs><rect width="${w}" height="${h}" fill="${P.bg}"/>${beams}
      <circle cx="${cx}" cy="${cy}" r="${f(w * 0.5)}" fill="url(#${orb})"/>${dust}
      <rect x="0" y="${f(h * 0.8)}" width="${w}" height="${f(h * 0.2)}" fill="${P.bg}" opacity="0.6"/>${grain(w, h, 0.2)}`
  },
  pixels(w, h, P, r) {
    const s = w / 24
    const cx = w * 0.5, cy = h * 0.42, R = w * 0.3
    const sunColors = [P.c[2], '#ffb13b', '#ff8a4c', P.c[0], '#ff4f7a', '#e0377a']
    let cells = ''
    for (let y = cy - R; y < cy + s; y += s) for (let x = cx - R; x < cx + R; x += s) {
      if (Math.hypot(x + s / 2 - cx, y + s / 2 - cy) > R) continue
      const row = Math.floor(((y - (cy - R)) / R) * sunColors.length)
      if (row > 2 && Math.floor((y - (cy - R)) / s) % 3 === 0) continue
      cells += `<rect x="${f(x)}" y="${f(y)}" width="${f(s - 1)}" height="${f(s - 1)}" fill="${sunColors[Math.min(row, 5)]}"/>`
    }
    const horizon = cy + s
    const grid = Array.from({ length: 15 }, (_, i) => `<line x1="${cx}" y1="${f(horizon)}" x2="${f(-w + (i * w * 3) / 14)}" y2="${h}" stroke="${P.c[1]}" stroke-width="1.5" opacity="0.8"/>`).join('')
      + Array.from({ length: 9 }, (_, i) => { const y = horizon + (h - horizon) * Math.pow(i / 8, 1.8); return `<line x1="0" y1="${f(y)}" x2="${w}" y2="${f(y)}" stroke="${P.c[1]}" stroke-width="1.5" opacity="0.8"/>` }).join('')
    const floaters = Array.from({ length: 14 }, () => `<rect x="${f(Math.floor(between(r, 0, 24)) * s)}" y="${f(Math.floor(between(r, 0, 8)) * s)}" width="${f(s - 1)}" height="${f(s - 1)}" fill="${pick(r, P.c)}" opacity="0.7"/>`).join('')
    const scan = id('scan')
    return `<defs><pattern id="${scan}" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="2" fill="#000" opacity="0.25"/></pattern></defs>
      <rect width="${w}" height="${h}" fill="${P.bg}"/>${floaters}${cells}<rect x="0" y="${f(horizon)}" width="${w}" height="${f(h - horizon)}" fill="#0b1328"/>${grid}
      <rect width="${w}" height="${h}" fill="url(#${scan})"/>`
  },
  waves(w, h, P, r) {
    const lines = Array.from({ length: 22 }, (_, i) => {
      const y = h * 0.45 + i * h * 0.025, amp = between(r, 6, 18), len = between(r, 60, 120), ph = between(r, 0, len)
      let d = `M${f(-ph)},${f(y)}`
      for (let x = -ph; x <= w + len; x += len) d += ` q${f(len / 4)},${f(-amp)} ${f(len / 2)},0 t${f(len / 2)},0`
      return `<path d="${d}" fill="none" stroke="${P.c[i % 3]}" stroke-width="${f(between(r, 1.5, 5))}" opacity="${f(between(r, 0.5, 0.95))}"/>`
    }).join('')
    const gulls = Array.from({ length: 6 }, () => { const x = between(r, 0.1, 0.9) * w, y = between(r, 0.1, 0.35) * h, s = between(r, 8, 16); return `<path d="M${f(x - s)},${f(y)} q${f(s / 2)},${f(-s * 0.6)} ${f(s)},0 q${f(s / 2)},${f(-s * 0.6)} ${f(s)},0" fill="none" stroke="${P.c[2]}" stroke-width="2"/>` }).join('')
    const arches = Array.from({ length: 5 }, (_, i) => `<path d="M${f(w * 0.2 + i * w * 0.12)},${f(h * 0.45)} a${f(w * 0.05)},${f(w * 0.07)} 0 0 1 ${f(w * 0.1)},0" fill="none" stroke="${P.c[0]}" stroke-width="1.5" opacity="0.6"/>`).join('')
    return `<rect width="${w}" height="${h}" fill="${P.bg}"/><circle cx="${f(w * 0.7)}" cy="${f(h * 0.25)}" r="${f(w * 0.14)}" fill="#f6f3e8" opacity="0.9"/>${gulls}${arches}
      <rect x="0" y="${f(h * 0.6)}" width="${w}" height="${f(h * 0.4)}" fill="${P.c[2]}" opacity="0.22"/>${lines}${grain(w, h, 0.22)}`
  },
  disco(w, h, P, r) {
    const cx = w * 0.5, cy = h * 0.38, R = w * 0.22
    const clip = id('ball')
    let tiles = ''
    const t = R / 7
    for (let y = cy - R; y < cy + R; y += t) for (let x = cx - R; x < cx + R; x += t) {
      const l = between(r, 0, 1)
      tiles += `<rect x="${f(x)}" y="${f(y)}" width="${f(t - 1.5)}" height="${f(t - 1.5)}" fill="${l > 0.85 ? '#ffffff' : l > 0.55 ? P.c[2] : l > 0.3 ? '#6b2fa0' : '#2a1046'}"/>`
    }
    const [g, gd] = glow(6)
    const sparkle = (x, y, s) => `<path d="M${f(x)},${f(y - s)} L${f(x + s * 0.18)},${f(y - s * 0.18)} L${f(x + s)},${f(y)} L${f(x + s * 0.18)},${f(y + s * 0.18)} L${f(x)},${f(y + s)} L${f(x - s * 0.18)},${f(y + s * 0.18)} L${f(x - s)},${f(y)} L${f(x - s * 0.18)},${f(y - s * 0.18)}Z" fill="#fff"/>`
    const sparkles = Array.from({ length: 14 }, () => sparkle(between(r, 0, w), between(r, 0, h), between(r, 4, 14))).join('')
    const fruit = [0, 1, 2].map((i) => { const x = w * (0.2 + i * 0.3), y = h * between(r, 0.72, 0.82), s = w * 0.07; return `<g filter="url(#${g})" fill="none" stroke-width="4"><circle cx="${f(x)}" cy="${f(y)}" r="${f(s)}" stroke="${i === 1 ? P.c[0] : P.c[1]}"/><path d="M${f(x)},${f(y - s)} q${f(s * 0.3)},${f(-s * 0.6)} ${f(s * 0.7)},${f(-s * 0.5)} q${f(-s * 0.3)},${f(s * 0.4)} ${f(-s * 0.7)},${f(s * 0.5)}" stroke="${P.c[0]}"/></g>` }).join('')
    return `<defs>${gd}<clipPath id="${clip}"><circle cx="${cx}" cy="${cy}" r="${R}"/></clipPath></defs>
      <rect width="${w}" height="${h}" fill="${P.bg}"/><line x1="${cx}" y1="0" x2="${cx}" y2="${f(cy - R)}" stroke="#aaa" stroke-width="2"/>
      <g clip-path="url(#${clip})">${tiles}</g><circle cx="${f(cx - R * 0.35)}" cy="${f(cy - R * 0.35)}" r="${f(R * 0.35)}" fill="#fff" opacity="0.18"/>${sparkles}${fruit}${grain(w, h, 0.18)}`
  },
  horizon(w, h, P, r) {
    const [ember, ed] = radial([[0, P.c[1]], [0.25, P.c[0], 0.9], [1, P.c[0], 0]], 0.5, 0.5, 0.5)
    const sparks = Array.from({ length: 80 }, () => { const y = between(r, h * 0.25, h * 0.72); return `<circle cx="${f(w * 0.5 + between(r, -1, 1) * w * 0.25 * (1 - (h * 0.72 - y) / h))}" cy="${f(y)}" r="${f(between(r, 0.6, 2.2))}" fill="${pick(r, [P.c[0], P.c[1]])}" opacity="${f(0.2 + (y / h) * 0.8)}"/>` }).join('')
    const stars = Array.from({ length: 60 }, () => `<circle cx="${f(between(r, 0, w))}" cy="${f(between(r, 0, h * 0.5))}" r="${f(between(r, 0.4, 1.2))}" fill="#fff" opacity="${f(between(r, 0.15, 0.5))}"/>`).join('')
    return `<defs>${ed}</defs><rect width="${w}" height="${h}" fill="${P.bg}"/>${stars}
      <ellipse cx="${f(w * 0.5)}" cy="${f(h * 0.72)}" rx="${f(w * 0.55)}" ry="${f(h * 0.28)}" fill="url(#${ember})"/>${sparks}
      <rect x="0" y="${f(h * 0.72)}" width="${w}" height="${f(h * 0.28)}" fill="#050506"/>
      <line x1="0" y1="${f(h * 0.72)}" x2="${w}" y2="${f(h * 0.72)}" stroke="${P.c[1]}" stroke-width="1" opacity="0.7"/>${grain(w, h, 0.22)}`
  },
  branch(w, h, P, r) {
    const hy = h * 0.6
    const by = h * 0.36
    const branch = smooth([[-20, by + h * 0.03], [w * 0.3, by - h * 0.03], [w * 0.62, by + h * 0.05], [w * 1.05, by - h * 0.05]])
    const needles = Array.from({ length: 70 }, (_, i) => { const x = (i / 70) * w, y = by + Math.sin(i / 7) * h * 0.03 + between(r, -6, 6), a = between(r, -1, 1), l = between(r, 12, 26); return `<line x1="${f(x)}" y1="${f(y)}" x2="${f(x + Math.cos(a) * l)}" y2="${f(y + Math.sin(a) * l + 8)}" stroke="${P.c[0]}" stroke-width="2.2" stroke-linecap="round"/>` }).join('')
    const berries = Array.from({ length: 16 }, () => `<circle cx="${f(between(r, 0.05, 0.95) * w)}" cy="${f(by + between(r, -10, 26))}" r="${f(between(r, 4, 7))}" fill="#6d84a3"/>`).join('')
    const hills = ridge(r, w, hy, h * 0.03, 6)
    return `<rect width="${w}" height="${h}" fill="${P.bg}"/><circle cx="${f(w * 0.3)}" cy="${f(hy - h * 0.08)}" r="${f(w * 0.1)}" fill="${P.c[2]}" opacity="0.5"/>
      <path d="${smooth(hills)} L${w},${h} L0,${h}Z" fill="${P.c[0]}" opacity="0.55"/>
      <rect x="0" y="${f(hy + h * 0.04)}" width="${w}" height="${f(h)}" fill="#cfc7ae"/>
      <polygon points="${f(w * 0.48)},${f(hy + h * 0.04)} ${f(w * 0.52)},${f(hy + h * 0.04)} ${f(w * 0.9)},${h} ${f(w * 0.1)},${h}" fill="${P.c[1]}"/>
      <polygon points="${f(w * 0.497)},${f(hy + h * 0.06)} ${f(w * 0.503)},${f(hy + h * 0.06)} ${f(w * 0.52)},${h} ${f(w * 0.48)},${h}" fill="#e8d9a8" stroke-dasharray="1"/>
      <path d="${branch}" fill="none" stroke="${P.c[1]}" stroke-width="5" stroke-linecap="round"/>${needles}${berries}${grain(w, h, 0.3)}`
  },
  ferry(w, h, P, r, opts = {}) {
    const c = opts.palette ?? P.c
    const hy = h * 0.62
    const [sky, sd] = linear([[0, '#020713'], [1, P.bg]])
    const [g, gd] = glow(5)
    const moon = `<circle cx="${f(w * 0.68)}" cy="${f(h * 0.22)}" r="${f(w * 0.08)}" fill="${c[2]}" filter="url(#${g})"/>`
    const shimmer = Array.from({ length: 34 }, (_, i) => `<line x1="${f(w * 0.68 - between(r, 10, 60))}" y1="${f(hy + 8 + i * (h - hy) / 34)}" x2="${f(w * 0.68 + between(r, 10, 60))}" y2="${f(hy + 8 + i * (h - hy) / 34)}" stroke="${c[2]}" stroke-width="2" opacity="${f(between(r, 0.2, 0.7) * (1 - i / 40))}"/>`).join('')
    const lights = Array.from({ length: 26 }, (_, i) => `<circle cx="${f((i / 25) * w + between(r, -8, 8))}" cy="${f(hy - between(r, 2, 14))}" r="${f(between(r, 1.2, 2.6))}" fill="${pick(r, [c[0], c[2], c[1]])}" filter="url(#${g})"/>`).join('')
    const fx = w * 0.18, fy = hy + h * 0.06, fw = w * 0.5
    const boat = `<g><polygon points="${f(fx)},${f(fy)} ${f(fx + fw)},${f(fy)} ${f(fx + fw * 0.9)},${f(fy + h * 0.05)} ${f(fx + fw * 0.08)},${f(fy + h * 0.05)}" fill="#01040b"/>
      <rect x="${f(fx + fw * 0.15)}" y="${f(fy - h * 0.045)}" width="${f(fw * 0.62)}" height="${f(h * 0.045)}" fill="#030a18"/><rect x="${f(fx + fw * 0.3)}" y="${f(fy - h * 0.08)}" width="${f(fw * 0.32)}" height="${f(h * 0.036)}" fill="#030a18"/>
      <rect x="${f(fx + fw * 0.45)}" y="${f(fy - h * 0.12)}" width="${f(fw * 0.06)}" height="${f(h * 0.042)}" fill="#030a18"/>
      ${Array.from({ length: 9 }, (_, i) => `<rect x="${f(fx + fw * 0.18 + i * fw * 0.065)}" y="${f(fy - h * 0.032)}" width="${f(fw * 0.035)}" height="${f(h * 0.014)}" fill="${c[2]}" opacity="${r() > 0.2 ? 0.95 : 0.25}"/>`).join('')}</g>`
    return `<defs>${sd}${gd}</defs><rect width="${w}" height="${h}" fill="url(#${sky})"/>${moon}
      <rect x="0" y="${f(hy)}" width="${w}" height="${f(h - hy)}" fill="#020814"/>
      <line x1="0" y1="${f(hy)}" x2="${w}" y2="${f(hy)}" stroke="${c[0]}" stroke-width="1.5" opacity="0.7" filter="url(#${g})"/>${lights}${shimmer}${boat}${grain(w, h, 0.18)}`
  },
  xerox(w, h, P, r) {
    const halftone = id('dots')
    const blobs = Array.from({ length: 9 }, () => { const x = between(r, 0, w), y = between(r, 0, h), s = between(r, 20, 90); return `<path d="${smooth(Array.from({ length: 7 }, (_, i) => { const a = (i / 7) * Math.PI * 2; return [x + Math.cos(a) * s * between(r, 0.4, 1.2), y + Math.sin(a) * s * between(r, 0.4, 1.2)] }), true)}" fill="#111" opacity="${f(between(r, 0.08, 0.3))}"/>` }).join('')
    const px = w * 0.12, py = h * 0.14, pw = w * 0.76, ph = h * 0.46
    const tape = (x, y, a) => `<rect x="${f(x - 40)}" y="${f(y - 12)}" width="80" height="24" fill="#f5e9b8" opacity="0.85" transform="rotate(${a} ${f(x)} ${f(y)})"/>`
    return `<defs><pattern id="${halftone}" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="3.5" cy="3.5" r="1.7" fill="#111"/></pattern></defs>
      <rect width="${w}" height="${h}" fill="${P.bg}"/>${blobs}
      <g transform="rotate(-2 ${f(w / 2)} ${f(h / 2)})"><rect x="${f(px)}" y="${f(py)}" width="${f(pw)}" height="${f(ph)}" fill="#bdbab2"/><rect x="${f(px)}" y="${f(py)}" width="${f(pw)}" height="${f(ph)}" fill="url(#${halftone})" opacity="0.55"/>
      ${busts(ID.lowtide.members, px, py, pw, ph, '#111', '#555')}</g>
      ${tape(px + 10, py, -18)}${tape(px + pw - 10, py + 4, 14)}
      <rect x="${f(w * 0.05)}" y="${f(h * 0.66)}" width="${f(w * 0.6)}" height="${f(h * 0.06)}" fill="${P.c[1]}" opacity="0.85" transform="rotate(-3 ${f(w * 0.3)} ${f(h * 0.69)})"/>
      <ellipse cx="${f(w * 0.78)}" cy="${f(h * 0.78)}" rx="${f(w * 0.12)}" ry="${f(h * 0.05)}" fill="none" stroke="${P.c[2]}" stroke-width="4" transform="rotate(-8 ${f(w * 0.78)} ${f(h * 0.78)})"/>
      ${grain(w, h, 0.55, 1.4)}`
  },
  solstice(w, h, P, r, opts = {}) {
    const day2 = opts.variant === 2
    const [sky, sd] = linear([[0, day2 ? '#ff8a5c' : '#ffd38a'], [0.7, day2 ? '#c94d6b' : P.bg], [1, P.c[0]]])
    const cx = w * 0.5, cy = h * 0.46, R = w * 0.2
    const rays = Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2; return `<line x1="${f(cx + Math.cos(a) * R * 1.15)}" y1="${f(cy + Math.sin(a) * R * 1.15)}" x2="${f(cx + Math.cos(a) * R * 1.65)}" y2="${f(cy + Math.sin(a) * R * 1.65)}" stroke="${P.c[2]}" stroke-width="5" stroke-linecap="round"/>` }).join('')
    const hills = [0, 1, 2].map((i) => `<path d="${smooth(ridge(r, w, h * (0.6 + i * 0.09), h * 0.04, 5))} L${w},${h} L0,${h}Z" fill="${[P.c[1], '#175961', '#0e3d43'][i]}"/>`).join('')
    const river = `<path d="M${f(w * 0.55)},${f(h * 0.66)} C${f(w * 0.4)},${f(h * 0.75)} ${f(w * 0.75)},${f(h * 0.82)} ${f(w * 0.45)},${h}" fill="none" stroke="${P.c[2]}" stroke-width="${f(w * 0.05)}" opacity="0.75"/>`
    return `<defs>${sd}</defs><rect width="${w}" height="${h}" fill="url(#${sky})"/>${rays}<circle cx="${cx}" cy="${cy}" r="${R}" fill="${P.c[2]}"/><circle cx="${cx}" cy="${cy}" r="${f(R * 0.82)}" fill="${day2 ? '#ff7a59' : '#ffc95c'}"/>${hills}${river}${grain(w, h, 0.22)}`
  },
  springbloom(w, h, P, r, opts = {}) {
    const [sky, sd] = linear([[0, opts.variant === 2 ? '#fde2ec' : '#e3f6ff'], [1, P.bg]])
    const flower = (x, y, s, color, a) => `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(a)})">${[0, 72, 144, 216, 288].map((d) => `<ellipse cx="0" cy="${f(-s * 0.55)}" rx="${f(s * 0.32)}" ry="${f(s * 0.55)}" fill="${color}" transform="rotate(${d})"/>`).join('')}<circle r="${f(s * 0.26)}" fill="${P.c[1]}"/></g>`
    const stems = Array.from({ length: 10 }, () => { const x = between(r, 0, w); return `<path d="M${f(x)},${h} q${f(between(r, -40, 40))},${f(-h * 0.2)} ${f(between(r, -20, 20))},${f(-h * between(r, 0.25, 0.4))}" fill="none" stroke="${P.c[2]}" stroke-width="4"/>` }).join('')
    const flowers = Array.from({ length: 16 }, () => flower(between(r, 0, w), between(r, h * 0.45, h), between(r, 20, 60), pick(r, [P.c[0], '#ffffff', '#ffb3c7', P.c[1]]), between(r, 0, 72))).join('')
    const big = flower(w * 0.86, h * 0.3, w * 0.17, P.c[0], 12) + flower(w * 0.1, h * 0.42, w * 0.12, '#ffffff', 30)
    return `<defs>${sd}</defs><rect width="${w}" height="${h}" fill="url(#${sky})"/>${big}${stems}${flowers}${grain(w, h, 0.16)}`
  },
}
MOTIFS.harbor = (w, h, P, r, opts = {}) => MOTIFS.ferry(w, h, P, r, { palette: opts.variant === 2 ? ['#ff4fd8', '#8a5cff', '#fff2c4'] : opts.variant === 3 ? ['#ffd23f', '#35e0ff', '#f8f3c4'] : P.c })
MOTIFS.winterrun = (w, h, P, r, opts = {}) => MOTIFS.coast(w, h, P, r, { ...opts, winter: true })

// --- figures: promotional silhouettes ---------------------------------------------------------------------------------

/** Head-and-shoulders silhouettes in a row inside the box (x, y, w, h). members: [[hair, scale]]. */
function busts(members, bx, by, bw, bh, fill, rim) {
  const n = members.length
  const slot = bw / n
  const base = by + bh
  // Overlapping like a band photograph: the middle members a little forward (drawn last, slightly larger).
  const order = members.map((m, i) => [m, i]).sort(([, a], [, b]) => Math.abs(b - (n - 1) / 2) - Math.abs(a - (n - 1) / 2))
  return order.map(([[hair, scale], i]) => {
    const forward = n > 2 ? 1 + 0.08 * (1 - Math.abs(i - (n - 1) / 2) / ((n - 1) / 2)) : 1
    const s = (n === 1 ? Math.min(slot / 210, bh / 230) * 1.35 : Math.min(bh / 235, slot / 128)) * scale * forward
    const x = bx + slot * (i + 0.5)
    const shape = bust(x, base + 4, s, hair)
    return `<g fill="${rim}" color="${rim}" transform="translate(${f(-3 * s)} ${f(-2 * s)})">${shape}</g><g fill="${fill}" color="${fill}">${shape}</g>`
  }).join('')
}
function bust(x, base, s, hair) {
  const hy = base - 155 * s
  const P = (dx, dy) => `${f(x + dx * s)},${f(base + dy * s)}`
  const H = (dx, dy) => `${f(x + dx * s)},${f(hy + dy * s)}`
  const parts = [
    `<path d="M${P(-100, 0)} C${P(-100, -58)} ${P(-74, -78)} ${P(-32, -86)} L${P(-17, -104)} L${P(17, -104)} L${P(32, -86)} C${P(74, -78)} ${P(100, -58)} ${P(100, 0)}Z"/>`,
    `<rect x="${f(x - 15 * s)}" y="${f(hy + 20 * s)}" width="${f(30 * s)}" height="${f(40 * s)}"/>`,
    `<ellipse cx="${f(x)}" cy="${f(hy)}" rx="${f(30 * s)}" ry="${f(37 * s)}"/>`,
  ]
  const hairs = {
    short: [`<ellipse cx="${f(x)}" cy="${f(hy - 12 * s)}" rx="${f(33 * s)}" ry="${f(28 * s)}"/>`],
    long: [`<path d="M${H(-33, -12)} C${H(-38, 40)} ${H(-50, 80)} ${H(-46, 104)} L${H(46, 104)} C${H(50, 80)} ${H(38, 40)} ${H(33, -12)}Z"/>`, `<ellipse cx="${f(x)}" cy="${f(hy - 12 * s)}" rx="${f(35 * s)}" ry="${f(31 * s)}"/>`],
    bob: [`<ellipse cx="${f(x)}" cy="${f(hy + 2 * s)}" rx="${f(40 * s)}" ry="${f(43 * s)}"/>`],
    curly: [...Array.from({ length: 9 }, (_, i) => { const a = Math.PI * (1.05 + (i / 8) * 0.9); return `<circle cx="${f(x + Math.cos(a) * 33 * s)}" cy="${f(hy - 6 * s + Math.sin(a) * 33 * s)}" r="${f(15 * s)}"/>` }), `<circle cx="${f(x - 36 * s)}" cy="${f(hy + 10 * s)}" r="${f(12 * s)}"/>`, `<circle cx="${f(x + 36 * s)}" cy="${f(hy + 10 * s)}" r="${f(12 * s)}"/>`],
    bun: [`<ellipse cx="${f(x)}" cy="${f(hy - 10 * s)}" rx="${f(32 * s)}" ry="${f(28 * s)}"/>`, `<circle cx="${f(x)}" cy="${f(hy - 46 * s)}" r="${f(16 * s)}"/>`],
    beanie: [`<ellipse cx="${f(x)}" cy="${f(hy - 16 * s)}" rx="${f(34 * s)}" ry="${f(32 * s)}"/>`, `<rect x="${f(x - 36 * s)}" y="${f(hy - 16 * s)}" width="${f(72 * s)}" height="${f(12 * s)}" rx="${f(4 * s)}"/>`],
    cap: [`<ellipse cx="${f(x)}" cy="${f(hy - 14 * s)}" rx="${f(33 * s)}" ry="${f(26 * s)}"/>`, `<path d="M${H(10, -14)} L${H(64, -8)} C${H(66, -2)} ${H(40, 0)} ${H(10, -2)}Z"/>`],
    hat: [`<ellipse cx="${f(x)}" cy="${f(hy - 18 * s)}" rx="${f(66 * s)}" ry="${f(11 * s)}"/>`, `<path d="M${H(-30, -18)} C${H(-30, -60)} ${H(30, -60)} ${H(30, -18)}Z"/>`],
    headphones: [`<ellipse cx="${f(x)}" cy="${f(hy - 12 * s)}" rx="${f(32 * s)}" ry="${f(27 * s)}"/>`, `<path d="M${H(-40, 6)} C${H(-44, -66)} ${H(44, -66)} ${H(40, 6)}" fill="none" stroke="currentColor" stroke-width="${f(8 * s)}"/>`, `<ellipse cx="${f(x - 36 * s)}" cy="${f(hy + 6 * s)}" rx="${f(11 * s)}" ry="${f(16 * s)}"/>`, `<ellipse cx="${f(x + 36 * s)}" cy="${f(hy + 6 * s)}" rx="${f(11 * s)}" ry="${f(16 * s)}"/>`],
    ponytail: [`<ellipse cx="${f(x)}" cy="${f(hy - 12 * s)}" rx="${f(33 * s)}" ry="${f(28 * s)}"/>`, `<ellipse cx="${f(x + 34 * s)}" cy="${f(hy + 14 * s)}" rx="${f(12 * s)}" ry="${f(34 * s)}" transform="rotate(-18 ${f(x + 34 * s)} ${f(hy + 14 * s)})"/>`],
    spiky: [`<ellipse cx="${f(x)}" cy="${f(hy - 10 * s)}" rx="${f(32 * s)}" ry="${f(27 * s)}"/>`, `<polygon points="${H(-26, -24)} ${H(-20, -66)} ${H(-8, -32)} ${H(0, -74)} ${H(9, -32)} ${H(20, -66)} ${H(26, -24)}"/>`],
  }
  return [...(hair === 'long' ? [hairs.long[0]] : []), ...parts, ...(hairs[hair] ?? []).slice(hair === 'long' ? 1 : 0)].join('')
}

// --- page ------------------------------------------------------------------------------------------------------------

function page(w, h, body, css = '') {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @font-face { font-family: 'Satoshi'; src: url(data:font/woff2;base64,${SATOSHI}) format('woff2'); font-weight: 300 900; }
    @font-face { font-family: 'Geist'; src: url(data:font/woff2;base64,${GEIST}) format('woff2'); font-weight: 100 900; }
    @font-face { font-family: 'GeistMono'; src: url(data:font/woff2;base64,${GEIST_MONO}) format('woff2'); font-weight: 100 900; }
    html, body { margin: 0; padding: 0; }
    #c { position: relative; width: ${w}px; height: ${h}px; overflow: hidden; }
    #c > svg.art { position: absolute; inset: 0; }
    .abs { position: absolute; }
    .fit { display: block; white-space: nowrap; overflow: hidden; }
    ${css}</style></head><body><div id="c">${body}</div>
    <script>
      window.fitAll = () => { for (const el of document.querySelectorAll('.fit')) { let s = parseFloat(getComputedStyle(el).fontSize); while (el.scrollWidth > el.clientWidth + 1 && s > 8) { s -= 1; el.style.fontSize = s + 'px' } } }
    </script></body></html>`
}
const svg = (w, h, inner) => `<svg class="art" xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${inner}</svg>`

// --- posters -----------------------------------------------------------------------------------------------------------

const POSTER = {
  u01: { layout: 'bottom' }, u02: { layout: 'mono', kicker: 'Midnight Session' }, u03: { series: 'hollowrun', layout: 'tour' },
  u04: { series: 'hollowrun', layout: 'tour', variant: 2 }, u05: { layout: 'top', kicker: 'Album release show' },
  u06: { series: 'ferryrun', layout: 'series' }, u07: { layout: 'framed' }, u09: { series: 'bloom', layout: 'festival' },
  u10: { series: 'bloom', layout: 'festival', variant: 2 },
  p01: { layout: 'bottom', kicker: 'Northern Lights Tour' }, p02: { series: 'ferryrun', layout: 'series', variant: 2 },
  p03: { layout: 'b2b' }, p04: { layout: 'vertical' }, p06: { layout: 'top' }, p07: { layout: 'xerox', kicker: 'Hometown show' },
  p08: { layout: 'framed', motifSeed: 2 }, p09: { series: 'solstice', layout: 'festival' }, p10: { series: 'solstice', layout: 'festival', variant: 2 },
  p11: { layout: 'top' }, p12: { layout: 'vertical' }, p13: { series: 'bloom', layout: 'festival', variant: 3 },
  p14: { layout: 'bottom', kicker: 'All night long' }, p16: { layout: 'mono' }, p17: { layout: 'framed' }, p18: { layout: 'bottom' },
  p19: { layout: 'mono', kicker: 'Midnight Session', motifSeed: 3 }, p20: { layout: 'top', motifSeed: 4 }, p22: { series: 'solstice', layout: 'festival', variant: 3 },
  p23: { layout: 'vertical' }, p25: { layout: 'series', variant: 3 }, p26: { layout: 'top', motifSeed: 5 },
  u11: { layout: 'framed', kicker: 'By Candlelight', motifSeed: 4 }, u12: { layout: 'top', motifSeed: 2 },
  c01: { series: 'lights', layout: 'festival' }, c02: { series: 'lights', layout: 'festival', variant: 2 }, c03: { series: 'lights', layout: 'festival', variant: 3 },
  c04: { series: 'lights', layout: 'festival', variant: 4 }, c05: { series: 'lights', layout: 'festival', variant: 5 },
  x01: { layout: 'vertical' }, x03: { layout: 'bottom', motifSeed: 6 }, x04: { layout: 'framed', motifSeed: 7 },
  x05: { layout: 'mono', kicker: 'Continental Drift Tour', motifSeed: 5 }, x06: { layout: 'mono', kicker: 'Continental Drift Tour', motifSeed: 6 },
  x07: { layout: 'mono', kicker: 'Continental Drift Tour', motifSeed: 7 }, x08: { layout: 'mono', kicker: 'Continental Drift Tour', motifSeed: 8 },
  x09: { series: 'desert', layout: 'festival' }, x10: { series: 'desert', layout: 'festival', variant: 2 }, x11: { series: 'desert', layout: 'festival', variant: 3 },
  x12: { layout: 'bottom', kicker: 'One night in Tokyo' }, x15: { layout: 'bottom', kicker: 'Coast to Coast', motifSeed: 3 }, x16: { layout: 'top', kicker: 'Coast to Coast', motifSeed: 4 },
  x18: { layout: 'bottom' }, x19: { layout: 'bottom', motifSeed: 8 }, x20: { layout: 'vertical', motifSeed: 3 }, x21: { layout: 'framed' }, x22: { layout: 'top' },
  x24: { layout: 'bottom', kicker: 'Late Show' }, x25: { layout: 'bottom' }, x26: { layout: 'top' },
  x27: { layout: 'bottom', kicker: 'Afterglow Tour', motifSeed: 9, palette: 1 }, x30: { layout: 'top', kicker: 'Afterglow Tour', motifSeed: 10, palette: 1 }, x32: { layout: 'framed', motifSeed: 12, palette: 1 },
  x28: { series: 'frost', layout: 'festival' }, x29: { series: 'frost', layout: 'festival', variant: 2 }, x34: { layout: 'vertical', motifSeed: 4 },
  x35: { series: 'moon', layout: 'festival' }, x36: { series: 'moon', layout: 'festival', variant: 2 }, x37: { series: 'moon', layout: 'festival', variant: 3 },
}
const showTime = (t) => { const [hh, mm] = t.split(':').map(Number); const h12 = hh % 12 || 12; return `${h12}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${hh < 12 ? 'AM' : 'PM'}` }

function posterHtml(show, spec) {
  const [key, title, , time, venueKey, lineup, , group] = show
  const W = 720, H = 960
  const head = lineup[0][0]
  const P = spec.series ? SERIES_ID[spec.series] : spec.palette ? AFTERGLOW : ID[head]
  const motifName = spec.series ? SERIES_ID[spec.series].motif : ID[head].motif
  const r = rng(`${key}:${spec.motifSeed ?? 1}`)
  const artSvg = svg(W, H, MOTIFS[motifName](W, H, P, r, { variant: spec.variant }))
  const [venue, city] = VENUES[venueKey]
  const names = lineup.map(([a]) => ARTISTS[a][0])
  const headliners = lineup.filter(([, b]) => b === 'Headliner').map(([a]) => ARTISTS[a][0])
  const support = lineup.filter(([, b]) => b !== 'Headliner').map(([a]) => ARTISTS[a][0])
  const fam = fontStack(P.type)
  const style = `font-family:${fam};font-weight:${P.weight};${P.italic ? 'font-style:italic;' : ''}${P.condensed ? 'font-stretch:condensed;' : ''}`
  const kicker = spec.kicker ?? (title.includes(': ') && !group ? title.split(': ')[1] : '')
  const info = `${esc(venue)} · ${esc(city)}`
  const when = spec.when ?? `Show ${showTime(time)}`
  const tx = (text, cls, extra = '') => `<div class="${cls}" style="${extra}">${text}</div>`
  let body = artSvg
  const css = `.k{font-family:'Geist',sans-serif;font-size:20px;letter-spacing:.24em;text-transform:uppercase;font-weight:600}
    .s{font-family:'Geist',sans-serif;font-size:26px;font-weight:500}.i{font-family:'Geist',sans-serif;font-size:19px;letter-spacing:.12em;text-transform:uppercase;font-weight:500;opacity:.9}`
  switch (spec.layout) {
    case 'bottom':
      body += `<div class="abs" style="left:0;right:0;bottom:0;height:46%;background:linear-gradient(to top, ${P.bg} 25%, transparent)"></div>
        <div class="abs" style="left:48px;right:48px;bottom:44px;color:${P.ink}">${kicker ? tx(esc(kicker), 'k', `color:${P.c[0]};margin-bottom:10px`) : ''}
        ${tx(esc(headliners.join(' & ')), 'fit', `${style};font-size:120px;line-height:1;text-transform:uppercase;letter-spacing:${P.spaced ? '.2em' : '-.01em'}`)}
        ${support.length ? tx(`with ${esc(support.join(', '))}`, 's', `margin-top:14px;color:${P.c[0]}`) : ''}
        ${tx(`${info} — ${when}`, 'i', 'margin-top:22px')}</div>`
      break
    case 'top':
      body += `<div class="abs" style="left:0;right:0;top:0;height:40%;background:linear-gradient(to bottom, ${P.bg} 30%, transparent)"></div>
        <div class="abs" style="left:46px;right:46px;top:44px;color:${P.ink}">${tx(esc(headliners.join(' & ')), 'fit', `${style};font-size:116px;line-height:1.02;${P.caps ? 'text-transform:uppercase;' : ''}`)}
        ${kicker ? tx(esc(kicker), 'k', `margin-top:14px;color:${P.c[0]}`) : ''}${support.length ? tx(`with ${esc(support.join(' and '))}`, 's', 'margin-top:12px') : ''}</div>
        <div class="abs" style="right:46px;bottom:40px;text-align:right;color:${P.ink};background:${P.bg};padding:14px 18px;border-radius:2px">${tx(esc(venue), 's', 'font-weight:700')}${tx(`${esc(city)} · ${when}`, 'i', 'margin-top:6px')}</div>`
      break
    case 'framed':
      body = `<div class="abs" style="inset:0;background:${P.bg}"></div><div class="abs" style="left:34px;top:34px;width:${W - 68}px;height:${H - 68}px;overflow:hidden">${svg(W - 68, H - 68, MOTIFS[motifName](W - 68, H - 68, P, r, {}))}</div>
        <div class="abs" style="left:34px;right:34px;bottom:34px;padding:34px 30px 30px;text-align:center;background:linear-gradient(to top, ${P.bg}, ${P.bg}ee 70%, transparent);color:${P.ink}">
        ${tx(esc(headliners.join(' & ')), 'fit', `${style};font-size:96px;line-height:1;letter-spacing:.02em`)}
        ${support.length ? tx(`with ${esc(support.join(' and '))}`, 's', 'margin-top:12px;font-style:italic') : ''}
        ${tx(`${info} &nbsp;·&nbsp; ${when}`, 'i', 'margin-top:16px')}</div>`
      break
    case 'vertical':
      body += `<div class="abs" style="left:0;top:0;bottom:0;width:170px;background:${P.bg};opacity:.92"></div>
        <div class="abs" style="left:150px;top:${H - 40}px;width:${H - 80}px;transform:rotate(-90deg);transform-origin:0 0;color:${P.ink}">${tx(esc(headliners.join(' & ')), 'fit', `${style};font-size:128px;line-height:1;${P.caps ? 'text-transform:uppercase;' : ''}`)}</div>
        <div class="abs" style="right:40px;bottom:40px;left:210px;color:${P.ink};text-align:right">${support.length ? tx(`with ${esc(support.join(' and '))}`, 's', `color:${P.ink};background:${P.bg};display:inline-block;padding:6px 12px`) : ''}
        ${tx(`<span style="background:${P.bg};padding:6px 12px">${esc(venue)}</span>`, 's', 'margin-top:10px;font-weight:700')}${tx(`<span style="background:${P.bg};padding:4px 12px">${esc(city)} · ${when}</span>`, 'i', 'margin-top:8px')}</div>`
      break
    case 'mono':
      body += `<div class="abs" style="left:40px;right:40px;top:40px;color:${P.c[0]};font-family:'GeistMono',monospace">
        ${tx(esc(headliners[0].toUpperCase()), 'fit', 'font-size:92px;font-weight:800;letter-spacing:-.02em;line-height:1')}
        ${tx(esc((kicker || 'Live').toUpperCase()), '', 'font-size:28px;margin-top:10px;letter-spacing:.1em;color:#fff')}</div>
        <div class="abs" style="left:40px;right:40px;bottom:120px;color:#fff;font-family:'GeistMono',monospace;font-size:26px;line-height:1.6">
        ${names.map((n, i) => `<div><span style="color:${P.c[0]}">${String(i + 1).padStart(2, '0')}</span>&nbsp;&nbsp;${esc(n.toUpperCase())}</div>`).join('')}</div>
        <div class="abs" style="left:40px;bottom:40px;color:${P.c[0]};font-family:'GeistMono',monospace;font-size:20px;letter-spacing:.08em">${esc(venue.toUpperCase())} / ${esc(city.toUpperCase())} / ${showTime(time)}</div>`
      break
    case 'tour':
      body += `<div class="abs" style="left:0;right:0;top:0;height:30%;background:linear-gradient(to bottom, ${P.bg}, transparent)"></div>
        <div class="abs" style="left:44px;right:44px;top:40px;text-align:center;color:${P.ink}">${tx(esc(headliners[0]), 'fit', `${style};font-size:104px;text-transform:uppercase;letter-spacing:.08em;line-height:1`)}
        ${tx('Winter Run', '', `font-family:Georgia,serif;font-style:italic;font-size:44px;margin-top:4px`)}</div>
        <div class="abs" style="left:0;right:0;bottom:0;height:26%;background:linear-gradient(to top, #18242fee 35%, transparent)"></div>
        <div class="abs" style="left:44px;right:44px;bottom:40px;text-align:center;color:#fff">${tx(esc(venue), 'fit', `font-family:Georgia,serif;font-size:58px;font-weight:700`)}
        ${tx(`${esc(city)} · with ${esc(support.join(' and '))} · ${when}`, 'i', 'margin-top:10px;opacity:1')}</div>`
      break
    case 'series':
      body += `<div class="abs" style="left:44px;right:44px;top:44px;color:${P.ink}">${tx('Harbor Nights', 'fit', `font-family:'Satoshi',sans-serif;font-weight:900;font-size:130px;line-height:.95;letter-spacing:-.03em;text-transform:uppercase`)}
        ${tx('A late-night series at the warehouse', 'k', `margin-top:16px;color:${P.c[0]}`)}</div>
        <div class="abs" style="left:44px;right:44px;bottom:44px;color:${P.ink}">${tx(esc(headliners[0]), 'fit', `font-family:'Satoshi',sans-serif;font-weight:700;font-size:72px;line-height:1`)}
        ${support.length ? tx(`with ${esc(support.join(' and '))}`, 's', 'margin-top:8px') : ''}${tx(`${info} — Doors ${showTime(time)}`, 'i', 'margin-top:18px')}</div>`
      break
    case 'festival': {
      const series = GROUPS[group][0]
      const day = title.split(': ')[1] ?? ''
      body += `<div class="abs" style="left:0;right:0;bottom:0;height:52%;background:linear-gradient(to top, ${P.foot} 40%, transparent)"></div>
        <div class="abs" style="left:40px;right:40px;top:40px;text-align:center;color:${P.ink}">${tx(esc(series), 'fit', `${style};font-size:96px;line-height:1;text-transform:uppercase;letter-spacing:-.02em`)}
        ${tx(esc(day), 'k', 'margin-top:12px;font-size:26px')}</div>
        <div class="abs" style="left:40px;right:40px;bottom:44px;text-align:center;color:${P.footInk}">
        ${tx(esc(names[0]), 'fit', `${style};font-size:76px;line-height:1.05;text-transform:uppercase`)}
        ${tx(esc(names.slice(1, -1).join('  ·  ') || ''), names.length > 6 ? '' : 'fit', `font-family:'Geist',sans-serif;font-weight:700;font-size:${names.length > 6 ? 27 : 34}px;line-height:${names.length > 6 ? 1.35 : 'normal'};margin-top:10px`)}
        ${names.length > 2 ? tx(esc(names.at(-1)), '', `font-family:'Geist',sans-serif;font-weight:500;font-size:26px;margin-top:6px`) : ''}
        ${tx(`${info} — Gates ${showTime(time)}`, 'i', 'margin-top:22px')}</div>`
      break
    }
    case 'b2b':
      body += `<div class="abs" style="left:0;right:0;top:0;bottom:0;background:linear-gradient(to top, ${P.bg} 10%, transparent 55%)"></div>
        <div class="abs" style="left:44px;right:44px;bottom:110px;color:${P.ink};${style};text-transform:uppercase;line-height:.95">${tx(esc(names[0]), 'fit', 'font-size:120px')}
        ${tx('b2b', '', `font-family:'GeistMono',monospace;font-size:34px;color:${P.c[1]};margin:6px 0;text-transform:none`)}${tx(esc(names[1]), 'fit', 'font-size:120px')}</div>
        <div class="abs" style="left:44px;bottom:44px;color:${P.ink}">${tx(`${info} — ${showTime(time)} until late`, 'i')}</div>`
      break
    case 'xerox':
      body += `<div class="abs" style="left:40px;top:${H * 0.58}px;transform:rotate(-3deg);background:#111;color:#f4f1ea;padding:6px 18px"><div class="fit" style="font-family:Impact,sans-serif;font-size:104px;line-height:1;width:560px">${esc(names[0].toUpperCase())}</div></div>
        <div class="abs" style="left:70px;top:${H * 0.73}px;transform:rotate(2deg);background:${P.c[1]};color:#111;padding:4px 14px;font-family:Impact,sans-serif;font-size:40px">${esc(kicker.toUpperCase())}</div>
        <div class="abs" style="left:46px;right:46px;bottom:40px;color:#111;font-family:'GeistMono',monospace;font-size:24px;font-weight:700">${esc(venue.toUpperCase())}<br>${esc(city.toUpperCase())} — ${showTime(time)} — ALL AGES</div>`
      break
    default: throw new Error(`layout ${spec.layout}`)
  }
  return page(W, H, body, css)
}

// --- release covers ------------------------------------------------------------------------------------------------------

const COVER = {
  'aurora:Afterglow Season': { palette: { bg: '#2a0f2e', c: ['#ff9a5c', '#ff5fa2', '#ffd27a'] }, text: 'title' },
  'aurora:Northern Lights': { text: 'corner' },
  'night:Countdown (Extended Mix)': { text: 'mono' }, 'night:Bureau Hours': { palette: { bg: '#0d0d0d', c: ['#ff5c39', '#5b5b5b', '#ffffff'] }, text: 'mono' },
  'mira:Paper Lanterns': { palette: { bg: '#1d1a17', c: ['#e2b85c', '#f2ead8', '#8a2f2a'] }, text: 'serif', bottom: true }, 'mira:Gilded Hours': { text: 'serif', bottom: true },
  'glass:Altitude': { text: 'band' }, 'glass:Runway Lights': { palette: { bg: '#fbe8d2', c: ['#e63b2e', '#2f6db5', '#ffffff'] }, text: 'corner' },
  'lumen:Slow Bloom': { text: 'none' }, 'paper:Low Orbit': { text: 'title' }, 'static:Pressure': { text: 'none' },
  'static:Soft Focus': { palette: { bg: '#cfd8f0', c: ['#9fb0e8', '#f3c1d3', '#ffe2c7'] }, text: 'serif' },
  'coral:Pixel Tide': { text: 'mono' }, 'saltwater:Harbor Hymns': { text: 'serif' },
  'neon:Orchard Lights (Remixes)': { text: 'title' }, 'quiet:Embers': { text: 'spaced' }, 'juniper:Long Road Home': { text: 'band' },
  'ferry:Night Crossing': { text: 'corner' }, 'kestrel:Raptor': { text: 'spaced' }, 'hollow:Winter Run': { motif: 'winterrun', text: 'serif' },
  'hollow:Driftwood': { text: 'band' },
}
function coverHtml(artistKey, name, type) {
  const W = 640, H = 640
  const spec = COVER[`${artistKey}:${name}`] ?? { text: 'corner' }
  const base = ID[artistKey]
  const P = { ...base, ...(spec.palette ?? {}), ink: spec.palette?.ink ?? base.ink }
  const r = rng(`cover:${artistKey}:${name}`)
  const motif = spec.motif ?? base.motif
  let body = svg(W, H, MOTIFS[motif](W, H, P, r, {}))
  const artist = ARTISTS[artistKey][0]
  const fam = fontStack(base.type)
  const light = luma(P.bg) > 140
  const ink = spec.ink ?? (light ? base.ink : '#ffffff')
  const label = type === 'single' ? '' : type === 'ep' ? 'EP' : ''
  switch (spec.text) {
    case 'title': body += `<div class="abs" style="left:36px;right:36px;bottom:34px;color:${ink}"><div class="fit" style="font-family:${fam};font-weight:${base.weight};${base.italic ? 'font-style:italic;' : ''}font-size:84px;line-height:1">${esc(name)}</div><div style="font-family:'Geist',sans-serif;font-size:20px;letter-spacing:.2em;text-transform:uppercase;margin-top:12px;opacity:.85">${esc(artist)}</div></div>`; break
    case 'corner': body += `<div class="abs" style="left:30px;top:28px;color:${ink};font-family:'Geist',sans-serif;font-size:17px;letter-spacing:.18em;text-transform:uppercase;line-height:1.5"><b>${esc(artist)}</b><br>${esc(name)}</div>`; break
    case 'mono': body += `<div class="abs" style="left:30px;right:30px;bottom:28px;color:${P.c[0]};font-family:'GeistMono',monospace;font-size:22px;font-weight:700;letter-spacing:.04em">${esc(artist.toUpperCase())}<br><span style="color:${ink}">${esc(name.toUpperCase())}</span></div>`; break
    case 'serif': body += `<div class="abs" style="left:0;right:0;${spec.bottom ? 'bottom:34px' : 'top:40px'};text-align:center;color:${ink};font-family:Georgia,serif"><div style="font-size:18px;letter-spacing:.3em;text-transform:uppercase">${esc(artist)}</div><div class="fit" style="font-style:italic;font-size:62px;margin:8px 40px 0">${esc(name)}</div></div>`; break
    case 'band': body += `<div class="abs" style="left:0;right:0;top:${H * 0.68}px;height:96px;background:${P.c[light ? 1 : 0]};display:flex;align-items:center;justify-content:space-between;padding:0 30px;box-sizing:border-box;color:${light ? '#fff' : '#111'}"><span style="font-family:${fam};font-weight:800;font-size:40px;${base.condensed ? 'font-stretch:condensed;' : ''}text-transform:uppercase">${esc(name)}</span><span style="font-family:'Geist',sans-serif;font-size:16px;letter-spacing:.16em;text-transform:uppercase">${esc(artist)}</span></div>`; break
    case 'spaced': body += `<div class="abs" style="left:0;right:0;bottom:44px;text-align:center;color:${ink};font-family:'Satoshi',sans-serif;font-weight:300;font-size:26px;letter-spacing:.6em;text-transform:uppercase">${esc(name)}</div><div class="abs" style="left:0;right:0;top:40px;text-align:center;color:${ink};font-family:'Geist',sans-serif;font-size:14px;letter-spacing:.4em;text-transform:uppercase;opacity:.75">${esc(artist)}</div>`; break
    case 'none': break
  }
  if (label) body += `<div class="abs" style="right:26px;top:26px;border:1.5px solid ${ink};color:${ink};font-family:'Geist',sans-serif;font-size:14px;font-weight:700;padding:3px 8px;letter-spacing:.1em">${label}</div>`
  return page(W, H, body)
}

// --- artist images -------------------------------------------------------------------------------------------------------

function artistHtml(key) {
  const W = 480, H = 480
  const P = ID[key]
  const r = rng(`artist:${key}`)
  const [b, bd] = blur(3)
  const dark = luma(P.bg) < 105
  const [v, vd] = radial([[0.6, '#000', 0], [1, '#000', dark ? 0.5 : 0.16]])
  const fill = dark ? '#05060a' : P.ink
  const rim = P.c[0]
  const motif = MOTIFS[P.motif](W, H, P, r, {})
  const box = P.members.length === 1 ? [W * 0.15, H * 0.2, W * 0.7, H * 0.8] : [W * 0.04, H * 0.3, W * 0.92, H * 0.7]
  return page(W, H, svg(W, H, `<defs>${bd}${vd}</defs><g filter="url(#${b})">${motif}</g><rect width="${W}" height="${H}" fill="${dark ? '#000' : '#fff'}" opacity="${dark ? 0.18 : 0.12}"/>
    ${busts(P.members, ...box, fill, rim)}<rect width="${W}" height="${H}" fill="url(#${v})"/>${grain(W, H, 0.25)}`))
}

// --- merchandise ---------------------------------------------------------------------------------------------------------

const imageData = (file) => `data:image/webp;base64,${readFileSync(join(out, file)).toString('base64')}`

function surface(W, H, tone = '#e9e5de', texture = 0.3) {
  const [g, gd] = radial([[0, '#ffffff', 0.55], [1, tone, 0]], 0.45, 0.4, 0.8)
  return `<defs>${gd}</defs><rect width="${W}" height="${H}" fill="${tone}"/><rect width="${W}" height="${H}" fill="url(#${g})"/>${grain(W, H, texture, 0.65)}`
}
/** A garment (tee, hoodie or jacket), flat lay, with a print clipped to the chest. */
function garment(kind, color, print, opts = {}) {
  const W = 720, H = 720
  const [sh, sd] = shadow(12, 14, 0.28)
  const [shade, shd] = linear([[0, '#fff', 0.1], [0.5, '#000', 0], [1, '#000', 0.22]], 1, 0.3)
  const [fold, fd] = blur(10)
  const body = {
    tee: 'M300,118 Q360,168 420,118 L520,146 L612,250 L548,300 L510,262 L510,612 Q360,628 210,612 L210,262 L172,300 L108,250 L200,146 Z',
    hoodie: 'M296,140 Q360,186 424,140 L528,166 L600,300 L620,560 L566,572 L530,330 L528,612 Q360,630 192,612 L190,330 L154,572 L100,560 L120,300 L192,166 Z',
    jacket: 'M300,126 L360,150 L420,126 L530,156 L604,300 L622,566 L566,576 L530,330 L528,616 Q360,628 192,616 L190,330 L154,576 L98,566 L116,300 L190,156 Z',
  }[kind]
  const clip = id('garment')
  const pc = id('print')
  const extras = {
    tee: `<path d="M300,118 Q360,168 420,118" fill="none" stroke="#000" stroke-opacity=".22" stroke-width="10"/>`,
    hoodie: `<path d="M282,150 C270,70 450,70 438,150 Q360,196 282,150Z" fill="${color}"/><path d="M282,150 C270,70 450,70 438,150 Q360,196 282,150Z" fill="#000" opacity=".12"/>
      <path d="M300,152 Q360,200 420,152" fill="none" stroke="#000" stroke-opacity=".3" stroke-width="6"/><line x1="342" y1="182" x2="336" y2="290" stroke="#ddd" stroke-width="5" stroke-linecap="round"/><line x1="378" y1="182" x2="384" y2="290" stroke="#ddd" stroke-width="5" stroke-linecap="round"/>
      <path d="M262,470 L458,470 L486,560 L234,560 Z" fill="#000" opacity=".1"/><path d="M262,470 L458,470" stroke="#000" stroke-opacity=".2" stroke-width="3"/>
      <rect x="190" y="586" width="340" height="30" fill="#000" opacity=".12"/>`,
    jacket: `<line x1="360" y1="150" x2="360" y2="618" stroke="#222" stroke-width="5"/><path d="M300,126 L360,150 L420,126 L410,104 L360,122 L310,104Z" fill="${color}" stroke="#000" stroke-opacity=".25" stroke-width="3"/>
      ${[[200, 420, 320, 26], [200, 520, 320, 26], [116, 470, 60, 22], [544, 470, 60, 22]].map(([x, y, w2, h2]) => `<rect x="${x}" y="${y}" width="${w2}" height="${h2}" fill="url(#refl)"/>`).join('')}`,
  }[kind]
  const [refl, rd] = linear([[0, '#9aa0a6'], [0.45, '#f4f6f8'], [0.55, '#ffffff'], [1, '#8e949a']], 1, 0)
  const printBox = opts.printBox ?? [282, 210, 156, 186]
  return page(W, H, svg(W, H, `${surface(W, H, opts.surface ?? '#e7e1d8')}<defs>${sd}${shd}${fd}${rd.replace(refl, 'refl')}<clipPath id="${clip}"><path d="${body}"/></clipPath><clipPath id="${pc}"><rect x="${printBox[0]}" y="${printBox[1]}" width="${printBox[2]}" height="${printBox[3]}" rx="${opts.printRound ?? 0}"/></clipPath></defs>
    <g filter="url(#${sh})"><path d="${body}" fill="${color}"/></g>
    <g clip-path="url(#${clip})"><rect width="${W}" height="${H}" fill="url(#${shade})"/>
      <g filter="url(#${fold})" opacity=".25"><path d="M250,300 C270,420 240,520 262,600" stroke="#000" stroke-width="10" fill="none"/><path d="M470,280 C450,400 480,500 456,604" stroke="#000" stroke-width="12" fill="none"/><path d="M330,420 C370,440 400,430 430,460" stroke="#fff" stroke-width="8" fill="none"/></g></g>
    ${extras}<g clip-path="url(#${pc})" opacity="${opts.printOpacity ?? 0.94}">${print(printBox)}</g>
    ${(opts.caption ?? []).map((line, i) => `<text x="${printBox[0] + printBox[2] / 2}" y="${printBox[1] + printBox[3] + 26 + i * 20}" text-anchor="middle" font-family="Satoshi" font-weight="${i ? 500 : 800}" font-size="${i ? 13 : 17}" letter-spacing="${i ? 3 : 4}" fill="${opts.captionColor ?? '#fff'}" opacity=".92">${esc(line)}</text>`).join('')}`))
}
const motifPrint = (key, opts = {}) => ([x, y, w, h]) => {
  const P = { ...ID[key], ...(opts.palette ?? {}) }
  return `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${MOTIFS[opts.motif ?? P.motif](w, h, P, rng(`print:${key}`), {})}</svg>${opts.text ? `<text x="${x + w / 2}" y="${y + h - 14}" text-anchor="middle" font-family="${opts.font ?? 'Satoshi'}" font-weight="800" font-size="${opts.size ?? 15}" letter-spacing="2" fill="${opts.fill ?? '#fff'}">${esc(opts.text)}</text>` : ''}`
}

const MERCH_ART = {
  'aurora-tour-tee-black': () => garment('tee', '#141518', motifPrint('aurora'), { printBox: [282, 206, 156, 170], caption: ['AURORA VALE', 'NORTHERN LIGHTS TOUR'] }),
  'aurora-tour-tee-bone': () => garment('tee', '#e6dcc6', motifPrint('aurora'), { printRound: 78, printBox: [282, 206, 156, 156], caption: ['AURORA VALE', 'NORTHERN LIGHTS TOUR'], captionColor: '#1d2240' }),
  'lumen-all-night-hoodie': () => garment('hoodie', '#3a3b3f', ([x, y, w, h]) => `<text x="${x + w / 2}" y="${y + 40}" text-anchor="middle" font-family="Satoshi" font-weight="500" font-size="22" letter-spacing="3" fill="#ffd9a8">ALL NIGHT</text><text x="${x + w / 2}" y="${y + 70}" text-anchor="middle" font-family="Satoshi" font-weight="500" font-size="22" letter-spacing="3" fill="#ffd9a8">LONG</text><svg x="${x}" y="${y + 84}" width="${w}" height="${h - 90}" viewBox="0 0 ${w} ${h - 90}">${MOTIFS.rays(w, h - 90, ID.lumen, rng('hoodie'), {})}</svg>`, { printBox: [282, 300, 156, 166] }),
  'night-bureau-jacket': () => garment('jacket', '#16171a', ([x, y, w]) => `<text x="${x + w - 12}" y="${y + 26}" text-anchor="end" font-family="GeistMono" font-weight="700" font-size="15" fill="#d7ff3a">NIGHT BUREAU</text><text x="${x + w - 12}" y="${y + 44}" text-anchor="end" font-family="GeistMono" font-size="11" fill="#d7ff3a">FIELD STAFF</text>`, { printBox: [372, 190, 140, 60] }),
  'static-bloom-vinyl-rose': () => vinyl('static', 'Soft Focus', '#f2a7b8'),
  'solstice-screen-print': () => screenPrint('p09'),
  'paper-satellites-pin': pin,
  'glass-pilots-cap': cap,
  'kestrel-flag': flag,
  'low-orbit-cassette': cassette,
  'lumen-drift-stickers': stickers,
}

function vinyl(key, release, discColor) {
  const W = 720, H = 720
  const r = rng(`vinyl:${key}`)
  const [sh, sd] = shadow(14, 16, 0.3)
  const [sheen, shd] = linear([[0, '#fff', 0], [0.45, '#fff', 0.28], [0.55, '#fff', 0], [1, '#fff', 0]], 1, 1)
  const cx = 470, cy = 380, R = 230
  const splat = Array.from({ length: 44 }, () => { const a = between(r, 0, Math.PI * 2), d = between(r, 70, R - 8); return `<circle cx="${f(cx + Math.cos(a) * d)}" cy="${f(cy + Math.sin(a) * d)}" r="${f(between(r, 3, 22))}" fill="${pick(r, ['#ffffff', '#c2185b', '#fde4ec', '#7a1236'])}" opacity="${f(between(r, 0.5, 0.95))}"/>` }).join('')
  const grooves = Array.from({ length: 30 }, (_, i) => `<circle cx="${cx}" cy="${cy}" r="${78 + i * 5}" fill="none" stroke="#000" stroke-opacity=".07"/>`).join('')
  const disc = id('disc')
  return page(W, H, svg(W, H, `${surface(W, H, '#d9d3c8')}<defs>${sd}${shd}<clipPath id="${disc}"><circle cx="${cx}" cy="${cy}" r="${R}"/></clipPath></defs>
    <g filter="url(#${sh})"><circle cx="${cx}" cy="${cy}" r="${R}" fill="${discColor}" opacity=".96"/></g>
    <g clip-path="url(#${disc})">${splat}${grooves}<circle cx="${cx}" cy="${cy}" r="${R}" fill="url(#${sheen})"/></g>
    <circle cx="${cx}" cy="${cy}" r="70" fill="#f7efe6"/><text x="${cx}" y="${cy - 22}" text-anchor="middle" font-family="Georgia" font-style="italic" font-size="17" fill="#3a2230">Static Bloom</text>
    <text x="${cx}" y="${cy + 34}" text-anchor="middle" font-family="Geist" font-size="10" letter-spacing="2" fill="#3a2230">SIDE A · 33⅓</text><circle cx="${cx}" cy="${cy}" r="6" fill="#d9d3c8"/>
    <g filter="url(#${sh})"><image href="${imageData(art.cover(key, release).replace('/demo-art/', ''))}" x="70" y="150" width="440" height="440"/></g>
    <rect x="70" y="150" width="440" height="440" fill="none" stroke="#000" stroke-opacity=".12"/><path d="M70,150 L510,150 L510,590" fill="none" stroke="#fff" stroke-opacity=".25" stroke-width="2"/>`))
}
function screenPrint(showKey) {
  const W = 720, H = 720
  const [sh, sd] = shadow(10, 12, 0.3)
  return page(W, H, svg(W, H, `${surface(W, H, '#efece6', 0.22)}<defs>${sd}</defs>
    <g filter="url(#${sh})"><rect x="170" y="70" width="380" height="520" fill="#fbfaf6"/></g>
    <image href="${imageData(art.poster(showKey).replace('/demo-art/', ''))}" x="196" y="96" width="328" height="437" preserveAspectRatio="xMidYMid slice"/>
    <text x="198" y="566" font-family="'Ink Free', 'Segoe Print', cursive" font-size="17" fill="#6b6b6b">37/150</text>
    <path d="M440,566 c8,-14 16,6 24,-6 s12,-10 18,2 s10,4 22,-8" fill="none" stroke="#6b6b6b" stroke-width="1.6"/>
    <rect x="205" y="52" width="46" height="34" rx="3" fill="#2b2b2b"/><rect x="469" y="52" width="46" height="34" rx="3" fill="#2b2b2b"/>
    <rect x="216" y="44" width="24" height="14" rx="2" fill="none" stroke="#9a9a9a" stroke-width="3"/><rect x="480" y="44" width="24" height="14" rx="2" fill="none" stroke="#9a9a9a" stroke-width="3"/>`))
}
function pin() {
  const W = 720, H = 720
  const [sh, sd] = shadow(10, 10, 0.3)
  const [gold, gd] = linear([[0, '#f6e3a1'], [0.4, '#c9a14a'], [0.7, '#fff1c2'], [1, '#a77d2c']], 1, 1)
  const cx = 360, cy = 360
  const P = ID.paper
  return page(W, H, svg(W, H, `${surface(W, H, '#d8d2e6', 0.25)}<defs>${sd}${gd}</defs>
    <g filter="url(#${sh})"><rect x="170" y="90" width="380" height="540" rx="18" fill="#fbf8f2"/></g><circle cx="360" cy="128" r="14" fill="#d8d2e6"/>
    <text x="360" y="200" text-anchor="middle" font-family="Satoshi" font-weight="500" font-size="22" letter-spacing="5" fill="${P.ink}">PAPER SATELLITES</text>
    <text x="360" y="590" text-anchor="middle" font-family="Satoshi" font-weight="300" font-size="17" letter-spacing="3" fill="${P.ink}">low orbit club</text>
    <g filter="url(#${sh})" transform="rotate(-14 ${cx} ${cy + 20})">
      <rect x="${cx - 190}" y="${cy - 22}" width="120" height="86" rx="6" fill="${P.c[2]}" stroke="url(#${gold})" stroke-width="7"/><rect x="${cx + 70}" y="${cy - 22}" width="120" height="86" rx="6" fill="${P.c[2]}" stroke="url(#${gold})" stroke-width="7"/>
      ${[-150, -110, 110, 150].map((dx) => `<line x1="${cx + dx}" y1="${cy - 22}" x2="${cx + dx}" y2="${cy + 64}" stroke="url(#${gold})" stroke-width="4"/>`).join('')}
      ${[-190, 70].map((x0) => `<line x1="${cx + x0}" y1="${cy + 21}" x2="${cx + x0 + 120}" y2="${cy + 21}" stroke="url(#${gold})" stroke-width="4"/>`).join('')}
      <line x1="${cx - 65}" y1="${cy + 21}" x2="${cx + 65}" y2="${cy + 21}" stroke="url(#${gold})" stroke-width="8"/>
      <circle cx="${cx}" cy="${cy + 21}" r="62" fill="${P.c[0]}" stroke="url(#${gold})" stroke-width="8"/><circle cx="${cx}" cy="${cy + 21}" r="30" fill="${P.c[1]}" stroke="url(#${gold})" stroke-width="5"/>
      <line x1="${cx}" y1="${cy - 41}" x2="${cx}" y2="${cy - 82}" stroke="url(#${gold})" stroke-width="6"/><circle cx="${cx}" cy="${cy - 88}" r="10" fill="${P.c[2]}" stroke="url(#${gold})" stroke-width="5"/>
      <ellipse cx="${cx - 22}" cy="${cy}" rx="22" ry="10" fill="#fff" opacity=".45" transform="rotate(-30 ${cx - 22} ${cy})"/></g>`))
}
function cap() {
  const W = 720, H = 720
  const [sh, sd] = shadow(14, 14, 0.3)
  const [crown, cd] = linear([[0, '#2f6db5'], [1, '#1d4c86']], 1, 1)
  const arc = id('arc')
  return page(W, H, svg(W, H, `${surface(W, H, '#e4e0d6')}<defs>${sd}${cd}<path id="${arc}" d="M200,372 Q365,292 530,372"/></defs>
    <g filter="url(#${sh})"><path d="M170,450 C170,250 270,170 370,170 C480,170 560,250 560,440 Z" fill="url(#${crown})"/>
    <path d="M150,440 C230,500 520,520 640,452 C660,500 600,560 480,566 C330,574 190,540 150,470 Z" fill="#173f70"/></g>
    <path d="M370,172 C340,260 330,360 336,446" fill="none" stroke="#123a66" stroke-width="3"/><path d="M370,172 C430,250 470,350 470,446" fill="none" stroke="#123a66" stroke-width="3"/>
    <path d="M370,172 C270,240 220,340 214,446" fill="none" stroke="#123a66" stroke-width="3"/><ellipse cx="370" cy="172" rx="16" ry="8" fill="#1d4c86"/>
    <text font-family="Bahnschrift" font-weight="700" font-size="34" fill="#f7efe2" stroke="#e63b2e" stroke-width="1" letter-spacing="1"><textPath href="#${arc}" startOffset="50%" text-anchor="middle">GLASS PILOTS</textPath></text>
    <polygon points="330,372 392,352 350,392" fill="#e63b2e"/>
    <path d="M150,440 C230,500 520,520 640,452" fill="none" stroke="#fff" stroke-opacity=".25" stroke-width="2" stroke-dasharray="6 5"/>`))
}
function flag() {
  const W = 720, H = 720
  const [sh, sd] = shadow(12, 12, 0.3)
  const wave = id('wave')
  const [bands, bd] = linear([[0, '#000', 0], [0.2, '#fff', 0.12], [0.35, '#000', 0.18], [0.55, '#fff', 0.1], [0.75, '#000', 0.2], [1, '#fff', 0.08]], 1, 0)
  return page(W, H, svg(W, H, `${surface(W, H, '#d4d0c8', 0.3)}<defs>${sd}${bd}<filter id="${wave}"><feTurbulence type="fractalNoise" baseFrequency="0.004 0.012" numOctaves="1" seed="4"/><feDisplacementMap in="SourceGraphic" scale="34"/></filter></defs>
    <g filter="url(#${sh})"><g filter="url(#${wave})"><svg x="70" y="150" width="580" height="390" viewBox="0 0 580 390">${MOTIFS.wing(580, 390, ID.kestrel, rng('flag'), {})}
      <text x="540" y="350" text-anchor="end" font-family="Bahnschrift" font-weight="700" font-size="74" letter-spacing="8" fill="#f2f2f2">KESTREL</text></svg>
      <rect x="70" y="150" width="580" height="390" fill="url(#${bands})"/></g></g>
    <circle cx="92" cy="172" r="9" fill="#bbb" stroke="#777" stroke-width="3"/><circle cx="92" cy="516" r="9" fill="#bbb" stroke="#777" stroke-width="3"/>
    <circle cx="628" cy="170" r="9" fill="#c0392b"/><circle cx="626" cy="516" r="9" fill="#c0392b"/>`))
}
function cassette() {
  const W = 720, H = 720
  const [sh, sd] = shadow(12, 12, 0.32)
  const [shell, shd] = linear([[0, '#b9a8e6', 0.92], [1, '#7f6cc0', 0.95]], 1, 1)
  const reel = (cx) => `<circle cx="${cx}" cy="430" r="44" fill="#3b2a20"/><circle cx="${cx}" cy="430" r="22" fill="#f4f1ea"/>${Array.from({ length: 6 }, (_, i) => { const a = (i / 6) * Math.PI * 2; return `<rect x="${f(cx + Math.cos(a) * 15 - 3)}" y="${f(430 + Math.sin(a) * 15 - 3)}" width="6" height="6" fill="#3b2a20"/>` }).join('')}`
  return page(W, H, svg(W, H, `${surface(W, H, '#e6e0d4')}<defs>${sd}${shd}</defs>
    <g filter="url(#${sh})" transform="rotate(8 470 250)"><rect x="330" y="80" width="300" height="300" rx="6" fill="#ffffff" opacity=".6"/><image href="${imageData(art.cover('paper', 'Low Orbit').replace('/demo-art/', ''))}" x="345" y="95" width="270" height="270"/></g>
    <g filter="url(#${sh})" transform="rotate(-6 340 430)"><rect x="110" y="290" width="470" height="290" rx="18" fill="url(#${shell})"/>
      <rect x="140" y="314" width="410" height="150" rx="8" fill="#fbf7ee"/><rect x="140" y="314" width="410" height="26" rx="8" fill="${ID.paper.c[0]}"/>
      <text x="160" y="333" font-family="Satoshi" font-weight="700" font-size="15" letter-spacing="3" fill="#fff">SIDE A</text>
      <text x="345" y="378" text-anchor="middle" font-family="Satoshi" font-weight="500" font-size="30" letter-spacing="6" fill="${ID.paper.ink}">LOW ORBIT</text>
      <text x="345" y="404" text-anchor="middle" font-family="Satoshi" font-weight="300" font-size="15" letter-spacing="4" fill="${ID.paper.ink}">PAPER SATELLITES</text>
      <rect x="225" y="400" width="240" height="62" rx="30" fill="#2a2140" opacity=".85"/>${reel(275)}${reel(415)}<path d="M275,474 Q345,500 415,474" fill="none" stroke="#3b2a20" stroke-width="3"/>
      <polygon points="200,580 490,580 470,540 220,540" fill="#000" opacity=".18"/>${[[130, 306], [560, 306], [130, 562], [560, 562], [345, 552]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6" fill="#ddd" stroke="#888"/>`).join('')}</g>`))
}
function stickers() {
  const W = 720, H = 720
  const [sh, sd] = shadow(6, 6, 0.28)
  const P = ID.lumen
  const sticker = (x, y, a, shape, content) => `<g transform="translate(${x} ${y}) rotate(${a})" filter="url(#${sh})">${shape.replace('/>', ' fill="#fff" stroke="#fff" stroke-width="16" stroke-linejoin="round"/>')}${content}</g>`
  const circleClip = id('cc')
  return page(W, H, svg(W, H, `${surface(W, H, '#e2ddd5')}<defs>${sd}<clipPath id="${circleClip}"><circle r="120"/></clipPath></defs>
    ${sticker(250, 250, -8, '<circle r="120"/>', `<g clip-path="url(#${circleClip})"><svg x="-120" y="-120" width="240" height="240" viewBox="0 0 240 240">${MOTIFS.rays(240, 240, P, rng('sticker'), {})}</svg></g><text y="70" text-anchor="middle" font-family="Satoshi" font-weight="300" font-size="22" letter-spacing="5" fill="#fff3e6">LUMEN DRIFT</text>`)}
    ${sticker(490, 210, 9, '<rect x="-150" y="-50" width="300" height="100" rx="14"/>', `<rect x="-150" y="-50" width="300" height="100" rx="14" fill="${P.c[1]}"/><text y="14" text-anchor="middle" font-family="Satoshi" font-weight="800" font-size="34" letter-spacing="2" fill="#1b0f2e">ALL NIGHT LONG</text>`)}
    ${sticker(470, 470, -4, '<polygon points="0,-110 26,-36 104,-34 42,12 64,88 0,44 -64,88 -42,12 -104,-34 -26,-36"/>', `<polygon points="0,-110 26,-36 104,-34 42,12 64,88 0,44 -64,88 -42,12 -104,-34 -26,-36" fill="${P.c[0]}"/><text y="12" text-anchor="middle" font-family="Satoshi" font-weight="900" font-size="30" fill="#1b0f2e">LD</text>`)}
    ${sticker(220, 520, 12, '<rect x="-110" y="-70" width="220" height="140" rx="70"/>', `<rect x="-110" y="-70" width="220" height="140" rx="70" fill="${P.c[2]}"/><text y="-6" text-anchor="middle" font-family="Satoshi" font-weight="300" font-size="20" letter-spacing="4" fill="#fff">slow</text><text y="26" text-anchor="middle" font-family="Satoshi" font-weight="700" font-size="30" letter-spacing="4" fill="#ffb347">BLOOM</text>`)}`))
}

// --- V2.2: more artists, festivals and merchandise ---------------------------------------------------------------------
// Same rules as above: drawn in code, fictional, no dates on a poster.

Object.assign(ID, {
  velvet: { bg: '#2b0a2e', c: ['#ff5d8f', '#7b1e5c', '#ffd0a8'], ink: '#ffeaf2', type: 'Satoshi', weight: 800, motif: 'drape', members: [['curly', 0.98], ['long', 1]] },
  cobalt: { bg: '#0b2bd6', c: ['#ffffff', '#05070f', '#ff5a36'], ink: '#ffffff', type: 'Impact', weight: 400, motif: 'blocks', members: [['spiky', 0.95], ['short', 1], ['bob', 0.95]] },
  marisol: { bg: '#f7dcc4', c: ['#7a4fc9', '#d1552e', '#f2a33c'], ink: '#3b1d4f', type: 'Georgia', italic: true, weight: 700, motif: 'jacaranda', members: [['curly', 1]] },
  tin: { bg: '#17201c', c: ['#ffb84d', '#c9742b', '#e9e0c8'], ink: '#f6ead0', type: 'Rockwell', weight: 700, motif: 'lantern', members: [['hat', 1], ['beanie', 0.95], ['ponytail', 0.96]] },
  ondine: { bg: '#062a33', c: ['#7fe3dc', '#2e8c99', '#e7fbf8'], ink: '#eafffb', type: 'Satoshi', weight: 300, spaced: true, motif: 'ripple', members: [['bob', 1]] },
  sable: { bg: '#fbeee6', c: ['#e2725b', '#5a4a6f', '#8fb7a5'], ink: '#33263f', type: 'Georgia', weight: 700, motif: 'finch', members: [['bob', 1], ['cap', 0.96]] },
  radio: { bg: '#f4a62a', c: ['#d7263d', '#1b998b', '#2e294e'], ink: '#2e294e', type: 'Rockwell', weight: 800, motif: 'psych', members: [['curly', 0.95], ['headphones', 1], ['long', 0.95]] },
  parallel: { bg: '#0e1a2b', c: ['#8ec5ff', '#f7c59f', '#3f6fb5'], ink: '#eaf4ff', type: 'Satoshi', weight: 500, motif: 'strata', members: [['headphones', 1]] },
  halogen: { bg: '#07080c', c: ['#f6ff8a', '#7df9ff', '#ff3df2'], ink: '#fbffe0', type: 'Bahnschrift', weight: 700, motif: 'tubes', members: [['cap', 1], ['cap', 1]] },
  orbit: { bg: '#141026', c: ['#a78bfa', '#f472b6', '#67e8f9'], ink: '#f3efff', type: 'GeistMono', weight: 700, motif: 'dots', members: [['bun', 1]] },
  kite: { bg: '#cfe9f7', c: ['#ff7f50', '#ffd166', '#2a7f9e'], ink: '#17384a', type: 'Satoshi', weight: 800, motif: 'kites', members: [['ponytail', 0.95], ['short', 1], ['bun', 0.94]] },
  paloma: { bg: '#d92b2b', c: ['#fff3e0', '#1a0d0d', '#ffc83d'], ink: '#fff3e0', type: 'Impact', weight: 400, motif: 'wires', members: [['spiky', 1], ['bob', 0.95]] },
  lune: { bg: '#10182f', c: ['#ffe9b0', '#ff8f6b', '#6f7cff'], ink: '#fff6da', type: 'Satoshi', italic: true, weight: 900, motif: 'phases', members: [['headphones', 0.96], ['curly', 1]] },
  porch: { bg: '#27314d', c: ['#ffd98a', '#8c5a3c', '#f3efe2'], ink: '#fff3d6', type: 'Rockwell', weight: 700, motif: 'porch', members: [['hat', 0.95], ['long', 1], ['beanie', 0.95], ['short', 0.95]] },
})
Object.assign(SERIES_ID, {
  lights: { bg: '#160a2e', c: ['#ffc857', '#8f6bff', '#ff5d8f'], ink: '#fff6df', type: 'Satoshi', weight: 900, motif: 'stage', foot: '#0d0620', footInk: '#fff6df' },
  desert: { bg: '#f0a35e', c: ['#b5402a', '#5b2245', '#ffe0a3'], ink: '#3a1230', type: 'Satoshi', weight: 900, motif: 'desert', foot: '#3a1230', footInk: '#ffeccc' },
  frost: { bg: '#0b1d3a', c: ['#9fe3ff', '#5aa9e6', '#ffffff'], ink: '#eaf8ff', type: 'Satoshi', weight: 800, motif: 'frost', foot: '#071327', footInk: '#eaf8ff' },
  moon: { bg: '#2c1a3b', c: ['#ffb74a', '#5b3a29', '#ffe7b8'], ink: '#fff0d2', type: 'Rockwell', weight: 800, motif: 'harvest', foot: '#1a0f22', footInk: '#fff0d2' },
})
const times = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join('')
const rect = (x, y, w, h, fill, extra = '') => '<rect x="' + f(x) + '" y="' + f(y) + '" width="' + f(w) + '" height="' + f(h) + '" fill="' + fill + '" ' + extra + '/>'
const disc = (x, y, r, fill, extra = '') => '<circle cx="' + f(x) + '" cy="' + f(y) + '" r="' + f(r) + '" fill="' + fill + '" ' + extra + '/>'
const line = (x1, y1, x2, y2, stroke, width, extra = '') => '<line x1="' + f(x1) + '" y1="' + f(y1) + '" x2="' + f(x2) + '" y2="' + f(y2) + '" stroke="' + stroke + '" stroke-width="' + f(width) + '" ' + extra + '/>'
const path = (d, fill, extra = '') => '<path d="' + d + '" fill="' + fill + '" ' + extra + '/>'
const poly = (points, fill, extra = '') => '<polygon points="' + points.map(([x, y]) => f(x) + ',' + f(y)).join(' ') + '" fill="' + fill + '" ' + extra + '/>'
const placed = (x, y, a, inner, s = 1) => '<g transform="translate(' + f(x) + ' ' + f(y) + ') rotate(' + f(a) + ') scale(' + f(s * 10) / 10 + ')">' + inner + '</g>'
const stars = (r, w, h, n, color = '#fff') => times(n, () => disc(between(r, 0, w), between(r, 0, h), between(r, 0.5, 1.8), color, 'opacity="' + f(between(r, 0.3, 0.9)) + '"'))
const defs = (...list) => '<defs>' + list.join('') + '</defs>'
const BIRD = 'M0,0 C10,-20 34,-24 50,-10 L66,-8 L52,0 C50,20 28,30 6,22 L-34,34 L-10,8 Z'

Object.assign(MOTIFS, {
  drape(w, h, P, r) {
    const n = 13, [g, gd] = linear([[0, '#14041a'], [0.35, P.c[1]], [0.5, P.c[0]], [0.65, P.c[1]], [1, '#14041a']], 1, 0), [b, bd] = blur(w * 0.03)
    const folds = times(n, (i) => { const x = (i * w) / n, s = between(r, 14, 46); return path('M' + f(x) + ',0 C' + f(x + s) + ',' + f(h * 0.35) + ' ' + f(x - s) + ',' + f(h * 0.7) + ' ' + f(x) + ',' + h + ' L' + f(x + w / n + 2) + ',' + h + ' C' + f(x + w / n - s) + ',' + f(h * 0.7) + ' ' + f(x + w / n + s) + ',' + f(h * 0.35) + ' ' + f(x + w / n + 2) + ',0Z', 'url(#' + g + ')') })
    return defs(gd, bd) + rect(0, 0, w, h, P.bg) + folds + '<g filter="url(#' + b + ')">' + disc(w * 0.62, h * 0.3, w * 0.2, P.c[2], 'opacity="0.55"') + '</g>' + disc(w * 0.62, h * 0.3, w * 0.11, P.c[2]) + times(9, (i) => rect(w * 0.62 - w * (0.17 - i * 0.012), h * 0.46 + i * h * 0.018, w * (0.34 - i * 0.024), 4, P.c[2], 'opacity="' + f(0.8 - i * 0.08) + '"')) + grain(w, h, 0.25)
  },
  blocks(w, h, P, r) {
    const bars = times(6, (i) => placed(w * (0.05 + i * 0.2), h * between(r, 0.1, 0.55), -24, rect(-w * 0.05, -h * 0.3, w * between(r, 0.05, 0.13), h * between(r, 0.35, 0.75), i % 3 === 1 ? P.c[0] : P.c[1])))
    return rect(0, 0, w, h, P.bg) + bars + disc(w * 0.66, h * 0.32, w * 0.2, P.c[2]) + times(12, (i) => rect(w * 0.44, h * 0.32 - w * 0.2 + i * w * 0.034, w * 0.44, w * 0.011, P.bg)) + grain(w, h, 0.5, 1.2)
  },
  jacaranda(w, h, P, r) {
    const petal = (x, y, s, a, c) => placed(x, y, a, '<ellipse rx="' + f(s * 0.36) + '" ry="' + f(s) + '" fill="' + c + '" opacity="0.9"/>')
    const bloom = () => { const x = between(r, -0.02, 1.02) * w, y = Math.pow(r(), 1.7) * h * 0.5, s = between(r, 9, 24), a = between(r, 0, 60); return times(5, (i) => petal(x + Math.cos(i * 1.256 + a) * s, y + Math.sin(i * 1.256 + a) * s, s, i * 72 + (a * 180) / Math.PI + 90, pick(r, [P.c[0], '#9a78dd', '#5d34a8']))) + disc(x, y, s * 0.3, P.c[2]) }
    return rect(0, 0, w, h, P.bg) + times(5, (i) => disc(w * 0.5, h * 0.68, w * (0.46 - i * 0.075), [P.c[1], P.c[2], '#f7c98b', P.c[1], '#fff0dc'][i])) + rect(0, h * 0.68, w, h * 0.32, '#a63f24') + times(7, (i) => rect(0, h * (0.7 + i * 0.042), w, 3 + i, '#8a3019', 'opacity="0.6"')) + path(smooth([[w * 1.05, h * 0.02], [w * 0.7, h * 0.13], [w * 0.4, h * 0.1], [w * 0.06, h * 0.24]]), 'none', 'stroke="#4b2a22" stroke-width="7"') + times(70, bloom) + grain(w, h, 0.25)
  },
  lantern(w, h, P, r) {
    const [g, gd] = radial([[0, '#fff3cf'], [0.3, P.c[0], 0.8], [1, P.c[0], 0]]), [sky, sd] = linear([[0, '#0c1210'], [1, '#2b3a30']])
    const one = (x, y, s) => line(x, 0, x, y - 46 * s, '#3b3527', 2) + disc(x, y, 130 * s, 'url(#' + g + ')', 'opacity="0.85"') + placed(x, y, between(r, -5, 5), path('M-24,-34 L24,-34 L32,34 L-32,34Z', P.c[0]) + path('M-24,-34 L24,-34 L32,34 L-32,34Z', 'none', 'stroke="#2a2016" stroke-width="6"') + line(0, -34, 0, 34, '#2a2016', 3) + rect(-18, -48, 36, 14, '#2a2016') + rect(-38, 34, 76, 9, '#2a2016') + path('M-14,-48 Q0,-70 14,-48', 'none', 'stroke="#2a2016" stroke-width="4"'), s)
    const trees = times(16, (i) => { const x = (i / 15) * w, t = between(r, 0.1, 0.24) * h; return poly([[x - 34, h * 0.86], [x, h * 0.86 - t], [x + 34, h * 0.86]], '#0b110e') })
    return defs(gd, sd) + rect(0, 0, w, h, 'url(#' + sky + ')') + stars(r, w, h * 0.5, 50, P.c[2]) + one(w * 0.5, h * 0.36, w / 330) + one(w * 0.2, h * 0.2, w / 560) + one(w * 0.8, h * 0.24, w / 480) + one(w * 0.88, h * 0.56, w / 700) + one(w * 0.1, h * 0.52, w / 640) + trees + rect(0, h * 0.855, w, h * 0.15, '#0b110e') + grain(w, h, 0.25)
  },
  ripple(w, h, P) {
    const [g, gd] = radial([[0, '#d9fffb'], [0.25, P.c[0], 0.6], [1, P.c[1], 0]]), [sea, sd] = linear([[0, '#0a4450'], [1, '#03161c']])
    const rings = (cx, cy, n, s) => times(n, (i) => '<ellipse cx="' + f(cx) + '" cy="' + f(cy) + '" rx="' + f(s * (i + 1)) + '" ry="' + f(s * (i + 1) * 0.42) + '" fill="none" stroke="' + P.c[i % 2 ? 1 : 0] + '" stroke-width="' + f(3.4 - (i / n) * 2.6) + '" opacity="' + f(0.95 - (i / n) * 0.8) + '"/>')
    return defs(gd, sd) + rect(0, 0, w, h, 'url(#' + sea + ')') + '<ellipse cx="' + f(w * 0.5) + '" cy="' + f(h * 0.42) + '" rx="' + f(w * 0.42) + '" ry="' + f(w * 0.2) + '" fill="url(#' + g + ')"/>' + rings(w * 0.5, h * 0.42, 15, w * 0.045) + rings(w * 0.16, h * 0.76, 8, w * 0.03) + rings(w * 0.86, h * 0.16, 6, w * 0.026) + disc(w * 0.5, h * 0.3, w * 0.02, P.c[2]) + path('M' + f(w * 0.5 - w * 0.0165) + ',' + f(h * 0.296) + ' L' + f(w * 0.5) + ',' + f(h * 0.296 - w * 0.05) + ' L' + f(w * 0.5 + w * 0.0165) + ',' + f(h * 0.296) + 'Z', P.c[2]) + grain(w, h, 0.22)
  },
  finch(w, h, P, r) {
    const bird = (x, y, s, c, flip) => placed(x, y, between(r, -8, 8), '<g transform="scale(' + (flip ? -1 : 1) + ' 1)">' + path(BIRD, c) + path('M4,4 C-10,-14 -34,-10 -44,6 C-26,6 -10,14 4,18Z', '#33263f', 'opacity="0.55"') + disc(42, -11, 2.6, '#fff') + line(16, 24, 16, 38, '#33263f', 2.4) + line(24, 23, 24, 38, '#33263f', 2.4) + '</g>', s)
    const wire = (y, a) => smooth([[-10, y], [w * 0.35, y + a], [w * 0.7, y + a * 0.6], [w + 10, y - a]])
    return rect(0, 0, w, h, P.bg) + disc(w * 0.72, h * 0.27, w * 0.17, '#f6c9a8') + times(9, () => { const x = between(r, 0, w), y = between(r, 0.62, 1) * h; return placed(x, y, between(r, -50, 50), '<ellipse rx="16" ry="58" fill="' + pick(r, [P.c[2], '#6f9c89', '#b9d3c6']) + '" opacity="0.8"/>', w / 520) }) + [0.3, 0.42, 0.55].map((y, i) => path(wire(h * y, h * 0.02 * (i % 2 ? -1 : 1)), 'none', 'stroke="#33263f" stroke-width="3"')).join('') + bird(w * 0.24, h * 0.262, w / 330, P.c[0]) + bird(w * 0.63, h * 0.392, w / 300, P.c[1], true) + bird(w * 0.38, h * 0.512, w / 370, P.c[2]) + grain(w, h, 0.28)
  },
  psych(w, h, P, r) {
    const colors = [P.c[0], P.bg, P.c[1], '#fff1cf', P.c[2], '#f26419'], n = 17, turn = between(r, 0, 6)
    return rect(0, 0, w, h, P.c[2]) + times(n, (i) => { const R = w * (1.08 - i * 0.064); return path(smooth(Array.from({ length: 40 }, (_, k) => { const a = (k / 40) * Math.PI * 2, d = R * (1 + 0.1 * Math.sin(a * 5 + turn + i * 0.34) + 0.05 * Math.sin(a * 3 - i * 0.3)); return [w * 0.5 + Math.cos(a) * d, h * 0.42 + Math.sin(a) * d] }), true), colors[i % 6]) }) + grain(w, h, 0.4, 0.9)
  },
  strata(w, h, P, r) {
    const [sky, sd] = linear([[0, '#0a1220'], [0.55, '#35557f'], [0.75, P.c[1]], [1, '#1a2b45']]), y0 = h * 0.56
    return defs(sd) + rect(0, 0, w, h, 'url(#' + sky + ')') + disc(w * 0.5, y0 - w * 0.04, w * 0.19, '#ffe3c4') + rect(0, y0, w, h - y0, '#0e1a2b') + times(26, (i) => { const y = y0 + 6 + i * i * h * 0.00062, half = w * between(r, 0.12, 0.6); return rect(w * 0.5 - half, y, half * 2, 2 + i * 0.28, i % 3 ? P.c[0] : P.c[1], 'opacity="' + f(0.95 - i * 0.026) + '"') }) + times(8, (i) => rect(0, h * (0.08 + i * 0.05), w, 1.6, P.c[0], 'opacity="' + f(0.18 + i * 0.05) + '"')) + grain(w, h, 0.2)
  },
  tubes(w, h, P, r) {
    const [g, gd] = glow(w * 0.018), tube = (x, y, a, c) => placed(x, y, a, rect(-w * 0.35, -9, w * 0.7, 18, c, 'rx="9" filter="url(#' + g + ')"') + rect(-w * 0.34, -4, w * 0.68, 8, '#fff', 'rx="4"') + rect(-w * 0.38, -12, w * 0.04, 24, '#555') + rect(w * 0.34, -12, w * 0.04, 24, '#555'))
    return defs(gd) + rect(0, 0, w, h, P.bg) + times(38, () => { const y = between(r, 0, h); return line(between(r, -0.2, 0.7) * w, y, between(r, 0.5, 1.2) * w, y - h * 0.1, pick(r, P.c), between(r, 0.6, 2), 'opacity="' + f(between(r, 0.12, 0.45)) + '"') }) + tube(w * 0.45, h * 0.32, -58, P.c[0]) + tube(w * 0.62, h * 0.36, -58, P.c[1]) + grain(w, h, 0.2)
  },
  dots(w, h, P, r) {
    const cx = w * 0.5, cy = h * 0.4
    return rect(0, 0, w, h, P.bg) + times(13, (i) => { const R = w * (0.08 + i * 0.045), n = 10 + i * 6, skip = between(r, 0, 6); return times(n, (k) => { const a = (k / n) * Math.PI * 2 + skip, wave = 0.5 + 0.5 * Math.sin(a * 2 + i * 0.5); return disc(cx + Math.cos(a) * R, cy + Math.sin(a) * R, w * (0.002 + 0.009 * wave), P.c[(i + (wave > 0.6 ? 1 : 0)) % 3], 'opacity="' + f(0.35 + wave * 0.65) + '"') }) }) + disc(cx, cy, w * 0.055, P.c[2]) + disc(cx + w * 0.3, cy - w * 0.21, w * 0.032, P.c[1]) + grain(w, h, 0.15)
  },
  kites(w, h, P, r) {
    const [sky, sd] = linear([[0, '#8fcdea'], [1, '#f4fbff']]), cloud = (x, y, s) => '<g fill="#fff" opacity="0.85">' + disc(x, y, 34 * s, '#fff') + disc(x + 38 * s, y - 12 * s, 44 * s, '#fff') + disc(x + 84 * s, y, 32 * s, '#fff') + rect(x, y, 84 * s, 32 * s, '#fff') + '</g>'
    const kite = (x, y, s, a, c, c2) => path(smooth([[x, y + 60 * s], [x - 26 * s, y + 130 * s], [x + 22 * s, y + 190 * s], [x - 10 * s, y + 270 * s]]), 'none', 'stroke="' + P.ink + '" stroke-width="2.4"') + times(3, (i) => placed(x + (i % 2 ? 14 : -20) * s, y + (125 + i * 52) * s, 20, poly([[-13, -7], [0, 0], [-13, 7]], c2) + poly([[13, -7], [0, 0], [13, 7]], c2), s)) + placed(x, y, a, poly([[0, -80], [54, -10], [0, 70], [-54, -10]], c) + poly([[0, -80], [54, -10], [0, -10]], c2) + poly([[0, 70], [-54, -10], [0, -10]], c2) + line(0, -80, 0, 70, P.ink, 2) + line(-54, -10, 54, -10, P.ink, 2), s)
    return defs(sd) + rect(0, 0, w, h, 'url(#' + sky + ')') + cloud(w * 0.08, h * 0.44, w / 620) + cloud(w * 0.62, h * 0.12, w / 720) + kite(w * 0.6, h * 0.25, w / 380, 18, P.c[0], P.c[1]) + kite(w * 0.24, h * 0.2, w / 640, -14, P.c[2], '#fff') + kite(w * 0.86, h * 0.46, w / 800, 10, P.c[1], P.c[0]) + path(smooth(ridge(r, w, h * 0.84, h * 0.02, 6)) + ' L' + w + ',' + h + ' L0,' + h + 'Z', '#7fb069') + path(smooth(ridge(r, w, h * 0.91, h * 0.02, 5)) + ' L' + w + ',' + h + ' L0,' + h + 'Z', '#5a8f4e') + grain(w, h, 0.2)
  },
  wires(w, h, P, r) {
    const pole = w * 0.16
    return rect(0, 0, w, h, P.bg) + disc(w * 0.66, h * 0.3, w * 0.24, P.c[2]) + rect(pole - 9, h * 0.08, 18, h, P.c[1]) + rect(pole - w * 0.12, h * 0.13, w * 0.24, 14, P.c[1]) + rect(pole - w * 0.09, h * 0.19, w * 0.18, 12, P.c[1]) + times(6, (i) => path(smooth([[pole + (i % 3 - 1) * w * 0.09, h * (i < 3 ? 0.13 : 0.19)], [w * 0.55, h * (0.24 + i * 0.055)], [w * 1.05, h * (0.08 + i * 0.06)]]), 'none', 'stroke="' + P.c[1] + '" stroke-width="4"')) + placed(w * 0.58, h * 0.3, -6, path(BIRD, P.c[0]) + path('M-4,2 C-20,-40 -50,-54 -74,-52 C-60,-34 -50,-8 -10,16Z', P.c[0]) + disc(42, -11, 2.8, P.c[1]), w / 210) + times(5, () => placed(between(r, 0.1, 0.95) * w, between(r, 0.55, 0.92) * h, between(r, -40, 40), poly([[0, -26], [9, -4], [2, -4], [10, 24], [-10, -1], [-2, -1]], P.c[2]), w / 480)) + grain(w, h, 0.5, 1.2)
  },
  phases(w, h, P, r) {
    const [halo, hd] = radial([[0, P.c[0], 0.5], [1, P.c[0], 0]]), cy = h * 0.36, R = w * 0.2, moon = (x, y, s, cut) => disc(x, y, s, P.c[0]) + (cut ? disc(x + s * cut, y, s * 1.02, P.bg) : '')
    return defs(hd) + rect(0, 0, w, h, P.bg) + stars(r, w, h, 80, P.c[0]) + disc(w * 0.5, cy, R * 2.1, 'url(#' + halo + ')') + moon(w * 0.5, cy, R) + times(7, () => disc(w * 0.5 + between(r, -0.7, 0.6) * R, cy + between(r, -0.7, 0.7) * R, between(r, 5, 20) * w / 720, '#e8cf8c')) + [[0.1, 1.2], [0.24, 0.6], [0.76, -0.6], [0.9, -1.2]].map(([x, cut]) => moon(w * x, cy, w * 0.055, cut)).join('') + times(7, (i) => rect(0, h * (0.66 + i * 0.05), w, h * (0.008 + i * 0.004), i % 2 ? P.c[1] : P.c[2], 'opacity="0.75"')) + grain(w, h, 0.18)
  },
  porch(w, h, P, r) {
    const [sky, sd] = linear([[0, '#141b33'], [0.7, '#5b5170'], [1, '#d98a5b']]), [g, gd] = glow(7), base = h * 0.8, rope = Array.from({ length: 13 }, (_, i) => [(i / 12) * w, h * 0.2 + Math.sin((i / 12) * Math.PI * 3) * h * 0.025 + Math.abs(i - 6) * -h * 0.008])
    return defs(sd, gd) + rect(0, 0, w, h, 'url(#' + sky + ')') + stars(r, w, h * 0.4, 50) + poly([[w * 0.1, h * 0.5], [w * 0.5, h * 0.29], [w * 0.9, h * 0.5]], '#1a1626') + rect(w * 0.17, h * 0.5, w * 0.66, base - h * 0.5, '#241d33') + rect(w * 0.44, h * 0.57, w * 0.12, base - h * 0.57, P.c[0]) + [0.24, 0.65].map((x) => rect(w * x, h * 0.57, w * 0.11, h * 0.1, P.c[0]) + line(w * (x + 0.055), h * 0.57, w * (x + 0.055), h * 0.67, '#241d33', 4)).join('') + [0.13, 0.33, 0.655, 0.855].map((x) => rect(w * x, h * 0.49, w * 0.016, base - h * 0.49, P.c[2])).join('') + rect(w * 0.08, base - 12, w * 0.84, 22, P.c[1]) + rect(0, base + 10, w, h, '#161a22') + path(smooth(rope), 'none', 'stroke="#0d0f18" stroke-width="3"') + rope.map(([x, y]) => disc(x, y + 9, w * 0.011, P.c[0], 'filter="url(#' + g + ')"')).join('') + grain(w, h, 0.25)
  },
  // Festivals
  desert(w, h, P, r, opts = {}) {
    const dusk = [['#ffd08a', '#f0a35e', '#d65a3a'], ['#ffb36b', '#e4623f', '#8f2d4a'], ['#f7c4a0', '#c9507a', '#5b2245']][(opts.variant ?? 1) - 1], [sky, sd] = linear([[0, dusk[0]], [0.45, dusk[1]], [0.8, dusk[2]]]), cx = w * 0.5, cy = h * 0.4
    const mesa = (x, y, ww, c) => poly([[x, h], [x + ww * 0.12, y], [x + ww * 0.8, y], [x + ww, h]], c), cactus = (x, y, s) => placed(x, y, 0, '<g fill="none" stroke="#2a0c22" stroke-width="22" stroke-linecap="round"><path d="M0,0 V-150 M0,-60 H-44 V-108 M0,-40 H42 V-92"/></g>', s)
    return defs(sd) + rect(0, 0, w, h, 'url(#' + sky + ')') + times(6, (i) => '<circle cx="' + f(cx) + '" cy="' + f(cy) + '" r="' + f(w * (0.2 + i * 0.075)) + '" fill="none" stroke="' + P.c[2] + '" stroke-width="' + f(5 - i * 0.6) + '" opacity="' + f(0.9 - i * 0.14) + '"/>') + disc(cx, cy, w * 0.14, P.c[2]) + mesa(-w * 0.1, h * 0.5, w * 0.46, '#a8432f') + mesa(w * 0.62, h * 0.47, w * 0.52, '#8f3429') + mesa(w * 0.24, h * 0.58, w * 0.5, '#74263a') + rect(0, h * 0.7, w, h * 0.3, '#4a1732') + cactus(w * 0.13, h * 0.74, w / 720) + cactus(w * 0.87, h * 0.72, w / 860) + grain(w, h, 0.3)
  },
  frost(w, h, P, r, opts = {}) {
    const warm = opts.variant === 2, [sky, sd] = linear([[0, warm ? '#1a1446' : '#0b1d3a'], [1, warm ? '#3f2b7a' : '#1f4f86']]), [g, gd] = glow(5)
    const flake = (x, y, s, o) => placed(x, y, between(r, 0, 60), '<g stroke="' + P.c[2] + '" stroke-width="5" stroke-linecap="round" opacity="' + o + '">' + times(6, (i) => '<g transform="rotate(' + i * 60 + ')"><path d="M0,0 V-100 M0,-46 L-24,-70 M0,-46 L24,-70 M0,-74 L-16,-90 M0,-74 L16,-90" fill="none"/></g>') + '</g>', s)
    const wave = (y, amp, len, c, sw) => path(smooth(Array.from({ length: 60 }, (_, i) => [(i / 59) * w, y + Math.sin(i / len) * amp * Math.sin((i / 59) * Math.PI)])), 'none', 'stroke="' + c + '" stroke-width="' + sw + '" filter="url(#' + g + ')"')
    return defs(sd, gd) + rect(0, 0, w, h, 'url(#' + sky + ')') + times(80, () => disc(between(r, 0, w), between(r, 0, h), between(r, 1, 3.4), '#fff', 'opacity="' + f(between(r, 0.2, 0.8)) + '"')) + flake(w * 0.5, h * 0.4, w / 330, 0.95) + flake(w * 0.14, h * 0.26, w / 1100, 0.6) + flake(w * 0.87, h * 0.54, w / 900, 0.6) + flake(w * 0.84, h * 0.25, w / 1500, 0.5) + wave(h * 0.4, h * 0.075, 1.6, P.c[0], 4) + wave(h * 0.4, h * 0.05, 1.1, warm ? '#ff8fd0' : P.c[1], 3) + grain(w, h, 0.18)
  },
  harvest(w, h, P, r, opts = {}) {
    const v = opts.variant ?? 1, [sky, sd] = linear([[0, ['#2c1a3b', '#1b2347', '#3a1a2e'][v - 1]], [0.7, ['#a34b36', '#7b4b7a', '#c86a3a'][v - 1]]]), [g, gd] = glow(16), y = h * 0.62
    const tree = (x, yy, s) => placed(x, yy, 0, rect(-6, -40, 12, 46, '#1a0f16') + disc(0, -66, 40, '#1f1420') + disc(-26, -50, 26, '#1f1420') + disc(26, -50, 26, '#1f1420') + times(5, () => disc(between(r, -40, 40), between(r, -92, -36), 5, P.c[0])), s)
    return defs(sd, gd) + rect(0, 0, w, h, 'url(#' + sky + ')') + stars(r, w, h * 0.4, 60) + disc(w * [0.5, 0.42, 0.58][v - 1], h * 0.42, w * 0.25, P.c[0], 'filter="url(#' + g + ')"') + times(6, () => disc(w * [0.5, 0.42, 0.58][v - 1] + between(r, -0.16, 0.16) * w, h * 0.42 + between(r, -0.15, 0.1) * w, between(r, 8, 30), '#f09f34', 'opacity="0.6"')) + path(smooth(ridge(r, w, y, h * 0.015, 5)) + ' L' + w + ',' + h + ' L0,' + h + 'Z', '#3a2030') + times(9, (i) => line(w * 0.5, y, w * (-0.7 + i * 0.3), h, '#5b3a29', 5)) + times(4, (i) => tree(w * (0.06 + i * 0.045), y + i * 26, (w / 720) * (0.8 + i * 0.25)) + tree(w * (0.94 - i * 0.045), y + i * 26, (w / 720) * (0.8 + i * 0.25))) + grain(w, h, 0.28)
  },
  stage(w, h, P, r, opts = {}) {
    const v = opts.variant ?? 1, set = [[P.c[0], P.c[2], '#ff2d75'], [P.c[1], '#5a7bff', P.c[2]], ['#b46bff', P.c[0], P.c[1]]][(v - 1) % 3], [b, bd] = blur(6), y = h * 0.6
    const beam = (x, a, c) => { const [g, gd] = linear([[0, c, 0.95], [1, c, 0]]); return defs(gd) + placed(x, h * 0.17, a, poly([[-6, 0], [6, 0], [w * 0.13, h * 0.62], [-w * 0.13, h * 0.62]], 'url(#' + g + ')', 'filter="url(#' + b + ')" style="mix-blend-mode:screen"')) }
    return defs(bd) + rect(0, 0, w, h, P.bg) + times(7, (i) => beam(w * (0.1 + i * 0.133), between(r, -30, 30), set[i % 3])) + rect(0, h * 0.145, w, 5, '#4a4247') + rect(0, h * 0.18, w, 5, '#4a4247') + times(18, (i) => line((i * w) / 18, h * 0.147, ((i + 1) * w) / 18, h * 0.182, '#4a4247', 3)) + times(7, (i) => rect(w * (0.1 + i * 0.133) - 11, h * 0.182, 22, 17, '#8a8086')) + rect(w * 0.12, y - 14, w * 0.76, 14, '#2a2024') + times(46, () => { const x = between(r, -0.02, 1.02) * w, s = between(r, 0.7, 1.35), yy = between(r, 0.62, 0.72) * h; return disc(x, yy, 17 * s, '#080305') + rect(x - 24 * s, yy + 12 * s, 48 * s, h * 0.2, '#080305', 'rx="14"') + (r() > 0.55 ? line(x + 15 * s, yy + 24 * s, x + 24 * s, yy - 46 * s, '#080305', 9 * s, 'stroke-linecap="round"') : '') }) + rect(0, h * 0.76, w, h * 0.3, '#080305') + times(60, () => rect(between(r, 0, w), between(r, 0.2, 0.62) * h, between(r, 4, 9), between(r, 4, 12), pick(r, [...set, '#fff']), 'opacity="' + f(between(r, 0.5, 1)) + '" transform="rotate(' + f(between(r, -2, 2)) + ')"')) + grain(w, h, 0.18)
  },
})
const AFTERGLOW = { ...ID.aurora, bg: '#2a0f2e', c: ['#ff9a5c', '#ff5fa2', '#ffd27a'], ink: '#fff0e2' }
Object.assign(COVER, {
  'velvet:Saltglass': { text: 'title' }, 'cobalt:Blue Hour': { text: 'band' }, 'marisol:Jacarandas': { text: 'serif', bottom: true, ink: '#fff0dc' }, 'ondine:Undertow': { text: 'spaced' }, 'radio:Static Season': { text: 'none' },
  'parallel:Meridian': { text: 'corner' }, 'halogen:Filament': { text: 'mono' }, 'orbit:Perigee': { text: 'none' }, 'sable:Small Hours': { text: 'serif', bottom: true }, 'tin:Lamplighter': { text: 'title' },
})
const sheet = (inner, tone = '#e7e1d8') => page(720, 720, svg(720, 720, surface(720, 720, tone) + inner))
Object.assign(MERCH_ART, {
  'night-continental-drift-tour-tee': () => garment('tee', '#101112', motifPrint('night'), { printBox: [282, 206, 156, 170], caption: ['CONTINENTAL DRIFT', 'EUROPE BY TRAIN'], captionColor: '#d7ff3a' }),
  'kestrel-desert-signal-bandana': () => { const [s, d] = shadow(10, 10, 0.28); const P = SERIES_ID.desert
    const corner = times(4, (i) => '<g transform="rotate(' + i * 90 + ')">' + times(5, (k) => '<path d="M-' + (190 - k * 22) + ',-190 Q-190,-190 -190,-' + (190 - k * 22) + '" fill="none" stroke="' + P.c[k % 2] + '" stroke-width="6"/>') + '</g>')
    return sheet(defs(d) + '<g transform="translate(360 360) rotate(8)" filter="url(#' + s + ')">' + rect(-235, -235, 470, 470, '#e9cfa3') + rect(-215, -215, 430, 430, 'none', 'stroke="' + P.c[0] + '" stroke-width="7"') + rect(-200, -200, 400, 400, 'none', 'stroke="' + P.c[1] + '" stroke-width="2"') + corner + times(5, (i) => '<circle r="' + (40 + i * 18) + '" fill="none" stroke="' + P.c[i % 2] + '" stroke-width="4"/>') + disc(0, 0, 26, P.c[0]) + '<text y="172" text-anchor="middle" font-family="Satoshi" font-weight="900" font-size="24" letter-spacing="6" fill="' + P.c[1] + '">DESERT SIGNAL</text></g>', '#dcd6ca') },
  'static-soft-focus-on-vinyl': () => vinyl('static', 'Soft Focus', '#e8eef2').replaceAll('#c2185b', '#cfd9e2').replaceAll('#7a1236', '#b8c6d4'),
  'ondine-tokyo-one-night-poster': () => screenPrint('x12'),
  'halogen-halogen-twin-hockey-jersey': () => garment('jacket', '#0c0d14', ([x, y, w]) => rect(x - 160, y + 190, w + 320, 26, '#f6ff8a') + rect(x - 160, y + 222, w + 320, 14, '#7df9ff') + '<text x="' + (x + w / 2) + '" y="' + (y + 62) + '" text-anchor="middle" font-family="Bahnschrift" font-weight="700" font-size="42" letter-spacing="4" fill="#fbffe0">HALOGEN</text><text x="' + (x + w / 2) + '" y="' + (y + 172) + '" text-anchor="middle" font-family="Bahnschrift" font-weight="700" font-size="112" fill="#f6ff8a" stroke="#7df9ff" stroke-width="3">22</text>', { printBox: [196, 196, 328, 260], surface: '#d9dce2' }).replace(/<line x1="360" y1="150" x2="360" y2="618"[^>]*>/, ''),
  'lowtide-hand-painted-lowtide-tote': () => { const [s, d] = shadow(12, 12, 0.3); const P = ID.lowtide, r = rng('tote')
    return sheet(defs(d) + '<g filter="url(#' + s + ')"><path d="M270,250 C262,90 458,90 450,250" fill="none" stroke="#d8c9a6" stroke-width="22"/><path d="M180,230 L540,230 L566,640 Q360,656 154,640Z" fill="#efe4cb"/></g>' + times(9, () => path(smooth(Array.from({ length: 6 }, (_, i) => { const a = (i / 6) * Math.PI * 2; return [between(r, 220, 500) * 0 + 360 + Math.cos(a) * between(r, 30, 120), 400 + Math.sin(a) * between(r, 20, 80)] }), true), pick(r, [P.c[1], P.c[2], '#2f6db5']), 'opacity="0.28"')) + '<g transform="rotate(-5 360 420)" font-family="\'Ink Free\', \'Segoe Print\', cursive" font-weight="700" text-anchor="middle"><text x="360" y="400" font-size="78" fill="#111">lowtide</text><text x="360" y="468" font-size="78" fill="' + P.c[2] + '">KIDS</text></g>' + path('M232,540 q22,-20 44,0 t44,0 t44,0 t44,0 t44,0 t44,0', 'none', 'stroke="#2f6db5" stroke-width="9" stroke-linecap="round"') + path('M240,570 q22,-20 44,0 t44,0 t44,0 t44,0 t44,0', 'none', 'stroke="#2f6db5" stroke-width="6" stroke-linecap="round" opacity="0.7"'), '#cfd6d2') },
  'marisol-marisol-vega-embroidered-cap': () => cap().replaceAll('#2f6db5', '#3f7a52').replaceAll('#1d4c86', '#24563a').replaceAll('#173f70', '#1d4630').replaceAll('#123a66', '#173a27').replaceAll('#e63b2e', '#f2a33c').replace('GLASS PILOTS', 'MARISOL VEGA').replaceAll('font-family="Bahnschrift"', 'font-family="Georgia" font-style="italic"'),
  'radio-grey-matter-radio-hoodie': () => garment('hoodie', '#8b9096', ([x, y, w, h]) => '<clipPath id="psy"><circle cx="' + (x + w / 2) + '" cy="' + (y + h / 2) + '" r="74"/></clipPath><g clip-path="url(#psy)">' + motifPrint('radio')([x, y + 16, w, h - 20]) + '</g>', { printBox: [282, 262, 156, 170] }).replace(/<path d="M262,470[^>]*>/g, ''),
})

// --- run -----------------------------------------------------------------------------------------------------------------

const jobs = []
for (const show of SHOWS) if (show[6]) jobs.push(['posters', show[0], () => posterHtml(show, POSTER[show[0]] ?? { layout: 'bottom' }), art.poster(show[0]), 82])
for (const [a, name, type] of RELEASES) jobs.push(['covers', `${a}:${name}`, () => coverHtml(a, name, type), art.cover(a, name), 80])
for (const key of Object.keys(ARTISTS)) jobs.push(['artists', key, () => artistHtml(key), art.artist(key), 80])
for (const image of [...new Set(MERCH.map((m) => m.at(-1)))]) jobs.push(['merch', image, () => MERCH_ART[image](), art.merch(image), 82])

const missing = jobs.filter(([kind, name]) => kind === 'merch' && !MERCH_ART[name])
if (missing.length) throw new Error(`no merchandise artwork for ${missing.map(([, n]) => n).join(', ')}`)

const { chromium } = await import(process.env.DEMO_PLAYWRIGHT ?? 'playwright-core')
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const tab = await browser.newPage({ deviceScaleFactor: 1 })
let total = 0
for (const [kind, name, html, path, quality] of jobs) {
  if (onlyKind && onlyKind !== kind) continue
  if (onlyName && onlyName !== name) continue
  if (onlyMissing && existsSync(join(out, path.replace('/demo-art/', '')))) continue
  uid = 0
  await tab.setContent(html(), { waitUntil: 'load' })
  await tab.evaluate(async () => { await document.fonts.ready; window.fitAll() })
  const png = await tab.locator('#c').screenshot({ type: 'png' })
  const file = join(out, path.replace('/demo-art/', ''))
  mkdirSync(dirname(file), { recursive: true })
  const webp = await sharp(png).webp({ quality, effort: 6 }).toBuffer()
  writeFileSync(file, webp)
  total += webp.length
  console.log(`${path}  ${(webp.length / 1024).toFixed(0)} KB`)
}
await browser.close()
console.log(`${(total / 1024 / 1024).toFixed(2)} MB written`)
