'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Check, Monitor, Moon, RotateCcw, Sun, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/form'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { useTheme } from '@/components/ThemeProvider'
import {
  appearanceModes,
  defaultThemeId,
  isAppearanceMode,
  isExperimentalTheme,
  isThemeId,
  resolvePalette,
  themeRegistry,
  type AppearanceMode,
  type ThemeId,
  type ThemePreferences,
} from '@/lib/theme-registry'
import './appearance-picker.css'

const modeMeta: Record<AppearanceMode, { label: string; icon: LucideIcon }> = {
  light: { label: 'Light', icon: Sun },
  dark: { label: 'Dark', icon: Moon },
  system: { label: 'System', icon: Monitor },
}

type ThemeChoice = { value: ThemeId; label: string; isDefault: boolean; experimental: boolean }

/** Saves a choice of theme or mode, for the picker and the Settings Board. */
export function useAppearanceChoice<T extends HTMLElement>() {
  const { accountStatus, savePreferences } = useTheme()
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState<'mode' | 'theme' | null>(null)
  const disabled = saving || accountStatus === 'loading'
  // The groups are disabled while a choice saves, which drops keyboard focus to the page. It goes back to the control
  // in use, so arrow keys keep moving through the choices.
  const rootRef = useRef<T>(null)
  const inUse = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (saving) return
    const control = inUse.current
    inUse.current = null
    if (control && document.activeElement === document.body) control.focus({ preventScroll: true })
  }, [saving])

  async function changePreferences(patch: Partial<ThemePreferences>) {
    inUse.current = rootRef.current?.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null
    setSaving(true)
    setSaveFailed(null)
    if (!(await savePreferences(patch))) setSaveFailed('theme_id' in patch ? 'theme' : 'mode')
    setSaving(false)
  }

  return { rootRef, saving, saveFailed, disabled, changePreferences }
}

export function AppearancePicker({ headingId = 'appearance-heading', description, variant = 'default', icon }: {
  /** Settings passes the category icon so the header matches the other panels. */
  icon?: ReactNode
  headingId?: string
  description?: string
  variant?: 'default' | 'compact'
}) {
  const { theme: resolvedAppearance, preferences, accountStatus } = useTheme()
  const { rootRef, saving, saveFailed, disabled, changePreferences } = useAppearanceChoice<HTMLDivElement>()
  const groupName = useId()

  const choices: ThemeChoice[] = (Object.entries(themeRegistry) as [ThemeId, (typeof themeRegistry)[ThemeId]][]).map(
    ([id, t]): ThemeChoice => ({ value: id, label: t.label, isDefault: id === defaultThemeId, experimental: isExperimentalTheme(id) }),
  )
  const followingDefault = preferences.theme_id === null
  const activeThemeLabel = themeRegistry[preferences.theme_id ?? defaultThemeId].label

  // Beside the choice that went back, where the member is looking; at the end of the page it was below the screen.
  const failure = <FieldError>Could not save your preference. Try again.</FieldError>

  const colorThemes = (
    <fieldset className="appearance-group" disabled={disabled}>
      <legend className="appearance-legend">Color theme</legend>
      {saveFailed === 'theme' && failure}
      <div className="appearance-themes">
        {choices.map((choice) => {
          const palette = resolvePalette(choice.value, resolvedAppearance)
          const selected = preferences.theme_id === choice.value
          return (
            <label key={choice.value} className="theme-option" data-focus-proxy="" data-selected={selected} data-current={followingDefault && choice.isDefault}>
              <input
                type="radio"
                name={`${groupName}-theme`}
                className="appearance-radio"
                value={choice.value}
                checked={selected}
                onChange={() => {
                  if (isThemeId(choice.value)) void changePreferences({ theme_id: choice.value })
                }}
              />
              <span className="theme-preview" aria-hidden="true" style={{ background: palette.background, borderColor: palette.border }}>
                <span className="theme-preview-bar" style={{ background: palette.surface, borderColor: palette.border }}>
                  <i style={{ background: palette.primary }} />
                  <i style={{ background: palette.border }} />
                  <i style={{ background: palette.border }} />
                </span>
                <span className="theme-preview-card" style={{ background: palette.surface, borderColor: palette.border }}>
                  <b style={{ background: palette.foreground }} />
                  <b style={{ background: palette.muted, width: '62%' }} />
                  <span className="theme-preview-row">
                    <em style={{ background: palette['primary-fill'], color: palette['on-primary'] }}>Aa</em>
                    <em style={{ background: palette.selected, color: palette['selected-foreground'] }}>Aa</em>
                  </span>
                </span>
                <span className="theme-preview-swatches">
                  {([palette['primary-fill'], palette.success, palette.warning, palette.danger] as const).map((color, i) => (
                    <i key={i} style={{ background: color }} />
                  ))}
                </span>
              </span>
              <span className="theme-option-label">
                <span>{choice.label}</span>
                {choice.isDefault && <small>App default</small>}
                {choice.experimental && <small className="theme-option-experimental">Experimental</small>}
              </span>
              <span className="theme-option-check" aria-hidden="true"><Check /></span>
            </label>
          )
        })}
      </div>
      <div className="appearance-default-row">
        <p className="appearance-status">
          {followingDefault
            ? `Following the application default (${activeThemeLabel}).`
            : `You chose ${activeThemeLabel}.`}
        </p>
        <Button type="button" variant="outline" disabled={followingDefault || disabled} onClick={() => void changePreferences({ theme_id: null })}>
          <RotateCcw aria-hidden="true" />
          Use default theme
        </Button>
      </div>
    </fieldset>
  )

  const appearanceMode = (
    <fieldset className="appearance-group appearance-mode" disabled={disabled}>
      <legend className="appearance-legend">Appearance mode</legend>
      {saveFailed === 'mode' && failure}
      <SegmentedControl
        label="Appearance mode"
        value={preferences.appearance_mode}
        onValueChange={(mode) => {
          if (isAppearanceMode(mode)) void changePreferences({ appearance_mode: mode })
        }}
        options={appearanceModes.map((mode) => {
          const { label, icon: Icon } = modeMeta[mode]
          return { value: mode, label, icon: <Icon aria-hidden="true" /> }
        })}
        className="w-full sm:w-80"
      />
      <p className="appearance-status" role="status">
        {preferences.appearance_mode === 'system'
          ? `System follows this device; it is currently ${modeMeta[resolvedAppearance].label}.`
          : `Always ${modeMeta[preferences.appearance_mode].label}, regardless of this device.`}
      </p>
    </fieldset>
  )

  return (
    <div ref={rootRef} aria-busy={saving} className="appearance" data-variant={variant}>
      <div className={icon ? 'appearance-header settings-header' : 'appearance-header'}>
        {icon && <span className="settings-header-icon" aria-hidden="true">{icon}</span>}
        <div className={icon ? 'settings-header-text' : undefined}>
          <h2 id={headingId} className="appearance-heading" tabIndex={-1}>Appearance</h2>
          <p className="appearance-status" role="status">
            {description ?? (accountStatus === 'loading' ? 'Loading your appearance preferences…'
              : accountStatus === 'ready' ? 'Your preferences follow your account across devices.'
              : 'Sync is unavailable. Changes apply until you reload.')}
          </p>
        </div>
      </div>
      {appearanceMode}
      {colorThemes}
    </div>
  )
}
