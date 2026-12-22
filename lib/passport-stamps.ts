// The look of a Passport stamp, decided entirely by code: no venue ever needs a stamp made for it. Everything comes from the venue's
// permanent identity key (the same key the Passport counts by), never its name, so a renamed venue keeps its design and every device
// draws the same one. The drawing itself is components/passport/stamp-art.ts. Pure: no DOM.

export const STAMP_SHAPES = ['circle', 'oval', 'rect', 'hexagon', 'ticket', 'shield', 'triangle', 'octagon', 'arch', 'pick'] as const
export type StampShape = (typeof STAMP_SHAPES)[number]

/** Six inks, each dark enough for 4.5:1 on the booklet's light and dark paper even where the impression is worn. */
export const STAMP_INKS = [
  { id: 'blue', rgb: [26, 42, 112] }, { id: 'red', rgb: [116, 14, 32] }, { id: 'green', rgb: [12, 63, 39] },
  { id: 'violet', rgb: [76, 30, 110] }, { id: 'black', rgb: [36, 34, 42] }, { id: 'teal', rgb: [6, 59, 73] },
] as const
export type StampInk = (typeof STAMP_INKS)[number]

const ORNAMENTS = ['bars', 'star', 'wave', 'dots'] as const
export type StampOrnament = (typeof ORNAMENTS)[number]

export interface StampSpec {
  shape: StampShape
  ink: StampInk
  face: 'sans' | 'slab'
  /** Degrees, 2.5 to 9.5 either way. */
  rotation: number
  ornament: StampOrnament
  /** Seeds the wear of the ink. */
  seed: number
  /** A nudge from the exact place on the page, in page units. */
  dx: number
  dy: number
}

/** A 32-bit hash that is the same in every browser and on the server. */
export function stableHash(text: string, salt = 0): number {
  let h = 2166136261 ^ salt
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) }
  h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; h = Math.imul(h, 3266489917); h ^= h >>> 16
  return h >>> 0
}

/** Changing this redraws every stamp of every member. */
const SALT = 158240

/** The look a key asks for on its own, before the stamps around it are considered. */
export function stampSpec(key: string): StampSpec {
  const h = (n: number) => stableHash(key, SALT + n * 7919)
  const turn = (h(3) % 1000) / 1000
  return {
    shape: STAMP_SHAPES[h(1) % STAMP_SHAPES.length],
    ink: STAMP_INKS[h(2) % STAMP_INKS.length],
    face: h(4) % 3 === 0 ? 'slab' : 'sans',
    rotation: (turn < 0.5 ? -1 : 1) * (2.5 + ((turn * 2) % 1) * 7),
    ornament: ORNAMENTS[h(5) % ORNAMENTS.length],
    seed: h(6),
    dx: ((h(7) % 9) - 4) / 2,
    dy: ((h(8) % 9) - 4) / 2,
  }
}

/** The first of `all` from `wanted` onward, going round, that `taken` does not hold. */
function nextFree<T>(all: readonly T[], wanted: T, taken: readonly T[]): T {
  const start = all.indexOf(wanted)
  for (let i = 0; i < all.length; i++) {
    const candidate = all[(start + i) % all.length]
    if (!taken.includes(candidate)) return candidate
  }
  return wanted
}

/**
 * The looks of one city's stamps, in the order they stand on its pages. A shape already used by one of the seven stamps before it (this
 * page and the one facing it) gives way to the next free shape, and an ink already on the page to the next free ink.
 */
export function assignStamps(keys: readonly string[], perPage: number): StampSpec[] {
  const done: StampSpec[] = []
  keys.forEach((key, index) => {
    const wanted = stampSpec(key)
    const near = done.slice(Math.max(0, index - (2 * perPage - 1)))
    const page = done.slice(index - (index % perPage))
    done.push({
      ...wanted,
      shape: nextFree(STAMP_SHAPES, wanted.shape, near.map((spec) => spec.shape)),
      ink: nextFree(STAMP_INKS, wanted.ink, page.map((spec) => spec.ink)),
    })
  })
  return done
}

// ---- Outlines ----------------------------------------------------------------------------------------------------------------
// Closed outlines around 0,0 in page units (a page is 350 units wide, so one unit is about one CSS pixel on a phone).

export type Point = readonly [number, number]
const TAU = Math.PI * 2

function roundPolygon(points: readonly Point[], radius: number | readonly number[]): Point[] {
  const out: Point[] = []
  const n = points.length
  points.forEach((p, i) => {
    const a = points[(i + n - 1) % n], b = points[(i + 1) % n]
    const wanted = typeof radius === 'number' ? radius : radius[i]
    const v1 = [a[0] - p[0], a[1] - p[1]], v2 = [b[0] - p[0], b[1] - p[1]]
    const l1 = Math.hypot(v1[0], v1[1]), l2 = Math.hypot(v2[0], v2[1])
    const angle = Math.acos((v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2))
    const cut = Math.min(wanted / Math.tan(angle / 2), l1 * 0.49, l2 * 0.49), real = cut * Math.tan(angle / 2)
    const bisector = [v1[0] / l1 + v2[0] / l2, v1[1] / l1 + v2[1] / l2], length = Math.hypot(bisector[0], bisector[1]), away = real / Math.sin(angle / 2)
    const c = [p[0] + bisector[0] / length * away, p[1] + bisector[1] / length * away]
    const s = [p[0] + v1[0] / l1 * cut, p[1] + v1[1] / l1 * cut], e = [p[0] + v2[0] / l2 * cut, p[1] + v2[1] / l2 * cut]
    const from = Math.atan2(s[1] - c[1], s[0] - c[0])
    let sweep = Math.atan2(e[1] - c[1], e[0] - c[0]) - from
    while (sweep > Math.PI) sweep -= TAU
    while (sweep < -Math.PI) sweep += TAU
    for (let k = 0; k <= 10; k++) { const t = from + sweep * k / 10; out.push([c[0] + Math.cos(t) * real, c[1] + Math.sin(t) * real]) }
  })
  return out
}

const ellipse = (rx: number, ry: number): Point[] => Array.from({ length: 96 }, (_, i) => [Math.cos(i / 96 * TAU) * rx, Math.sin(i / 96 * TAU) * ry] as const)

function bezier(p0: Point, p1: Point, p2: Point, p3: Point, n = 18): Point[] {
  return Array.from({ length: n }, (_, i) => {
    const t = i / n, u = 1 - t
    const at = (k: 0 | 1) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]
    return [at(0), at(1)] as const
  })
}

function ticketOutline(): Point[] {
  const points: Point[] = [], w = 82, h = 50, x = 42, r = 9
  const arc = (cx: number, cy: number, from: number, to: number, radius: number) => {
    for (let i = 0; i <= 10; i++) { const a = from + (to - from) * i / 10; points.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]) }
  }
  arc(-w + 7, -h + 7, Math.PI, Math.PI * 1.5, 7); arc(x, -h, Math.PI, 0, r); arc(w - 7, -h + 7, -Math.PI / 2, 0, 7)
  arc(w - 7, h - 7, 0, Math.PI / 2, 7); arc(x, h, 0, -Math.PI, r); arc(-w + 7, h - 7, Math.PI / 2, Math.PI, 7)
  return points
}

export const STAMP_OUTLINES: Record<StampShape, readonly Point[]> = {
  circle: ellipse(80, 80),
  oval: ellipse(81, 59),
  rect: roundPolygon([[-79, -54], [79, -54], [79, 54], [-79, 54]], 11),
  hexagon: roundPolygon([[-48, -73], [48, -73], [86, 0], [48, 73], [-48, 73], [-86, 0]], 7),
  octagon: roundPolygon([[-33, -78], [33, -78], [78, -33], [78, 33], [33, 78], [-33, 78], [-78, 33], [-78, -33]], 6),
  triangle: roundPolygon([[0, -86], [88, 68], [-88, 68]], 13),
  pick: roundPolygon([[-96, -74], [96, -74], [0, 106]], [36, 36, 26]),
  arch: [
    ...ellipse(66, 66).filter((p) => p[1] <= 0.01).sort((a, b) => a[0] - b[0]).map(([x, y]) => [x, y - 14] as const),
    ...roundPolygon([[66, 40], [66, 80], [-66, 80], [-66, 40]], [1, 7, 7, 1]).slice(11, 33),
  ],
  shield: [
    ...bezier([-70, 8], [-70, 46], [-34, 70], [0, 86]), ...bezier([0, 86], [34, 70], [70, 46], [70, 8]),
    ...roundPolygon([[70, 0], [70, -76], [-70, -76], [-70, 0]], [1, 9, 9, 1]).slice(11, 33),
  ],
  ticket: ticketOutline(),
}

/** An outline moved inward by `distance` along its normals (outward when negative). */
export function insetOutline(outline: readonly Point[], distance: number): readonly Point[] {
  if (!distance) return outline
  const n = outline.length
  let area = 0
  outline.forEach((p, i) => { const q = outline[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1] })
  const side = area > 0 ? 1 : -1
  return outline.map((p, i) => {
    const a = outline[(i + n - 1) % n], b = outline[(i + 1) % n], tx = b[0] - a[0], ty = b[1] - a[1], length = Math.hypot(tx, ty) || 1
    return [p[0] - ty / length * distance * side, p[1] + tx / length * distance * side] as const
  })
}

export const outlinePath = (outline: readonly Point[]) => 'M' + outline.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L') + 'Z'
