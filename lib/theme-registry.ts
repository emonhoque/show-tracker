export const appearanceModes = ['light', 'dark', 'system'] as const
export const appearanceStorageKey = 'show-tracker-theme'
export const themeStorageKey = 'show-tracker-color-theme'
export const uiKitPreferenceSuffix = ':ui-kit'
export type AppearanceMode = typeof appearanceModes[number]
type Appearance = Exclude<AppearanceMode, 'system'>

// Concept 5 is the source for the Afterglow surfaces, typography, and accent.
const afterglowLight = {
  background: '#fcf8fe',
  surface: '#f6f2f8',
  raised: '#f0edf3',
  selected: '#eae7ed',
  border: '#ccc3d8',
  foreground: '#1b1b1f',
  muted: '#4a4455',
  subtle: '#6b6478',
  primary: '#630ed4',
  'primary-hover': '#7c3aed',
  'on-primary': '#ffffff',
  success: '#146c3e',
  warning: '#7a5600',
  declined: '#4a4455',
  danger: '#9f1239',
}

type Palette = Record<keyof typeof afterglowLight, string>
type Theme = { label: string } & Record<Appearance, Palette>

export const themeRegistry = {
  afterglow: {
    label: 'Afterglow',
    light: afterglowLight,
    dark: {
      background: '#121214',
      surface: '#1a1a1e',
      raised: '#212126',
      selected: '#2a2a30',
      border: '#33333a',
      foreground: '#ededf0',
      muted: '#9a9aa3',
      subtle: '#86868f',
      primary: '#a989ff',
      'primary-hover': '#c3aeff',
      'on-primary': '#1a1024',
      success: '#7fd6a8',
      warning: '#e8c074',
      declined: '#9a9aa3',
      danger: '#fda4af',
    },
  },
  monochrome: {
    label: 'Monochrome',
    light: {
      background: '#ffffff',
      surface: '#fafafa',
      raised: '#f5f5f5',
      selected: '#eaeaea',
      border: '#cccccc',
      foreground: '#171717',
      muted: '#424242',
      subtle: '#606060',
      primary: '#262626',
      'primary-hover': '#404040',
      'on-primary': '#ffffff',
      success: '#146c3e',
      warning: '#7a5600',
      declined: '#424242',
      danger: '#9f1239',
    },
    dark: {
      background: '#141414',
      surface: '#1b1b1b',
      raised: '#222222',
      selected: '#2b2b2b',
      border: '#373737',
      foreground: '#f0f0f0',
      muted: '#b3b3b3',
      subtle: '#a0a0a0',
      primary: '#e6e6e6',
      'primary-hover': '#ffffff',
      'on-primary': '#171717',
      success: '#7fd6a8',
      warning: '#e8c074',
      declined: '#b3b3b3',
      danger: '#fda4af',
    },
  },
  blacklight: {
    label: 'Blacklight',
    light: {
      background: '#fdfdfd',
      surface: '#f5f5f6',
      raised: '#ececed',
      selected: '#e2e2e4',
      border: '#c9c9cc',
      foreground: '#0a0a0c',
      muted: '#45454a',
      subtle: '#65656b',
      primary: '#0d6882',
      'primary-hover': '#0a566c',
      'on-primary': '#ffffff',
      success: '#146c3e',
      warning: '#7a5600',
      declined: '#45454a',
      danger: '#9f1239',
    },
    dark: {
      background: '#050505',
      surface: '#0d0d0f',
      raised: '#151517',
      selected: '#1d1d20',
      border: '#2d2d30',
      foreground: '#f5f5f7',
      muted: '#b8b8bd',
      subtle: '#8f8f96',
      primary: '#22d3ee',
      'primary-hover': '#67e8f9',
      'on-primary': '#04222a',
      success: '#4ade80',
      warning: '#e8c074',
      declined: '#b8b8bd',
      danger: '#fda4af',
    },
  },
  marquee: {
    label: 'Marquee',
    light: {
      background: '#fdf6ec',
      surface: '#f7ecdb',
      raised: '#f1e3cc',
      selected: '#e9d7b8',
      border: '#d8c09c',
      foreground: '#2b1d0e',
      muted: '#6b5635',
      subtle: '#75603f',
      primary: '#944407',
      'primary-hover': '#7a360a',
      'on-primary': '#fffaf0',
      success: '#146c3e',
      warning: '#7a5600',
      declined: '#6b5635',
      danger: '#9f1239',
    },
    dark: {
      background: '#1c130a',
      surface: '#241a0e',
      raised: '#2d2212',
      selected: '#372a17',
      border: '#4a3a22',
      foreground: '#f8ead2',
      muted: '#cbb48c',
      subtle: '#ab9470',
      primary: '#f7b84f',
      'primary-hover': '#fbd38d',
      'on-primary': '#2b1d0e',
      success: '#7fd6a8',
      warning: '#e8c074',
      declined: '#cbb48c',
      danger: '#fda4af',
    },
  },
} satisfies Record<string, Theme>

export type ThemeId = keyof typeof themeRegistry
export const defaultThemeId: ThemeId = 'afterglow'

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && Object.hasOwn(themeRegistry, value)
}

export function isAppearanceMode(value: unknown): value is AppearanceMode {
  return appearanceModes.some((mode) => mode === value)
}

export type ThemePreferences = { theme_id: ThemeId | null; appearance_mode: AppearanceMode }

export function normalizeThemePreferences(value: { theme_id?: unknown; appearance_mode?: unknown }): ThemePreferences {
  return {
    theme_id: isThemeId(value.theme_id) ? value.theme_id : null,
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
  if (theme !== '-' && !isThemeId(theme)) return null
  return { userId, preferences: { theme_id: theme === '-' ? null : (theme as ThemeId), appearance_mode: mode } }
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
