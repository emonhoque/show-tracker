import { contrastOf, fitRole, parseColor, toHex, type AccentRole, type RGB } from '@/lib/companion/accent'

/*
 * Stage colours of a festival (FT-0174 extension, MIG-145). An administrator may give each stage a colour; every timetable
 * surface then marks that stage's sets, lane and filter with it. Like the festival accent, a stage colour is a source, never painted as
 * it is: it is fitted to the member's own theme (lib/companion/accent.ts, fitRole), so it reads as text and as a fill in all five themes,
 * light and dark. Colour is never the only signal: every surface keeps the stage's name beside it, and a stage with no colour (or a
 * festival with none, or an offline copy from before stage colours) is drawn exactly as it was.
 *
 * Without zod, so the timetable pages can load it (tests/infrastructure/layout-bundle-weight.test.mjs).
 */

export const STAGE_COLORS_MAX = 40
export const STAGE_NAME_MAX = 80
const HEX = /^#[0-9a-f]{6}$/i

/** The administrator's map read leniently: anything that is not a stage name with a #rrggbb colour is left out. */
export function stageColorsOf(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const kept: Record<string, string> = {}
  for (const [stage, colour] of Object.entries(value as Record<string, unknown>)) {
    if (Object.keys(kept).length >= STAGE_COLORS_MAX) break
    const name = stage.trim()
    if (name && name.length <= STAGE_NAME_MAX && typeof colour === 'string' && HEX.test(colour)) kept[name] = colour.toLowerCase()
  }
  return kept
}

/** A stage's colour in one theme: as text, as a solid fill with its ink, and as the quiet surface its sets, label and filter stand on. */
export interface StageRole extends AccentRole { soft: string }
export type FittedStageColors = ReadonlyMap<string, StageRole>

/** How much of the solid colour the surface takes: the strongest of these on which everything written there stays readable. */
const SOFT_STEPS = [0.22, 0.18, 0.14, 0.1, 0.06]
const mix = (base: RGB, colour: RGB, amount: number) => base.map((value, at) => Math.round(value + (colour[at] - value) * amount)) as unknown as RGB

function fitStage(source: RGB, card: RGB, inks: readonly RGB[]): StageRole {
  const role = fitRole(source, card)
  const fill = parseColor(role.fill)!
  const soft = SOFT_STEPS.map((amount) => mix(card, fill, amount)).find((surface) => inks.every((ink) => contrastOf(ink, surface) >= 4.5)) ?? card
  // The name in the stage's colour is read on the surface as well as on the card. The surface lies towards the colour, so what
  // reads on it reads on the card too.
  return { ...role, text: fitRole(parseColor(role.text)!, soft).text, soft: toHex(soft) }
}

/** Each stage's colour fitted to the card colour of the member's theme, and to the text colours (`inks`) that are written on its surface. */
export function fitStageColors(colours: Record<string, string> | null | undefined, card: RGB, inks: readonly RGB[] = []): FittedStageColors {
  const fitted = new Map<string, StageRole>()
  for (const [stage, colour] of Object.entries(stageColorsOf(colours))) {
    const rgb = parseColor(colour)
    if (rgb) fitted.set(stage, fitStage(rgb, card, inks))
  }
  return fitted
}

/** The CSS custom properties a stage's lane, tile or chip sets; none for a stage with no colour, which keeps the page's own look. */
export function stageVariables(fitted: FittedStageColors | null | undefined, stage: string | null | undefined): Record<string, string> | undefined {
  const role = stage ? fitted?.get(stage.trim()) : undefined
  if (!role) return undefined
  return { '--stage': role.text, '--stage-fill': role.fill, '--stage-ink': role.ink, '--stage-soft': role.soft }
}

/**
 * The stages an administrator can colour: every stage of every day, in the order they first appear, then any stage that has a colour
 * but no set any more (so it can be cleared). A schedule item's stage is its free text, exactly as the timetable groups it.
 */
export function colourableStages(days: ReadonlyArray<{ schedule: ReadonlyArray<{ stage?: string | null }> }>, colours: Record<string, string> | null | undefined): string[] {
  const seen = new Set<string>()
  for (const day of days) for (const item of day.schedule) if (item.stage?.trim()) seen.add(item.stage.trim())
  for (const stage of Object.keys(stageColorsOf(colours))) seen.add(stage)
  return [...seen]
}
