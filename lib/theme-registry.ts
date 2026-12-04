import { UI_KIT_ROOT } from '@/lib/supabase/public-paths'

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
      primary: '#0e7490',
      'primary-hover': '#0c6478',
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
      primary: '#b45309',
      'primary-hover': '#92400e',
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

export function themeStyleSheet() {
  return Object.entries(themeRegistry).flatMap(([id, theme]) =>
    (['light', 'dark'] as const).map((appearance) => {
      const selector = `html[data-color-theme="${id}"]${appearance === 'dark' ? '.dark' : ':not(.dark)'}`
      return `${selector}{${paletteDeclarations(theme[appearance])}}`
    }),
  ).join('\n')
}

function paletteDeclarations(palette: Palette) {
  return Object.entries(palette).map(([name, color]) => `--palette-${name}:${color}`).join(';')
}

export function themeBootstrapScript() {
  const palettes = Object.fromEntries(Object.entries(themeRegistry).map(([id, theme]) =>
    [id, { light: paletteDeclarations(theme.light), dark: paletteDeclarations(theme.dark) }],
  ))

  // Use the stylesheet's CSSOM so React still hydrates the exact server markup.
  return `(() => {
    const sheet = document.getElementById("initial-theme-style").sheet;
    const palettes = ${JSON.stringify(palettes)};
    let themeId, appearance;
    try {
      const kitRoot = ${JSON.stringify(UI_KIT_ROOT)};
      const pathname = location.pathname;
      const suffix = pathname === kitRoot || pathname.startsWith(kitRoot + "/") ? ${JSON.stringify(uiKitPreferenceSuffix)} : "";
      themeId = localStorage.getItem(${JSON.stringify(themeStorageKey)} + suffix);
      appearance = localStorage.getItem(${JSON.stringify(appearanceStorageKey)} + suffix);
    } catch {}
    if (!Object.hasOwn(palettes, themeId)) themeId = ${JSON.stringify(defaultThemeId)};
    if (appearance !== "light" && appearance !== "dark") {
      appearance = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    const palette = palettes[themeId][appearance];
    sheet.insertRule("html[data-color-theme]:not(.light, .dark) { color-scheme: " + appearance + "; " + palette + " }", sheet.cssRules.length);
    sheet.insertRule("html:not(.light, .dark) body { visibility: visible }", sheet.cssRules.length);
  })()`
}
