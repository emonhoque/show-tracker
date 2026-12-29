import { box, circle, type Pen } from '@/lib/journal/draw/canvas'
import { lay } from '@/lib/journal/draw/paper'
import { glow, H, line, setWords, W, type Look } from './look'

/** Sheet, lines, the color of the pencil. */
const COLORS = [['#0f4596', '#e8f1ff', '#ffd76a'], ['#f1f3ee', '#1b3f8f', '#c2341d'], ['#0d2a27', '#a9f0d4', '#ffb64d']] as const

/** A length of truss between two points, as it is built: two tubes and the braces between them. */
function truss(x: Pen, color: string, ax: number, ay: number, bx: number, by: number, wide: number, width: number) {
  const long = Math.hypot(bx - ax, by - ay), n = Math.round(long / wide), dx = (bx - ax) / n, dy = (by - ay) / n, ox = (-(by - ay) / long) * wide, oy = ((bx - ax) / long) * wide
  line(x, color, width * 1.5, [[ax, ay], [bx, by]]); line(x, color, width * 1.5, [[ax + ox, ay + oy], [bx + ox, by + oy]])
  line(x, color, width, Array.from({ length: n + 1 }, (_, i) => [ax + dx * i + (i % 2 ? ox : 0), ay + dy * i + (i % 2 ? oy : 0)] as const))
  for (let i = 0; i <= n; i++) line(x, color, width * 0.7, [[ax + dx * i, ay + dy * i], [ax + dx * i + ox, ay + dy * i + oy]])
}
/** A line with an arrow at each end, as distances are marked. */
function span(x: Pen, color: string, ax: number, ay: number, bx: number, by: number) {
  const a = Math.atan2(by - ay, bx - ax)
  line(x, color, 1.6, [[ax, ay], [bx, by]])
  for (const [px, py, turn] of [[ax, ay, 0], [bx, by, Math.PI]] as const) {
    line(x, color, 1.6, [[px + Math.cos(a + turn + 0.35) * 15, py + Math.sin(a + turn + 0.35) * 15], [px, py], [px + Math.cos(a + turn - 0.35) * 15, py + Math.sin(a + turn - 0.35) * 15]])
    line(x, color, 1.6, [[px - Math.sin(a) * 11, py + Math.cos(a) * 11], [px + Math.sin(a) * 11, py - Math.cos(a) * 11]])
  }
}

export const look: Look = {
  head: 'wide', body: 'mono', between: '|', aside: { font: 'typed' }, caps: true, left: true, side: true, single: true, title: [104, 84, 846, 126], bill: [76, 606, 928, 640], mark: [972, 1297, 34], tight: { title: [76, 70, 644, 124], bill: [76, 230, 928, 1016] }, sizes: [0.66, 0.94, 1],
  letters: [['#ffffff', '#ffffff', '#e3edff', '#ffd76a'], ['#1b3f8f', '#1b3f8f', '#21396f', '#b52c16'], ['#d8fff0', '#d8fff0', '#bfeedd', '#ffb64d']],
  ground(x, color, _, tight) {
    const [sheet, ink, pencil] = COLORS[color], thin = `${ink}88`, full = `${ink}f0`
    box(x, sheet, 0, 0, W, H)
    glow(x, 420, 380, 900, color === 1 ? '#ffffff' : ink, color === 1 ? 0.6 : 0.12)
    for (let i = 0; i <= 40; i++) box(x, `${ink}${i % 5 ? '16' : '34'}`, i * 27 - 0.7, 0, 1.4, H)
    for (let i = 0; i <= 50; i++) box(x, `${ink}${i % 5 ? '16' : '34'}`, 0, i * 27 - 0.7, W, 1.4)
    x.strokeStyle = full; x.lineWidth = 3; x.strokeRect(40, 40, W - 80, H - 80)
    x.lineWidth = 1.4; x.strokeRect(50, 50, W - 100, H - 100)
    // The stage, seen from the front: towers, roof, speakers, lamps and the platform. A small one in the corner where the names need the sheet.
    x.save()
    if (tight) { x.translate(722, 4); x.scale(0.31, 0.31) }
    // Its lines are fine then, so they are drawn over again.
    for (let n = 0; n < (tight ? 3 : 1); n++) {
    truss(x, full, 236, 556, 236, 318, 26, 1.5); truss(x, full, 818, 556, 818, 318, 26, 1.5)
    truss(x, full, 196, 292, 884, 292, 26, 1.5)
    line(x, full, 2.4, [[180, 292], [540, 236], [900, 292]]); line(x, thin, 1.4, [[540, 214], [540, 584]])
    for (let i = 0; i < 7; i++) for (const at of [240 + i * 50, 840 - i * 50]) line(x, thin, 1.2, [[at, 292 - (1 - Math.abs(at - 540) / 360) * 56], [at, 292]])
    for (let i = 0; i < 9; i++) { const cx = 316 + i * 56; line(x, full, 1.6, [[cx, 318], [cx, 330]]); x.strokeStyle = full; x.lineWidth = 1.8; x.strokeRect(cx - 9, 330, 18, 20); line(x, `${pencil}77`, 1.2, [[cx - 9, 350], [cx - 34 + (i - 4) * 5, 520]]); line(x, `${pencil}77`, 1.2, [[cx + 9, 350], [cx + 34 + (i - 4) * 5, 520]]) }
    for (const left of [168, 868]) for (let i = 0; i < 6; i++) { const y = 340 + i * 30, lean = (left < 540 ? 1 : -1) * i * i * 0.7; x.strokeStyle = full; x.lineWidth = 1.8; x.strokeRect(left + lean, y, 44, 26); circle(x, left + lean + 14, y + 13, 7); x.stroke(); circle(x, left + lean + 31, y + 13, 7); x.stroke() }
    x.strokeStyle = full; x.lineWidth = 2.6; x.strokeRect(150, 556, 780, 22)
    for (let i = 0; i < 27; i++) line(x, thin, 1.3, [[156 + i * 29, 578], [174 + i * 29, 556]])
    x.setLineDash([12, 7]); x.strokeStyle = thin; x.lineWidth = 1.4
    x.beginPath(); x.arc(540, 556, 250, Math.PI, 0); x.stroke()
    x.setLineDash([])
    span(x, `${pencil}dd`, 150, 226, 930, 226); span(x, `${pencil}dd`, 106, 292, 106, 578)
    }
    x.restore()
    // The corner where a drawing is signed.
    x.strokeStyle = full; x.lineWidth = 1.8; x.strokeRect(914, 1264, 116, 66)
    line(x, thin, 1.4, [[50, 1264], [914, 1264]])
    lay(x, 'linen', 0.35)
  },
  day: { font: 'wide', room: 0.34, paint: (x, [left, y, , room], size, color) => { const pencil = COLORS[color][2]; line(x, pencil, 2.4, [[left, y + size * 0.3], [left + room, y + size * 0.3]]); line(x, pencil, 2.4, [[left, y + size * 0.3 - 9], [left, y + size * 0.3 + 9]]); line(x, pencil, 2.4, [[left + room, y + size * 0.3 - 9], [left + room, y + size * 0.3 + 9]]) } },
  // Drawn as an outline, on the lines it was set out with.
  paintTitle(x, words, color, title) {
    const [, ink, pencil] = COLORS[color], set = setWords(x, words, 'wide', title, { caps: true, align: 'left', max: 128 })
    for (const { top, bottom } of set.lines) for (const y of [top, bottom]) line(x, `${pencil}88`, 1.3, [[62, y], [title[2] < 700 ? 736 : 1018, y]])
    set.fill(`${ink}3a`); set.stroke(look.letters[color][0], Math.max(2, set.size * 0.036))
  },
}
