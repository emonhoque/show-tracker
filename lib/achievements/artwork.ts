// ---------------------------------------------------------------------------
// Medal artwork (MAINT-12 §7.2, approved representative sheet). Pure data shared by the medal component and tests.
//
// Construction: a rim (metal tone by tier position for a track, category tone for a standalone achievement), a face
// coloured by category, the achievement's own centre (numeral or symbol) and a prestige ornament: plain, beaded,
// laurel, then rays and a crown star for a track's top tier. A fixed #808080 keyline circles every medal.
//
// Numerals and labels are bundled stroke outlines (STROKE_FONT), never live text: the approved sheet rendered blank
// centres where its font was unavailable, and exported Recap artwork must not depend on fonts at all.
// ---------------------------------------------------------------------------

import { ACTIVE_DEFINITIONS, DEFINITIONS, TRACKS, type AchievementCategory } from '@/lib/achievements/catalogue'

export interface RimTone { rim: string; rimDeep: string; rimLight: string }
export interface FaceTone { face: string; faceDeep: string; ink: string }
export type Prestige = 0 | 1 | 2 | 3

export interface MedalArt {
  rim: RimTone
  face: FaceTone
  prestige: Prestige
  /** Stroked symbol path in the 120 × 120 medal space. */
  glyph?: string
  /** Number drawn with STROKE_FONT, e.g. "250" or "1K". */
  numeral?: string
  /** Short label under the centre (hidden below 64 px), e.g. "SHOWS". */
  sub?: string
}

export const METAL: Readonly<Record<'bronze' | 'silver' | 'gold' | 'plat', RimTone>> = {
  bronze: { rim: '#a8683a', rimDeep: '#5a3013', rimLight: '#efc49a' },
  silver: { rim: '#9aa4b0', rimDeep: '#46505c', rimLight: '#f1f4f7' },
  gold: { rim: '#c9971c', rimDeep: '#6b4b00', rimLight: '#ffe39a' },
  plat: { rim: '#7d8a99', rimDeep: '#2e3946', rimLight: '#e4ebf2' },
}

export const FACE: Readonly<Record<AchievementCategory, FaceTone>> = {
  milestones: { face: '#fdf6e4', faceDeep: '#e2cf9f', ink: '#3b2a06' },
  artists: { face: '#d6c8f7', faceDeep: '#8a70d2', ink: '#1f0f45' },
  exploration: { face: '#b4e8e0', faceDeep: '#4aa598', ink: '#0a3330' },
  festivals: { face: '#fdd2ad', faceDeep: '#e08440', ink: '#45180a' },
  experiences: { face: '#c2cff5', faceDeep: '#5a6fc6', ink: '#0d1638' },
  community: { face: '#fac7d4', faceDeep: '#d76a88', ink: '#47101f' },
  collection: { face: '#cdeac1', faceDeep: '#69aa55', ink: '#13300d' },
}

export const CATEGORY_RIM: Readonly<Record<AchievementCategory, RimTone>> = {
  milestones: { rim: '#8a6a1f', rimDeep: '#3d2c05', rimLight: '#f0d58c' },
  artists: { rim: '#4b3391', rimDeep: '#22134f', rimLight: '#b7a3ee' },
  exploration: { rim: '#14625c', rimDeep: '#06302c', rimLight: '#8fd3c9' },
  festivals: { rim: '#a3461a', rimDeep: '#4f1d06', rimLight: '#f6b07e' },
  experiences: { rim: '#27357a', rimDeep: '#0d1438', rimLight: '#a3b4ec' },
  community: { rim: '#9a2b48', rimDeep: '#4a0c1d', rimLight: '#f2a6ba' },
  collection: { rim: '#2f6b26', rimDeep: '#11300c', rimLight: '#a6d895' },
}

/** Secret treatments: dark face and the gold secret ring (dashed while locked, solid once earned). */
export const SECRET = {
  rim: { rim: '#2c2c33', rimDeep: '#0f0f12', rimLight: '#55555f' } as RimTone,
  earnedRimLight: '#e8c074',
  face: { face: '#3a3a44', faceDeep: '#18181c', ink: '#e8c074' } as FaceTone,
  earnedFace: { face: '#d98fb0', faceDeep: '#4b2a6b', ink: '#e8c074' } as FaceTone,
  ring: '#e8c074',
}

export const KEYLINE = '#808080'

// ---- Symbols (120 × 120 space, centred on 60,58; stroked) ---------------------------------------------------------

export const GLYPHS: Readonly<Record<string, string>> = {
  heart: 'M60 78 C42 66 38 54 45 47 C51 41 57 44 60 50 C63 44 69 41 75 47 C82 54 78 66 60 78 Z',
  hourglass: 'M46 40 H74 M46 80 H74 M49 40 C49 54 59 55 59 60 C59 65 49 66 49 80 M71 40 C71 54 61 55 61 60 C61 65 71 66 71 80 M54 76 H66',
  movedUp: 'M42 80 V72 M53 80 V64 M64 80 V56 M75 80 V48 M43 60 L71 40 M62 39 H72 V49',
  star: 'M60 38 L66 52 L81 53 L69 62 L73 77 L60 69 L47 77 L51 62 L39 53 L54 52 Z',
  mic: 'M53 38 a7 7 0 0 1 14 0 V54 a7 7 0 0 1 -14 0 Z M46 52 C46 62 52 68 60 68 C68 68 74 62 74 52 M60 68 V80 M51 80 H69',
  pin: 'M60 80 C50 68 44 60 44 51 a16 16 0 0 1 32 0 C76 60 70 68 60 80 Z M54 51 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0',
  hopper: 'M42 72 Q52 40 62 58 Q70 72 80 44 M38 72 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M58 58 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0 M76 44 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0',
  compass: 'M60 34 L66 55 L60 76 L54 55 Z M40 55 L60 50 L80 55 L60 60 Z',
  venue: 'M42 80 V52 L60 39 L78 52 V80 Z M54 80 V66 H66 V80 M49 56 H54 M66 56 H71',
  home: 'M40 58 L60 40 L80 58 M45 54 V80 H75 V54 M55 80 V66 H65 V80',
  tent: 'M38 78 L60 42 L82 78 Z M60 42 V33 L70 36 L60 39 M51 78 L60 63 L69 78',
  finisher: 'M37 46 H51 V60 H37 Z M53 46 H67 V60 H53 Z M69 46 H83 V60 H69 Z M40 53 L43 56 L48 50 M56 53 L59 56 L64 50 M72 53 L75 56 L80 50 M40 72 H80',
  road: 'M50 82 L56 38 M70 82 L64 38 M60 80 V73 M60 65 V59 M60 52 V48 M60 42 V40',
  nights: 'M36 44 H56 V72 H36 Z M64 44 H84 V72 H64 Z M36 52 H56 M64 52 H84 M56 60 H64 M44 62 L48 66 L52 58 M72 62 L76 66 L80 58',
  week: 'M36 50 H84 V68 H36 Z M43 50 V68 M50 50 V68 M57 50 V68 M64 50 V68 M71 50 V68 M78 50 V68 M39.5 59 h0.1 M53.5 59 h0.1 M74.5 59 h0.1',
  bolt: 'M64 36 L46 62 H58 L54 84 L74 56 H62 Z',
  flame: 'M60 82 C47 82 42 72 44 63 C46 54 54 50 54 40 C62 45 66 52 65 60 C68 57 69 54 69 51 C75 57 78 64 76 70 C74 77 68 82 60 82 Z',
  moon: 'M70 39 A22 22 0 1 0 80 70 A18 18 0 0 1 70 39 Z M78 38 L79.5 42 L83.5 42 L80.3 44.5 L81.5 48.5 L78 46 L74.5 48.5 L75.7 44.5 L72.5 42 L76.5 42 Z',
  sunrise: 'M38 72 H82 M46 72 a14 14 0 0 1 28 0 M60 44 V50 M44 52 L48 56 M76 52 L72 56 M38 64 H42 M78 64 H82 M48 80 H72',
  tickets: 'M36 42 H62 V64 H36 Z M58 56 H84 V78 H58 Z M43 50 H55 M65 70 H77',
  marathon: 'M38 46 L48 60 L38 74 M54 46 L64 60 L54 74 M70 46 L80 60 L70 74',
  calendar: 'M40 42 H80 V80 H40 Z M40 51 H80 M50 37 V45 M70 37 V45 M48 59 h0.1 M56 59 h0.1 M64 59 h0.1 M72 59 h0.1 M48 67 h0.1 M56 67 h0.1 M64 67 h0.1 M72 67 h0.1 M48 75 h0.1 M56 75 h0.1 M64 75 h0.1 M72 75 h0.1',
  burst: 'M60 58 V38 M60 58 L74 44 M60 58 L80 58 M60 58 L46 44 M60 58 L40 58 M60 58 L72 72 M60 58 L48 72',
  duo: 'M43 47 a7 7 0 1 0 14 0 a7 7 0 1 0 -14 0 M63 47 a7 7 0 1 0 14 0 a7 7 0 1 0 -14 0 M38 74 C40 62 60 60 60 72 C60 60 80 62 82 74',
  crew: 'M54 40 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0 M36 54 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0 M72 54 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0 M43 74 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0 M65 74 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0',
  globe: 'M38 57 a22 22 0 1 0 44 0 a22 22 0 1 0 -44 0 M60 35 C48 45 48 69 60 79 C72 69 72 45 60 35 M41 46 H79 M41 68 H79',
  plane: 'M38 60 L82 40 L68 80 L59 64 Z M59 64 L82 40',
  squad: 'M40 50 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0 M54 44 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0 M68 50 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0 M36 76 C38 64 52 62 54 70 M48 72 C50 58 70 58 72 72 M66 70 C68 62 82 64 84 76',
  butterfly: 'M60 46 V76 M60 54 C52 40 36 38 38 52 C40 62 52 62 60 58 M60 54 C68 40 84 38 82 52 C80 62 68 62 60 58 M60 60 C52 64 44 72 50 77 C55 80 60 72 60 66 M60 60 C68 64 76 72 70 77 C65 80 60 72 60 66 M57 42 L54 37 M63 42 L66 37',
  shirt: 'M44 42 L53 38 Q60 45 67 38 L76 42 L83 52 L75 56 V80 H45 V56 L37 52 Z',
  sign: 'M38 66 C44 44 54 44 50 60 C47 74 58 70 62 56 C65 46 69 64 73 60 C76 57 79 58 83 54 M40 76 H80',
  vinyl: 'M38 59 a22 22 0 1 0 44 0 a22 22 0 1 0 -44 0 M54 59 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0 M46 59 a14 14 0 0 1 14 -14',
  diamond: 'M44 50 L52 40 H68 L76 50 L60 80 Z M44 50 H76 M52 40 L56 50 L60 80 M68 40 L64 50 L60 80',
  scissors: 'M41 70 a7 7 0 1 0 14 0 a7 7 0 1 0 -14 0 M65 70 a7 7 0 1 0 14 0 a7 7 0 1 0 -14 0 M53 65 L72 38 M67 65 L48 38',
  book: 'M60 46 C52 40 44 40 38 42 V74 C44 72 52 72 60 78 C68 72 76 72 82 74 V42 C76 40 68 40 60 46 Z M60 46 V78',
  sparkle: 'M60 36 C62 50 66 54 80 58 C66 62 62 66 60 80 C58 66 54 62 40 58 C54 54 58 50 60 36 Z',
}

// ---- Stroke font: digits, "K", "?" and the label letters, on a 10 × 16 cell ---------------------------------------

export const STROKE_FONT: Readonly<Record<string, { d: string; w: number }>> = {
  '0': { w: 10, d: 'M5 0 C1.4 0 0 3.8 0 8 C0 12.2 1.4 16 5 16 C8.6 16 10 12.2 10 8 C10 3.8 8.6 0 5 0 Z' },
  '1': { w: 7, d: 'M1 3.6 L5.5 0 V16' },
  '2': { w: 10, d: 'M0.6 4 C0.6 1.5 2.6 0 5 0 C7.8 0 9.6 1.8 9.6 4.3 C9.6 7 7.6 8.6 5 10.8 L0 16 H10' },
  '3': { w: 10, d: 'M0.6 2 C1.8 0.6 3.3 0 5 0 C7.8 0 9.5 1.7 9.5 4 C9.5 6.3 7.6 7.6 4.6 7.6 C8 7.6 10 9.2 10 11.8 C10 14.5 7.8 16 5 16 C3 16 1.3 15.3 0 13.8' },
  '4': { w: 10, d: 'M7.4 16 V0 L0 11 H10' },
  '5': { w: 10, d: 'M9.2 0 H1.4 L0.6 7.2 C1.8 6.2 3.3 5.8 5 5.8 C8 5.8 10 7.8 10 10.8 C10 14 7.8 16 4.8 16 C2.8 16 1.2 15.2 0 13.8' },
  '6': { w: 10, d: 'M8.8 1.2 C7.8 0.4 6.6 0 5.3 0 C2 0 0 3.4 0 8.6 C0 13.4 2 16 5 16 C8 16 10 14 10 11 C10 8 8 6.2 5.2 6.2 C2.8 6.2 0.9 7.6 0.2 9.6' },
  '7': { w: 10, d: 'M0 0 H10 L3.5 16' },
  '8': { w: 10, d: 'M5 7.5 C2.3 7.5 0.8 6 0.8 3.8 C0.8 1.5 2.6 0 5 0 C7.4 0 9.2 1.5 9.2 3.8 C9.2 6 7.7 7.5 5 7.5 C2 7.5 0 9.2 0 11.7 C0 14.3 2.2 16 5 16 C7.8 16 10 14.3 10 11.7 C10 9.2 8 7.5 5 7.5 Z' },
  '9': { w: 10, d: 'M9.8 6.4 C9.1 8.4 7.2 9.8 4.8 9.8 C2 9.8 0 8 0 5 C0 2 2 0 5 0 C8 0 10 2.6 10 7.4 C10 12.6 8 16 4.7 16 C3.4 16 2.2 15.6 1.2 14.8' },
  K: { w: 9, d: 'M0 0 V16 M9 0 L0 10 M3.2 6.6 L9 16' },
  '?': { w: 10, d: 'M0.8 4 C0.8 1.6 2.6 0 5 0 C7.6 0 9.4 1.6 9.4 4 C9.4 6.4 7.6 7.4 6.2 8.4 C5.3 9.1 5 9.8 5 11.4 M5 15.4 L5 15.5' },
  A: { w: 10, d: 'M0 16 L5 0 L10 16 M1.8 10.5 H8.2' },
  C: { w: 10, d: 'M9.6 3 C8.7 1.1 7 0 5 0 C1.8 0 0 3.6 0 8 C0 12.4 1.8 16 5 16 C7 16 8.7 14.9 9.6 13' },
  D: { w: 10, d: 'M0 0 V16 H4 C8 16 10 12.6 10 8 C10 3.4 8 0 4 0 Z' },
  E: { w: 9, d: 'M9 0 H0 V16 H9 M0 8 H7.5' },
  H: { w: 10, d: 'M0 0 V16 M10 0 V16 M0 8 H10' },
  I: { w: 2, d: 'M1 0 V16' },
  M: { w: 12, d: 'M0 16 V0 L6 10 L12 0 V16' },
  N: { w: 10, d: 'M0 16 V0 L10 16 V0' },
  O: { w: 11, d: 'M5.5 0 C1.8 0 0 3.6 0 8 C0 12.4 1.8 16 5.5 16 C9.2 16 11 12.4 11 8 C11 3.6 9.2 0 5.5 0 Z' },
  R: { w: 10, d: 'M0 16 V0 H5.6 C8 0 9.6 1.6 9.6 4.2 C9.6 6.8 8 8.4 5.6 8.4 H0 M5 8.4 L10 16' },
  S: { w: 10, d: 'M9.4 2.4 C8.4 0.8 6.8 0 5 0 C2.4 0 0.6 1.4 0.6 3.8 C0.6 9 9.6 6.6 9.6 12 C9.6 14.6 7.6 16 5 16 C2.8 16 1 15.1 0 13.4' },
  T: { w: 10, d: 'M0 0 H10 M5 0 V16' },
  U: { w: 10, d: 'M0 0 V10.5 C0 14 2 16 5 16 C8 16 10 14 10 10.5 V0' },
  V: { w: 10, d: 'M0 0 L5 16 L10 0' },
  W: { w: 13, d: 'M0 0 L3.2 16 L6.5 4 L9.8 16 L13 0' },
  Y: { w: 10, d: 'M0 0 L5 8 L10 0 M5 8 V16' },
  ' ': { w: 5, d: '' },
}

/**
 * A stroke-outline path for `text`, centred on `cx` with its cap height spanning `top` to `top + height`.
 * Unknown characters are skipped. `gap` is the space between characters in font units.
 */
export function strokeText(text: string, cx: number, top: number, height: number, gap = 3): string {
  const scale = height / 16
  const chars = [...text.toUpperCase()].filter((char) => STROKE_FONT[char])
  const width = chars.reduce((sum, char) => sum + STROKE_FONT[char].w, 0) + gap * Math.max(0, chars.length - 1)
  let x = cx - (width * scale) / 2
  const parts: string[] = []
  for (const char of chars) {
    const { d, w } = STROKE_FONT[char]
    if (d) parts.push(transformPath(d, x, top, scale))
    x += (w + gap) * scale
  }
  return parts.join(' ')
}

/** A medal's own centre as one stroked path in its 120 unit box: the mark cut into the empty place that waits for it. */
export function medalMark(key: string): string | null {
  const art = medalArtFor(key)
  if (!art) return null
  if (!art.numeral) return art.glyph ?? null
  const height = [30, 30, 27, 21, 16][Math.min(art.numeral.length, 4)]
  return strokeText(art.numeral, 60, 60 - height / 2, height)
}

/** Scales and translates an absolute-coordinate path made of M, L, H, V, C, Q and Z commands. */
function transformPath(d: string, dx: number, dy: number, scale: number): string {
  const out: string[] = []
  const tokens = d.match(/[MLHVCQZ]|-?\d*\.?\d+/g) ?? []
  let command = ''
  let index = 0
  const fx = (value: number) => +(dx + value * scale).toFixed(2)
  const fy = (value: number) => +(dy + value * scale).toFixed(2)
  for (const token of tokens) {
    if (/[MLHVCQZ]/.test(token)) { command = token; index = 0; out.push(token); continue }
    const value = Number(token)
    if (command === 'H') out.push(String(fx(value)))
    else if (command === 'V') out.push(String(fy(value)))
    else out.push(String(index % 2 === 0 ? fx(value) : fy(value)))
    index++
  }
  return out.join(' ')
}

// ---- Artwork for every active key ---------------------------------------------------------------------------------

/** Rim metal and prestige by tier position: 2-tier tracks silver/gold, 4-tier bronze to platinum, 7-tier in pairs. */
function tierStyle(position: number, length: number): { rim: RimTone; prestige: Prestige } {
  const ladder: Array<[keyof typeof METAL, Prestige]> =
    length <= 2 ? [['silver', 1], ['gold', 2]]
      : length <= 4 ? [['bronze', 0], ['silver', 1], ['gold', 2], ['plat', 3]]
        : [['bronze', 0], ['bronze', 0], ['silver', 1], ['silver', 1], ['gold', 2], ['gold', 2], ['plat', 3]]
  const [metal, prestige] = ladder[Math.min(position - 1, ladder.length - 1)]
  return { rim: METAL[metal], prestige }
}

const compact = (n: number) => (n >= 1000 ? `${n / 1000}K` : String(n))

const CENTRE: Readonly<Record<string, Pick<MedalArt, 'glyph' | 'numeral' | 'sub'>>> = {
  yearly_warrior: { numeral: '12', sub: 'YEAR' },
  artist_devotee: { glyph: GLYPHS.heart },
  artist_fan: { glyph: GLYPHS.star },
  show_tracker_expert: { glyph: GLYPHS.book },
  headliner_collector: { glyph: GLYPHS.mic },
  local_champion: { glyph: GLYPHS.pin },
  then_and_now: { glyph: GLYPHS.hourglass },
  moved_up: { glyph: GLYPHS.movedUp },
  venue_regular: { glyph: GLYPHS.venue },
  city_hopper: { glyph: GLYPHS.hopper },
  home_turf: { glyph: GLYPHS.home },
  festival_debut: { glyph: GLYPHS.tent },
  festival_finisher: { glyph: GLYPHS.finisher },
  on_the_road: { glyph: GLYPHS.road },
  back_to_back_v2: { glyph: GLYPHS.nights },
  three_in_a_week_v2: { glyph: GLYPHS.week },
  weekend_warrior: { glyph: GLYPHS.bolt },
  monthly_streak_3: { glyph: GLYPHS.flame },
  night_owl: { glyph: GLYPHS.moon },
  early_bird_v2: { glyph: GLYPHS.sunrise },
  doubleheader: { glyph: GLYPHS.tickets },
  marathon: { glyph: GLYPHS.marathon },
  twelve_months: { glyph: GLYPHS.calendar },
  new_years_eve: { glyph: GLYPHS.burst, sub: 'DEC 31' },
  the_crew: { glyph: GLYPHS.crew },
  solo_adventurer: { glyph: GLYPHS.plane },
  squad_goals: { glyph: GLYPHS.squad },
  social_butterfly: { glyph: GLYPHS.butterfly },
  merch_limited: { glyph: GLYPHS.diamond },
  merch_custom: { glyph: GLYPHS.scissors },
}

const TRACK_CENTRE: Readonly<Record<string, (threshold: number, tier: number) => Pick<MedalArt, 'glyph' | 'numeral' | 'sub'>>> = {
  show_attendance: (n) => ({ numeral: compact(n), sub: n === 1 ? 'SHOW' : 'SHOWS' }),
  artist_discovery: (n) => ({ numeral: compact(n), sub: 'ARTISTS' }),
  venue_exploration: (n) => ({ numeral: compact(n), sub: 'VENUES' }),
  new_territory: (n) => ({ glyph: GLYPHS.compass, sub: String(n) }),
  around_the_world: (n) => ({ glyph: GLYPHS.globe, sub: String(n) }),
  co_attendance: (n) => ({ glyph: GLYPHS.duo, sub: String(n) }),
  merch_collection: (n, tier) => (tier === 1 ? { glyph: GLYPHS.shirt } : { numeral: compact(n), sub: 'ITEMS' }),
  signed_collection: (n, tier) => (tier === 1 ? { glyph: GLYPHS.sign } : { glyph: GLYPHS.sign, sub: String(n) }),
  artist_collection: (n) => ({ glyph: GLYPHS.vinyl, sub: String(n) }),
}

/** Artwork of every active key (64). A superseded key uses its successor's artwork; retired keys have none. */
export const MEDAL_ART: Readonly<Record<string, MedalArt>> = Object.fromEntries(ACTIVE_DEFINITIONS.map((definition) => {
  const face = FACE[definition.category]
  if (definition.tier) {
    const length = TRACKS.find((t) => t.id === definition.tier!.track)!.keys.length
    return [definition.key, { face, ...tierStyle(definition.tier.tier, length), ...TRACK_CENTRE[definition.tier.track](definition.tier.threshold, definition.tier.tier) }]
  }
  return [definition.key, { face, rim: CATEGORY_RIM[definition.category], prestige: 1 as Prestige, ...CENTRE[definition.key] }]
}))

/** The artwork for a stored key, or null for a retired, unknown or secret key. */
export function medalArtFor(key: string): MedalArt | null {
  const definition = DEFINITIONS[key]
  if (!definition) return null
  return MEDAL_ART[definition.status === 'superseded' ? definition.supersededBy! : key] ?? null
}
