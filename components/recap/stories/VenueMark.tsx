// Venue fallback for the top-venue story (FC-048, QA-007): when a venue has no picture, a branded mark replaces the
// plain pin. An abstract street plan (not a real map: no coordinates, no map service, no network) is laid out from the
// venue's name, so each venue keeps the same distinct mark year after year; a pin with rings marks the centre. Colours
// come from the story palette (story.css), so annual palettes and the all-time treatment carry through.

/** A small deterministic hash (FNV-1a) of the name; the same name always gives the same plan. */
function seed(name: string) {
  let hash = 0x811c9dc5
  for (const char of name.trim().toLowerCase()) {
    hash ^= char.codePointAt(0) ?? 0
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** Mulberry32: a tiny seeded sequence in [0, 1). */
function sequence(start: number) {
  let state = start
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const round = (value: number) => Math.round(value * 10) / 10

export interface VenuePlan {
  /** Main streets: straight lines across the tile (viewBox 0 0 100 100). */
  avenues: { x1: number; y1: number; x2: number; y2: number }[]
  /** Side streets: shorter, thinner. */
  streets: { x1: number; y1: number; x2: number; y2: number }[]
  /** One curved path (a river or a ring road). */
  curve: string
}

/** A line through (cx, cy) at the given angle, long enough to cross the whole tile. */
function across(cx: number, cy: number, angle: number, half = 80) {
  const dx = Math.cos(angle) * half
  const dy = Math.sin(angle) * half
  return { x1: round(cx - dx), y1: round(cy - dy), x2: round(cx + dx), y2: round(cy + dy) }
}

/** The plan for a venue's name: two crossing grids at the name's own angle, and one curve. */
export function venuePlan(name: string): VenuePlan {
  const next = sequence(seed(name))
  const tilt = (next() - 0.5) * (Math.PI / 3)
  const avenues = [
    across(50 + (next() - 0.5) * 16, 50 + (next() - 0.5) * 16, tilt),
    across(50 + (next() - 0.5) * 16, 50 + (next() - 0.5) * 16, tilt + Math.PI / 2 + (next() - 0.5) * 0.5),
  ]
  const streets = []
  for (let index = 0; index < 6; index += 1) {
    const offset = (index % 3 - 1) * 26 + (next() - 0.5) * 8
    const angle = index < 3 ? tilt : tilt + Math.PI / 2
    const normal = angle + Math.PI / 2
    streets.push(across(50 + Math.cos(normal) * offset, 50 + Math.sin(normal) * offset, angle))
  }
  const from = 10 + next() * 30
  const to = 60 + next() * 30
  const bend = 20 + next() * 60
  const curve = next() < 0.5
    ? `M -5 ${round(from)} C 30 ${round(bend)}, 70 ${round(100 - bend)}, 105 ${round(to)}`
    : `M ${round(from)} -5 C ${round(bend)} 30, ${round(100 - bend)} 70, ${round(to)} 105`
  return { avenues, streets, curve }
}

export function VenueMark({ name }: { name: string }) {
  const plan = venuePlan(name)
  return (
    <svg className="story-venue-mark" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <g className="story-venue-streets">
        {plan.streets.map((line, index) => <line key={index} {...line} />)}
      </g>
      <path className="story-venue-curve" d={plan.curve} />
      <g className="story-venue-avenues">
        {plan.avenues.map((line, index) => <line key={index} {...line} />)}
      </g>
      <g className="story-venue-rings">
        <circle cx="50" cy="50" r="31" />
        <circle cx="50" cy="50" r="20" />
      </g>
      <g className="story-venue-pin" transform="translate(50 47)">
        <path d="M0 13 C -7 4, -10 -1, -10 -5 A 10 10 0 0 1 10 -5 C 10 -1, 7 4, 0 13 Z" />
        <circle cx="0" cy="-5" r="3.6" />
      </g>
    </svg>
  )
}
