'use client'

import { useId, useRef, useState, useTransition, type ReactNode } from 'react'
import { ChevronRight, CloudDownload, CloudOff, Eye, IdCard, LogOut, MessageCircleWarning, Monitor, Moon, ShieldCheck, Sun } from 'lucide-react'
import { useAppearanceChoice } from '@/components/AppearancePicker'
import { BrandMark } from '@/components/BrandMark'
import type { EditableProfile } from '@/components/EditProfileDialog'
import { useFeature, useFeatures } from '@/components/features/FeatureVisibility'
import { useOfflineSaving } from '@/components/offline/useOfflineSaving'
import Link from '@/components/PressLink'
import { SignOutDialog } from '@/components/SignOutDialog'
import { CalendarDay } from '@/components/settings/SettingsPreviews'
import { FeatureIcons, featuresNow } from '@/components/settings/FeatureIcons'
import type { SettingsFacts } from '@/components/settings/useSettingsFacts'
import { useTheme } from '@/components/ThemeProvider'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { FieldError, Switch } from '@/components/ui/form'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import type { CalendarSubscription } from '@/lib/hooks/use-calendar-subscription'
import { quietHours, quietText } from '@/lib/settings-quiet-hours'
import { NO_ACCESS, type AdminAccess } from '@/lib/permissions'
import { administrationFor, settingsHref, settingsSections, type SettingsSection } from '@/lib/settings-sections'
import { signOutThisDevice } from '@/lib/sign-out-client'
import { defaultThemeId, resolvePalette, themeRegistry, type AppearanceMode, type ThemeId } from '@/lib/theme-registry'
import './settings-board.css'

type MemberSection = Exclude<(typeof settingsSections)[number]['id'], 'administration' | 'your-corrections'>

export interface BoardProfile extends EditableProfile {
  is_admin: boolean
  username: string | null
  bio: string | null
}

interface BoardProps {
  /** null while it loads, and when it could not be loaded. */
  profile: BoardProfile | null
  onRetryProfile?: () => void
  /** What the member may administer, from their own profile. Every administrative page checks again on the server. */
  access: AdminAccess | null
  /** Sections holding input that has not been saved. */
  unsaved?: readonly SettingsSection[]
  facts: SettingsFacts
  calendar: CalendarSubscription
  onNavigate: (section: SettingsSection) => void
}

/**
 * The first page of Settings (FT-0387): one tile for each section, which says or shows what is saved now, with the choices members change
 * most as controls on the tile itself. Everything else of a section is on its page, one press away. The tiles follow the list in
 * lib/settings-sections.ts; Sign out and, for whoever may administer something, Administration close the Board.
 */
export function SettingsBoard(props: BoardProps) {
  const { onNavigate } = props
  const entries = administrationFor(props.access ?? NO_ACCESS)
  // With a single entry the tile leads straight there and carries its name (V2.3.6).
  const administration = entries.length === 1 ? entries[0] : settingsSections.find(({ id }) => id === 'administration')!
  const members = settingsSections.map(({ id }) => id).filter((id): id is MemberSection => id !== 'administration' && id !== 'your-corrections')
  return (
    <div className="settings-board">
      {members.map((id) => {
        const Tile = TILES[id]
        return <Tile key={id} {...props} />
      })}
      <SignOutTile unsaved={Boolean(props.unsaved?.length)} />
      <CorrectionsLine {...props} />
      {entries.length > 0 && (
        <SectionLink id={administration.id} onNavigate={onNavigate} className="settings-tile settings-board-admin">
          <ShieldCheck aria-hidden="true" />
          <span><b>{administration.label}</b><span>{props.access?.administrator || entries.length === 1 ? administration.summary : entries.map(({ label }) => label).join(', ')}</span></span>
          <ChevronRight aria-hidden="true" className="settings-tile-chevron" />
        </SectionLink>
      )}
    </div>
  )
}

function SectionLink({ id, onNavigate, className, children }: { id: SettingsSection; onNavigate: BoardProps['onNavigate']; className: string; children: ReactNode }) {
  return (
    <Link href={settingsHref(id)} prefetch={false} data-section={id} className={`settings-nav-link ${className}`}
      onNavigate={(event) => { event.preventDefault(); onNavigate(id) }}>
      {children}
    </Link>
  )
}

/** A tile: its name opens the section, and so does every part of it that is not a control. */
function Tile({ id, now, detail, wide = false, onNavigate, children }: {
  id: MemberSection
  /** What is saved now; the section's fixed description while that is unknown. */
  now?: ReactNode
  /** Beside the name. */
  detail?: string
  wide?: boolean
  onNavigate: BoardProps['onNavigate']
  children: ReactNode
}) {
  const { label, summary } = settingsSections.find((section) => section.id === id)!
  return (
    <section className="settings-tile" data-wide={wide || undefined} aria-label={label}>
      <h2><SectionLink id={id} onNavigate={onNavigate} className="settings-tile-open"><span>{label}</span>{detail && <small>{detail}</small>}<ChevronRight aria-hidden="true" className="settings-tile-chevron" /></SectionLink></h2>
      {children}
      {now !== null && <p className="settings-tile-now" role="status">{now ?? summary}</p>}
    </section>
  )
}

/** Account, as the member's pass. */
function PassTile({ profile, onRetryProfile, unsaved, onNavigate }: BoardProps) {
  if (!profile) {
    return onRetryProfile
      ? <div className="settings-pass-place"><ErrorState title="Your profile could not be loaded" description="Check your connection and try again." onRetry={onRetryProfile} /></div>
      : <Skeleton className="settings-pass-place rounded-card" role="status" aria-label="Loading your profile" />
  }
  return (
    <SectionLink id="account" onNavigate={onNavigate} className="settings-tile settings-pass settings-pass-place">
      <span className="sr-only">Account</span>
      <span className="settings-pass-slot" aria-hidden="true" />
      <BrandMark className="settings-pass-mark" />
      <span className="settings-pass-member">
        <Avatar name={profile.display_name} url={profile.avatar_url} size={76} className="text-2xl" />
        <span><b>{profile.display_name}</b>{profile.username && <span>@{profile.username}</span>}</span>
      </span>
      {profile.bio && <span className="settings-pass-bio">{profile.bio}</span>}
      <span className="settings-pass-role">
        <span>{profile.is_admin ? 'Administrator' : 'Member'}</span>
        {unsaved?.includes('account') ? <Badge variant="warning" className="bg-background">Unsaved</Badge> : <span>Edit</span>}
      </span>
    </SectionLink>
  )
}

const MODES: { value: AppearanceMode; label: string; icon: ReactNode }[] = [
  { value: 'light', label: 'Light', icon: <Sun aria-hidden="true" /> },
  { value: 'dark', label: 'Dark', icon: <Moon aria-hidden="true" /> },
  { value: 'system', label: 'System', icon: <Monitor aria-hidden="true" /> },
]

function AppearanceTile({ onNavigate }: BoardProps) {
  const { theme: resolved, preferences } = useTheme()
  const { rootRef, saving, saveFailed, disabled, changePreferences } = useAppearanceChoice<HTMLDivElement>()
  const name = useId()
  const chosen = preferences.theme_id ?? defaultThemeId
  return (
    <Tile id="appearance" wide detail={themeRegistry[chosen].label} now={null} onNavigate={onNavigate}>
      <div ref={rootRef} className="settings-look" aria-busy={saving}>
        <fieldset disabled={disabled}>
          <legend className="sr-only">Color theme</legend>
          {(Object.keys(themeRegistry) as ThemeId[]).map((id) => {
            const palette = resolvePalette(id, resolved)
            return (
              <label key={id} className="settings-swatch" title={themeRegistry[id].label} data-focus-proxy="">
                <input type="radio" name={`${name}-theme`} checked={chosen === id} aria-label={themeRegistry[id].label} onChange={() => void changePreferences({ theme_id: id })} />
                <i aria-hidden="true" style={{ background: `linear-gradient(135deg, ${palette.background} 50%, ${palette.primary} 50%)` }} />
              </label>
            )
          })}
        </fieldset>
        <fieldset disabled={disabled}>
          <legend className="sr-only">Light or dark</legend>
          <SegmentedControl label="Appearance mode" value={preferences.appearance_mode} options={MODES}
            onValueChange={(mode) => void changePreferences({ appearance_mode: mode })} />
        </fieldset>
      </div>
      {saveFailed && <FieldError>Could not save your preference. Try again.</FieldError>}
    </Tile>
  )
}

function NotificationsTile({ facts: { notifications }, onNavigate }: BoardProps) {
  const quiet = notifications?.quiet ?? null
  const hours = quietHours(quiet)
  return (
    <Tile id="notifications" onNavigate={onNavigate}
      now={notifications && `${notifications.inApp} in the app, ${notifications.push} pushed. ${quiet ? `Quiet ${quietText(quiet)}` : 'No quiet hours'}`}>
      {/* The day from midnight to midnight: low while push is held back. */}
      <div className="settings-tile-sight settings-hours" aria-hidden="true" data-unknown={!notifications || undefined}>
        {hours.map((held, hour) => <i key={hour} data-quiet={held || undefined} />)}
      </div>
    </Tile>
  )
}

function PrivacyTile({ facts: { spendingShown, nameShared }, onNavigate }: BoardProps) {
  // Hidden amounts are about spending and merch prices: with both features hidden the tile is about the member's name alone (FT-0384).
  const spending = useFeature('spending'), merch = useFeature('merch'), amounts = spending || merch
  const now = [
    !amounts || spendingShown === undefined ? null : spendingShown ? 'Spending always shown to you' : 'Spending starts hidden',
    nameShared === undefined ? null : nameShared ? 'your name can be on artwork' : 'your name stays off artwork',
  ].filter(Boolean).join(', ')
  return (
    <Tile id="privacy" now={now ? `${now[0].toUpperCase()}${now.slice(1)}` : undefined} onNavigate={onNavigate}>
      {/* Never an amount, not even a made-up one: here it could be read as the member's own. */}
      <div className="settings-tile-sight settings-spending" aria-hidden="true">
        {!amounts ? <IdCard /> : <>$ {spendingShown ? <Eye /> : <span className="fin-mask fin-mask-lg" />}</>}
      </div>
    </Tile>
  )
}

/** The switch of a tile, over its link. */
function TileSwitch({ label, busy, checked, onChange }: { label: string; busy: boolean; checked: boolean; onChange: (on: boolean) => void }) {
  return <Switch aria-label={label} aria-disabled={busy || undefined} checked={checked} onCheckedChange={(on) => { if (!busy) onChange(on) }} className="settings-tile-switch" />
}

/**
 * Turning the subscription on issues its private link, which is shown once and only then: the Calendar page opens on it. Turning it off
 * asks first, as it does there.
 */
function CalendarTile({ calendar: { state, busy, error, run, clearError }, onNavigate }: BoardProps) {
  const [confirm, setConfirm] = useState(false)
  const status = state.kind === 'ready' ? state.status : null
  const turnOn = async () => { if (await run('POST')) onNavigate('calendar') }
  return (
    <Tile id="calendar" onNavigate={onNavigate}
      now={error && !confirm ? error : state.kind === 'unavailable' || (status && !status.available) ? 'Not available right now' : status && (status.active ? 'Going shows are in your calendar' : 'Subscription is off')}>
      <div className="settings-tile-sight">
        <CalendarDay />
        {status?.available && <TileSwitch label="Calendar subscription" busy={busy} checked={status.active} onChange={(on) => { if (on) void turnOn(); else { clearError(); setConfirm(true) } }} />}
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Turn off calendar subscription?"
        description="The link stops working at once. Calendars that use it stop updating, and you can turn it on again later with a new link."
        confirmLabel="Turn off" loadingLabel="Turning off…" tone="default" loading={busy} error={error || undefined}
        onConfirm={() => void run('DELETE').then((done) => { if (done) setConfirm(false) })} />
    </Tile>
  )
}

function AppTile({ onNavigate }: BoardProps) {
  const { status, busy, resume } = useOfflineSaving()
  const on = status.kind === 'ready' && !status.paused
  const shows = status.kind === 'ready' ? status.shows + status.festivals : 0
  return (
    <Tile id="offline" onNavigate={onNavigate}
      now={status.kind === 'loading' ? undefined : status.kind === 'unsupported' ? 'This browser cannot save shows for offline'
        : !on ? 'Nothing is saved for offline' : shows ? `${shows} ${shows === 1 ? 'show' : 'shows'} saved for no signal` : 'Saving is on, with nothing to save yet'}>
      <div className="settings-tile-sight">
        {on || status.kind === 'loading' ? <CloudDownload aria-hidden="true" /> : <CloudOff aria-hidden="true" />}
        {status.kind === 'ready' && <TileSwitch label="Save content on this device" busy={busy} checked={on} onChange={(value) => void resume(value)} />}
      </div>
    </Tile>
  )
}

/** The optional features (FT-0384): each with its picture, the hidden ones struck out. */
function FeaturesTile({ onNavigate }: BoardProps) {
  return <Tile id="features" wide now={null} detail={featuresNow(useFeatures())} onNavigate={onNavigate}><FeatureIcons /></Tile>
}

/** A quiet line beside Sign out, only for a member who has suggested a correction (V2.3.6, FT-0408): the tiles stand as they do for everybody else. */
function CorrectionsLine({ facts: { corrections }, onNavigate }: BoardProps) {
  if (!corrections?.all) return null
  return (
    <SectionLink id="your-corrections" onNavigate={onNavigate} className="settings-board-signout settings-board-corrections">
      <MessageCircleWarning aria-hidden="true" /><b>Your corrections</b>{corrections.open > 0 && <span>{corrections.open} pending</span>}<ChevronRight aria-hidden="true" />
    </SectionLink>
  )
}

const TILES: Record<MemberSection, (props: BoardProps) => ReactNode> = {
  account: PassTile,
  appearance: AppearanceTile,
  notifications: NotificationsTile,
  privacy: PrivacyTile,
  calendar: CalendarTile,
  offline: AppTile,
  features: FeaturesTile,
}

function SignOutTile({ unsaved }: { unsaved: boolean }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [signingOut, start] = useTransition()
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={button} type="button" className="settings-board-signout" onClick={() => { setError(''); setOpen(true) }}>
        <LogOut aria-hidden="true" /><b>Sign out</b><span>This device only</span>
      </button>
      <SignOutDialog open={open} onOpenChange={setOpen} unsaved={unsaved} loading={signingOut} error={error}
        onCloseAutoFocus={(event) => { event.preventDefault(); button.current?.focus() }}
        onConfirm={() => { setError(''); start(async () => { setError(await signOutThisDevice()) }) }} />
    </>
  )
}
