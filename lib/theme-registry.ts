export const appearanceModes = ['light', 'dark', 'system'] as const
export const appearanceStorageKey = 'show-tracker-theme'
export const themeStorageKey = 'show-tracker-color-theme'
export const uiKitPreferenceSuffix = ':ui-kit'
export type AppearanceMode = typeof appearanceModes[number]
type Appearance = Exclude<AppearanceMode, 'system'>

/*
 * Every palette is sRGB hex (the picker previews and the contrast test read them directly). Each light and dark
 * set must keep foreground, muted and primary at 4.5:1 on background, surface, raised and selected, primary at
 * 4.5:1 on a 12% primary wash, and on-primary at 4.5:1 on primary-fill and primary-hover
 * (tests/community/member-routes.test.mjs). Sources and every deviation from a source palette: docs/v2/DESIGN.md, MAINT-08.1.
 *
 * Two accent roles:
 * - primary: the accessible accent for text, links, focus rings, borders, tints and graphical marks.
 * - primary-fill: solid accent fills that carry on-primary text or icons (primary buttons, the primary badge,
 *   pills, switch track). primary-hover is the hover state of that fill. A theme that omits primary-fill fills
 *   with primary, so the role only differs where a palette needs a fill that is too dark to read as text.
 */
type PaletteSource = {
  background: string
  surface: string
  raised: string
  selected: string
  border: string
  foreground: string
  muted: string
  subtle: string
  primary: string
  'primary-hover': string
  'on-primary': string
  success: string
  warning: string
  declined: string
  danger: string
  'primary-fill'?: string
  /** Destructive button fill and its text; they default to `danger` and `background`. Set both where a solid
      danger button would look like the primary one. */
  'danger-fill'?: string
  'on-danger'?: string
  /** Label of a selected or current item (navigation, segments, tabs, chips, toggles); defaults to `foreground`. */
  'selected-foreground'?: string
}
export type Palette = Required<PaletteSource>
type Theme = { label: string; experimental?: true } & Record<Appearance, PaletteSource>

const statusLight = { success: '#146c3e', warning: '#7a5600', danger: '#9f1239' }
const statusDark = { success: '#7fd6a8', warning: '#e8c074', danger: '#fda4af' }

export const themeRegistry = {
  monochrome: {
    label: 'Monochrome',
    light: {
      background: '#ffffff',
      surface: '#f6f6f6',
      raised: '#ededed',
      selected: '#e3e3e3',
      border: '#c6c6c6',
      foreground: '#141414',
      muted: '#3d3d3d',
      subtle: '#5c5c5c',
      primary: '#1f1f1f',
      'primary-hover': '#3a3a3a',
      'on-primary': '#ffffff',
      ...statusLight,
      declined: '#3d3d3d',
    },
    dark: {
      background: '#151515',
      surface: '#1e1e1e',
      raised: '#282828',
      selected: '#323232',
      border: '#424242',
      foreground: '#f2f2f2',
      muted: '#b8b8b8',
      subtle: '#a3a3a3',
      primary: '#ececec',
      'primary-hover': '#ffffff',
      'on-primary': '#141414',
      ...statusDark,
      declined: '#b8b8b8',
    },
  },
  blacklight: {
    label: 'Blacklight',
    light: {
      background: '#ffffff',
      surface: '#f5f6f7',
      raised: '#ecedef',
      selected: '#e2e4e7',
      border: '#c8cacf',
      foreground: '#050506',
      muted: '#43454b',
      subtle: '#5f6168',
      primary: '#0d6882',
      'primary-hover': '#0a566c',
      'on-primary': '#ffffff',
      ...statusLight,
      declined: '#43454b',
    },
    // The page is pure black; cards, navigation and dialogs sit on slightly raised near-black surfaces.
    dark: {
      background: '#000000',
      surface: '#0b0b0d',
      raised: '#141417',
      selected: '#1c1c20',
      border: '#2c2c32',
      foreground: '#f5f5f7',
      muted: '#b8b8bf',
      subtle: '#8f8f97',
      primary: '#22d3ee',
      'primary-hover': '#67e8f9',
      'on-primary': '#04222a',
      success: '#4ade80',
      warning: '#e8c074',
      danger: '#fda4af',
      declined: '#b8b8bf',
    },
  },
  // Light: the owner-supplied DaisyUI Lemonade OKLCH values, converted to sRGB (out-of-gamut values clipped as a
  // browser does). base-100/200/300 and base-content are unchanged. Primary keeps its hue but is darkened
  // (oklch 45.5% 0.13 134.6) because the original reads 3.72:1 as text. Dark is a custom companion palette.
  lemonade: {
    label: 'Lemonade',
    light: {
      background: '#f8fdef',
      surface: '#edf3e5',
      raised: '#e1e6d9',
      selected: '#f6edb3',
      border: '#cbcfc3',
      foreground: '#151614',
      muted: '#454a3e',
      subtle: '#53574b',
      primary: '#346503',
      'primary-hover': '#295300',
      'on-primary': '#f8fdef',
      success: '#0e653f',
      warning: '#635903',
      danger: '#a22626',
      declined: '#454a3e',
    },
    // Owner revision: neutral charcoal surfaces; lime and yellow-green stay accents. selected and subtle are
    // derived neutrals (the owner supplied no hover surface or third text level).
    dark: {
      background: '#121212',
      surface: '#1c1c1c',
      raised: '#262626',
      selected: '#303030',
      border: '#353535',
      foreground: '#f5f5f5',
      muted: '#a3a3a3',
      subtle: '#999999',
      primary: '#a3e635',
      'primary-hover': '#c4d65c',
      'on-primary': '#17210b',
      ...statusDark,
      declined: '#a3a3a3',
    },
  },
  // Owner-supplied OKLCH palette (MAINT-08.1 revision), converted to sRGB; the shared success and warning are kept.
  // Deviations, all for contrast: light and dark muted-foreground, dark on-primary (the supplied dark text reads
  // 2.20:1 on the deep red), and the dark primary, a lighter red for text, links and focus while the supplied deep
  // red stays the fill. Hovers are derived because none were supplied. Not mapped: ring, input, popover,
  // secondary, charts and sidebar (the app derives them from these roles) and destructive-foreground (the shared
  // destructive button uses the background colour, 6.12:1 in Dark).
  crimson: {
    label: 'Crimson',
    light: {
      background: '#ffffff', // background oklch(1 0 0)
      surface: '#ffffff', // card
      raised: '#f5f5f5', // muted, secondary oklch(0.9702 0 0)
      selected: '#f5f5f5', // accent oklch(0.9702 0 0)
      border: '#d4d4d4', // supplied: oklch(0.9219 0 0), #e5e5e5; stronger since V2.2.7, because cards have the colour of the page
      foreground: '#19191a', // foreground oklch(0.2138 0.0019 286.2347)
      muted: '#707070', // muted-foreground oklch(0.5555 0 0) -> 0.5455: 4.35:1 on muted
      subtle: '#707070',
      primary: '#a6000b', // owner revision: red accent in place of the supplied near-black primary
      'primary-hover': '#8b0007', // derived, oklch(0.40 0.1636 27.6632)
      'on-primary': '#fafafa', // primary-foreground oklch(0.9851 0 0)
      ...statusLight,
      danger: '#cf001c', // destructive oklch(0.5379 0.2186 25.9751)
      'danger-fill': '#fde8e8', // tonal destructive button: solid danger reads 1.40:1 against the red primary
      'on-danger': '#cf001c',
      'selected-foreground': '#a6000b', // red labels on selected and current items
      declined: '#666666', // darker than muted: the selected Not Going button tints itself (3.93:1 with #707070)
    },
    dark: {
      background: '#19191a', // background oklch(0.2138 0.0019 286.2347)
      surface: '#19191a', // card
      raised: '#262626', // muted, popover oklch(0.2686 0 0)
      selected: '#404040', // accent oklch(0.3715 0 0)
      border: '#404041', // supplied: oklch(0.2768 0 0), #282828; stronger since V2.2.7, for the same reason
      foreground: '#fafafa', // foreground oklch(0.9851 0 0)
      muted: '#acacac', // muted-foreground oklch(0.709 0 0) -> 0.744: 4.01:1 on accent
      subtle: '#acacac',
      primary: '#fd8c7f', // derived accent red oklch(0.76 0.14 27.6632): the supplied primary reads 2.20:1 as text
      'primary-fill': '#a6000b', // primary oklch(0.4559 0.1862 27.6632), unchanged
      'primary-hover': '#b61e1c', // derived, oklch(0.50 0.1862 27.6632)
      'on-primary': '#fafafa', // supplied light foreground oklch(0.9851 0 0), 7.66:1 on the fill
      ...statusDark,
      danger: '#ff686a', // destructive oklch(0.7036 0.1881 22.1462) -> 0.7116: 4.46:1 on its own tint over muted
      declined: '#acacac',
    },
  },
  // Opaque palette for the material in app/themes/prism.css, which adds translucency only where the
  // browser supports backdrop filtering and the member has not asked for reduced transparency.
  prism: {
    label: 'Prism',
    experimental: true,
    light: {
      background: '#eef1f7',
      surface: '#ffffff',
      raised: '#f1f3f9',
      selected: '#e3e7f1',
      border: '#c8cedb',
      foreground: '#0f1222',
      muted: '#424760',
      subtle: '#575c78',
      primary: '#4f46e5',
      'primary-hover': '#4338ca',
      'on-primary': '#ffffff',
      ...statusLight,
      declined: '#424760',
    },
    dark: {
      background: '#0a0b12',
      surface: '#151724',
      raised: '#1c1f2e',
      selected: '#252939',
      border: '#363c55',
      foreground: '#eef0fa',
      muted: '#b4b8cf',
      subtle: '#9ca1bd',
      primary: '#a5b4fc',
      'primary-hover': '#c7d2fe',
      'on-primary': '#1e1b4b',
      ...statusDark,
      declined: '#b4b8cf',
    },
  },
} satisfies Record<string, Theme>

export type ThemeId = keyof typeof themeRegistry
// Provisional (MAINT-08.1): Afterglow, the former default, is retired. The owner confirms the default.
export const defaultThemeId: ThemeId = 'monochrome'

/**
 * Retired theme ids still stored on some profiles. They are read as their replacement, so the member's
 * appearance mode is untouched and nothing is written until they choose again. New writes reject them.
 */
export const retiredThemeIds: Readonly<Record<string, ThemeId>> = {
  afterglow: defaultThemeId,
  marquee: 'crimson',
  'liquid-glass': 'prism', // renamed: Prism was called Liquid Glass during MAINT-08.1
}

/** The complete palette for a theme and appearance, with every optional role resolved. */
export function resolvePalette(id: ThemeId, appearance: Appearance): Palette {
  const source: PaletteSource = themeRegistry[id][appearance]
  return {
    ...source,
    'primary-fill': source['primary-fill'] ?? source.primary,
    'danger-fill': source['danger-fill'] ?? source.danger,
    'on-danger': source['on-danger'] ?? source.background,
    'selected-foreground': source['selected-foreground'] ?? source.foreground,
  }
}

/** The part of `top` laid over `base`, 0 to 1. Both and the answer are sRGB hex. */
function mixHex(base: string, top: string, part: number): string {
  const channel = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16)
  return `#${[1, 3, 5].map((at) => Math.round(channel(base, at) * (1 - part) + channel(top, at) * part).toString(16).padStart(2, '0')).join('')}`
}

/**
 * The height of show cards and of tour and festival cards (app/shows/shows.css). Light raises a card with a small soft shadow; dark
 * raises it with a lighter surface and a fine light upper edge, because a shadow does not show there. An opened group is a quiet tray
 * and the shows in it stand out by their tone alone, so no shadow lies within a shadow. Crimson's card has the colour of its page
 * (DEC-169), so its dark steps are larger; Lemonade's red answer is readable up to a lower track only, so its steps are smaller. `inset` is what lies in a card (the answer's track), kept lighter than the card itself.
 */
export function showCardTones(id: ThemeId, appearance: Appearance) {
  const palette = resolvePalette(id, appearance)
  if (appearance === 'light') {
    return {
      rest: palette.surface, open: palette.surface, tray: palette.raised, inset: palette.raised,
      edge: mixHex(palette.border, palette.background, 0.28), 'open-edge': mixHex(palette.border, palette.background, 0.15),
      shadow: '0 1px 2px rgb(0 0 0 / .07),0 2px 6px -2px rgb(0 0 0 / .1)',
      'open-shadow': '0 1px 2px rgb(0 0 0 / .08),0 10px 24px -10px rgb(0 0 0 / .24)',
    }
  }
  const lift = (color: string, part: number) => mixHex(color, palette.foreground, part)
  const usual = { rest: 0.025, open: 0.055, inset: 0.05, edge: 0.06, openEdge: 0.14 }
  const own = id === 'crimson' ? { ...usual, rest: 0.045, open: 0.075, edge: 0, openEdge: 0.055 } : id === 'lemonade' ? { ...usual, open: 0.042, inset: 0.022 } : usual
  return {
    rest: lift(palette.surface, own.rest), open: lift(palette.surface, own.open), tray: mixHex(palette.background, '#000000', 0.22), inset: lift(palette.raised, own.inset),
    edge: lift(palette.border, own.edge), 'open-edge': lift(palette.border, own.openEdge),
    shadow: 'inset 0 1px 0 rgb(255 255 255 / .045)', 'open-shadow': 'inset 0 1px 0 rgb(255 255 255 / .06)',
  }
}

/**
 * The surface, edge and shadow of every form field (components/ui/input.tsx), so that a field stands apart from what it lies on (V2.2.5).
 * Light: the colour of the page with a defined edge and a trace of shadow. Dark: a step lighter than a card or dialog, because a shadow does
 * not show there. Focus, a marked mistake and a disabled field keep their own signs.
 */
export function fieldTones(id: ThemeId, appearance: Appearance) {
  const { background, surface: under, foreground } = resolvePalette(id, appearance)
  return appearance === 'light'
    ? { surface: background, edge: mixHex(under, foreground, 0.26), shadow: '0 1px 2px rgb(0 0 0 / .07)' }
    : { surface: mixHex(under, foreground, 0.08), edge: mixHex(under, foreground, 0.24), shadow: '0 0 #0000' }
}

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && Object.hasOwn(themeRegistry, value)
}

export function isExperimentalTheme(id: ThemeId) {
  const theme: Theme = themeRegistry[id]
  return theme.experimental === true
}

/** A current theme id, or the replacement of a retired one; null for anything else. */
function resolveThemeId(value: unknown): ThemeId | null {
  if (isThemeId(value)) return value
  return typeof value === 'string' && Object.hasOwn(retiredThemeIds, value) ? retiredThemeIds[value] : null
}

export function isAppearanceMode(value: unknown): value is AppearanceMode {
  return appearanceModes.some((mode) => mode === value)
}

export type ThemePreferences = { theme_id: ThemeId | null; appearance_mode: AppearanceMode }

export function normalizeThemePreferences(value: { theme_id?: unknown; appearance_mode?: unknown }): ThemePreferences {
  return {
    theme_id: resolveThemeId(value.theme_id),
    appearance_mode: isAppearanceMode(value.appearance_mode) ? value.appearance_mode : 'system',
  }
}

/**
 * Palettes keyed on two attributes of <html>, `data-color-theme` and `data-appearance`, both rendered by the
 * server (app/layout.tsx), so the first paint already has the right colours. Light is the base rule. Dark is an
 * explicit attribute value or, for "system", a `prefers-color-scheme` media query that the browser resolves
 * before it paints (no script, no hidden body). `color-scheme` follows so the canvas, form controls and
 * scrollbars match.
 */
export function themeStyleSheet() {
  return (Object.keys(themeRegistry) as ThemeId[]).flatMap((id) => {
    const base = `html[data-color-theme="${id}"]`
    const rule = (selector: string, appearance: Appearance) =>
      `${selector}{color-scheme:${appearance};${paletteDeclarations(resolvePalette(id, appearance))};${toneDeclarations('show-card', showCardTones(id, appearance))};${toneDeclarations('field', fieldTones(id, appearance))}}`
    return [
      rule(base, 'light'),
      rule(`${base}[data-appearance="dark"]`, 'dark'),
      `@media (prefers-color-scheme:dark){${rule(`${base}[data-appearance="system"]`, 'dark')}}`,
    ]
  }).join('\n')
}

function toneDeclarations(prefix: string, tones: Record<string, string>) {
  return Object.entries(tones).map(([name, value]) => `--${prefix}-${name}:${value}`).join(';')
}

function paletteDeclarations(palette: Palette) {
  return Object.entries(palette).map(([name, color]) => `--palette-${name}:${color}`).join(';')
}

// --- Account appearance cache cookie -------------------------------------------------------------------
// A first-party, HttpOnly, per-device cookie that lets the server render the signed-in member's appearance.
// It is keyed by the account's user id: the proxy rewrites it whenever the id differs from the session's and
// removes it when there is no session, so one member's preferences are never applied to another (SEC-022).
// The profile row stays the source of truth. Format: v1:<user id>:<theme id, or "-" when unset>:<mode>.

export const appearanceCookieName = 'show-tracker-appearance'
const cookieUserId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const defaultThemePreferences: ThemePreferences = { theme_id: null, appearance_mode: 'system' }

export function serializeAppearanceCookie(userId: string, preferences: ThemePreferences) {
  return `v1:${userId}:${preferences.theme_id ?? '-'}:${preferences.appearance_mode}`
}

/** Strict parse. Anything malformed, unknown or from another format version is rejected (null). */
export function parseAppearanceCookie(value: string | undefined | null): { userId: string; preferences: ThemePreferences } | null {
  const parts = value?.split(':')
  if (!parts || parts.length !== 4 || parts[0] !== 'v1') return null
  const [, userId, theme, mode] = parts
  if (!cookieUserId.test(userId) || !isAppearanceMode(mode)) return null
  const themeId = theme === '-' ? null : resolveThemeId(theme)
  if (theme !== '-' && !themeId) return null
  return { userId, preferences: { theme_id: themeId, appearance_mode: mode } }
}

export function appearanceCookie(userId: string, preferences: ThemePreferences) {
  return {
    name: appearanceCookieName,
    value: serializeAppearanceCookie(userId, preferences),
    options: {
      path: '/',
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: process.env.NODE_ENV === 'production',
      maxAge: 60 * 60 * 24 * 365,
    },
  }
}
