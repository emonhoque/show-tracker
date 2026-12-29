import { box, circle, inside, noise, shade, type Pen } from '@/lib/journal/draw/canvas'
import { mix } from '@/lib/journal/draw/color'
import { lay } from '@/lib/journal/draw/paper'
import { glow, H, line, page, setWords, W, type Look } from './look'

/** Space, two nebulae, the planet by day and in its bands, and the thin lines. */
const COLORS = [['#070b24', '#3a2a8c', '#b5476b', '#f0a860', '#a8472f', '#e8d9b8'], ['#03181d', '#0d6a72', '#b98a2e', '#7fd6c2', '#15606a', '#e9e3c0'], ['#1a0a1f', '#7a2a6e', '#d0643f', '#f2b6a0', '#8a3558', '#f4dccb']] as const
/** The planet at the lower right; every orbit is a circle around it. */
const PLANET = [872, 1246, 196] as const, SMALL_PLANET = [936, 1312, 112] as const

function planet(x: Pen, cx: number, cy: number, size: number, day: string, band: string, night: string, uneven: (px: number, py: number) => number) {
  inside(x, () => circle(x, cx, cy, size), () => {
    box(x, day, cx - size, cy - size, size * 2, size * 2)
    x.save()
    x.translate(cx, cy)
    x.rotate(-0.34)
    for (let i = 0; i < 22; i++) { const y = -size + (i * size * 2) / 22; x.fillStyle = mix(day, band, uneven(i * 0.7 + 3, 2)); x.globalAlpha = 0.85; x.beginPath(); x.moveTo(-size, y); for (let q = -size; q <= size; q += size / 14) x.lineTo(q, y + Math.sin(q / (size * 0.22) + i) * size * 0.012); x.lineTo(size, y + size / 9); x.lineTo(-size, y + size / 9); x.fill() }
    x.restore()
    const dark = x.createRadialGradient(cx - size * 0.5, cy - size * 0.55, size * 0.2, cx - size * 0.2, cy - size * 0.2, size * 1.35)
    dark.addColorStop(0, `${night}00`); dark.addColorStop(0.5, `${night}55`); dark.addColorStop(1, night)
    box(x, dark, cx - size, cy - size, size * 2, size * 2)
  })
}

export const look: Look = {
  head: 'orbit', body: 'clean', over: 'clean', between: '✧', aside: { font: 'display', italic: true, larger: 1.2 }, caps: true, title: [90, 86, 900, 206], bill: [90, 356, 900, 640], mark: [116, 1284, 38], tight: { title: [90, 52, 900, 130], bill: [66, 224, 948, 950] }, sizes: [0.94, 0.96, 1],
  letters: [['#fff6e0', '#fff6e0', '#e9e4f2', '#f3b36c'], ['#fff9e2', '#fff9e2', '#dff0ea', '#e8c25e'], ['#fff1e6', '#fff1e6', '#f6e0de', '#f5a27c']],
  ground(x, color, r, tight) {
    const [space, one, two, day, band, thin] = COLORS[color], [cx, cy, size] = tight ? SMALL_PLANET : PLANET, clouds = noise(r, 64)
    page(x, [0, space], [1, mix(space, one, 0.25)])
    x.save()
    x.globalCompositeOperation = 'screen'
    glow(x, 160, 210, 640, one, 0.62); glow(x, 1010, 560, 560, one, 0.5); glow(x, 330, 1190, 560, two, 0.42); glow(x, 1050, 1010, 420, two, 0.5)
    // Dust that lies unevenly in the light.
    for (let i = 0; i < 900; i++) { const px = r() * W, py = r() * H, v = clouds(px / 130 + 2, py / 130 + 2); if (v > 0.52) glow(x, px, py, 14 + r() * 40, i % 3 ? one : two, (v - 0.5) * 0.22) }
    x.restore()
    for (let i = 0; i < 520; i++) { const s = r() ** 4; x.fillStyle = `rgba(255,250,235,${(0.25 + r() * 0.7).toFixed(2)})`; circle(x, r() * W, r() * H, 0.7 + s * 2.6); x.fill() }
    for (const [px, py, s] of [[120, 330, 20], [968, 84, 26], [1004, 420, 13], [64, 980, 15], [540, 1096, 11]] as const) { glow(x, px, py, s * 1.8, thin, 0.5); line(x, thin, 1.8, [[px - s, py], [px + s, py]]); line(x, thin, 1.8, [[px, py - s * 1.5], [px, py + s * 1.5]]) }
    // Orbits, one with the marks of its hours, and who travels on them.
    x.strokeStyle = thin
    for (const [far, width, alpha] of [[330, 2, 0.8], [470, 1.4, 0.5], [640, 1.4, 0.34], [850, 1.4, 0.26], [1100, 1.4, 0.2]] as const) { x.save(); x.globalAlpha = alpha; x.lineWidth = width; circle(x, cx, cy, far); x.stroke(); x.restore() }
    for (let i = 0; i < 120; i++) { const a = (i / 120) * Math.PI * 2, long = i % 10 ? 8 : 20; line(x, `${thin}88`, 1.4, [[cx + Math.cos(a) * 330, cy + Math.sin(a) * 330], [cx + Math.cos(a) * (330 + long), cy + Math.sin(a) * (330 + long)]]) }
    for (const [far, a, s, tone] of [[330, 3.62, 17, day], [470, 3.6, 9, thin], [470, 3.3, 27, two], [640, 3.13, 13, thin], [850, 3.08, 20, day]] as const) { const px = cx + Math.cos(a) * far, py = cy + Math.sin(a) * far; x.fillStyle = space; circle(x, px, py, s + 7); x.fill(); planet(x, px, py, s, tone, mix(tone, space, 0.4), space, clouds) }
    glow(x, cx, cy, size * 1.5, day, 0.5)
    // Its ring passes behind it and comes round in front.
    const ring = (from: number, to: number) => { x.save(); x.translate(cx, cy); x.rotate(-0.34); for (const [far, width, alpha] of [[1.42, 16, 0.85], [1.58, 7, 0.6], [1.7, 20, 0.45], [1.86, 3, 0.7]] as const) { x.strokeStyle = thin; x.globalAlpha = alpha; x.lineWidth = width; x.beginPath(); x.ellipse(0, 0, size * far, size * far * 0.24, 0, from, to); x.stroke() } x.restore() }
    ring(Math.PI, Math.PI * 2)
    planet(x, cx, cy, size, day, band, space, clouds)
    ring(0, Math.PI)
    lay(x, 'smooth', 0.35)
  },
  // Drawn with a compass, and strong enough to stand against the stars.
  faces: ['deco'],
  paintTitle(x, words, color, title) { const set = setWords(x, words, 'deco', title, { caps: true, max: 190 }); set.stroke(look.letters[color][0], Math.max(2.4, set.size * 0.034)); set.fill(look.letters[color][0]) },
  strike(x, put, { top, bottom, color }) { const [, , , day] = COLORS[color]; put(shade(x, [0, top], [0, bottom], [[0, '#ffffff'], [0.5, look.letters[color][1]], [1, mix(day, '#ffffff', 0.3)]])) },
}
