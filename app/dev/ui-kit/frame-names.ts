/** Compositions the UI Kit can render in a fixed-width frame (see ResponsiveFrame). */
export const frameNames = [
  'page-header',
  'shows-toolbar',
  'music-toolbar',
  'profile-nav',
  'settings',
  'merch-toolbar',
  'card-actions',
  'show-cards',
  'series-card',
  'show-calendar',
  'audit-log',
  'dialog-form',
  'dialog-confirm',
  'theme-workshop',
  'introduction',
  'journal',
  'studio',
] as const

export type FrameName = (typeof frameNames)[number]

export function isFrameName(value: string): value is FrameName {
  return (frameNames as readonly string[]).includes(value)
}
