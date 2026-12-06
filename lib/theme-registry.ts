export const appearanceModes = ['light', 'dark', 'system'] as const
export const appearanceStorageKey = 'show-tracker-theme'
export const themeStorageKey = 'show-tracker-color-theme'
export const uiKitPreferenceSuffix = ':ui-kit'
export type AppearanceMode = typeof appearanceModes[number]
type Appearance = Exclude<AppearanceMode, 'system'>

/*
 * Every palette is sRGB hex (the picker previews and the contrast test read them directly). Each light and dark
 * set must keep foreground, muted and primary at 4.5:1 on background, surface, raised and selected, and primary
 * at 4.5:1 on a 12% primary wash (tests/member-routes.test.mjs). Sources and every deviation from a source
 * palette: docs/v2/DESIGN.md, MAINT-08.1.
 */
type Palette = {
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
}
type Theme = { label: string; experimental?: true } & Record<Appearance, Palette>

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
    dark: {
      background: '#11170e',
      surface: '#1d2817',
      raised: '#24301d',
      selected: '#2f3519',
      border: '#36452d',
      foreground: '#edf5e6',
      muted: '#a5b49b',
      subtle: '#95a48b',
      primary: '#a3e635',
      'primary-hover': '#c4d65c',
      'on-primary': '#17210b',
      ...statusDark,
      declined: '#a5b49b',
    },
  },
  // Radix Colors v3.0.0 Red and Sand (MIT, © 2021 Radix), the Radix Themes accentColor="red" grayColor="sand".
  // Every value is an official scale step except the light primary, a blend of Red 11 and Red 12 (oklab, 20%),
  // because no single light step reaches 4.5:1 both under white text and on a primary wash.
  crimson: {
    label: 'Crimson',
    light: {
      background: '#fdfdfc', // sand-1
      surface: '#f9f9f8', // sand-2
      raised: '#f1f0ef', // sand-3
      selected: '#e9e8e6', // sand-4
      border: '#cfceca', // sand-7
      foreground: '#21201c', // sand-12
      muted: '#63635e', // sand-11
      subtle: '#63635e', // sand-11
      primary: '#b8282f', // red-11 + 20% red-12
      'primary-hover': '#ce2c31', // red-11
      'on-primary': '#ffffff',
      ...statusLight,
      danger: '#641723', // red-12
      declined: '#63635e', // sand-11
    },
    dark: {
      background: '#111110', // sand-1
      surface: '#191918', // sand-2
      raised: '#222221', // sand-3
      selected: '#2a2a28', // sand-4
      border: '#494844', // sand-7
      foreground: '#eeeeec', // sand-12
      muted: '#b5b3ad', // sand-11
      subtle: '#b5b3ad', // sand-11
      primary: '#ff9592', // red-11
      'primary-hover': '#ffd1d9', // red-12
      'on-primary': '#191111', // red-1
      ...statusDark,
      danger: '#ffd1d9', // red-12
      declined: '#b5b3ad', // sand-11
    },
  },
  // Opaque palette for the material in app/themes/liquid-glass.css, which adds translucency only where the
  // browser supports backdrop filtering and the member has not asked for reduced transparency.
  'liquid-glass': {
    label: 'Liquid Glass',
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
  return Object.entries(themeRegistry).flatMap(([id, theme]) => {
    const base = `html[data-color-theme="${id}"]`
    const rule = (selector: string, appearance: Appearance) =>
      `${selector}{color-scheme:${appearance};${paletteDeclarations(theme[appearance])}}`
    return [
      rule(base, 'light'),
      rule(`${base}[data-appearance="dark"]`, 'dark'),
      `@media (prefers-color-scheme:dark){${rule(`${base}[data-appearance="system"]`, 'dark')}}`,
    ]
  }).join('\n')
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
