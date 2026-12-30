'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  Download,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import { AccountMenuButton } from '@/components/AccountMenuButton'
import { AppearancePicker } from '@/components/AppearancePicker'
import { BrandMark } from '@/components/BrandMark'
import { EditProfileDialog } from '@/components/EditProfileDialog'
import { CostCategoryIcon, MerchCategoryIcon, PurchaseSourceIcon } from '@/components/CategoryIcon'
import {
  ConcealableField,
  FinancialPrivacyProvider,
  NothingToConceal,
  PrivacyToggle,
  PrivateBarFill,
  PrivateValue,
} from '@/components/FinancialPrivacy'
import { ProfileAvatar, ProfileAvatarPreview } from '@/components/ProfileAvatar'
import { ExpenseList } from '@/components/ExpenseEditor'
import '@/components/settings/admin-directory.css'
import { useTheme } from '@/components/ThemeProvider'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Disclosure } from '@/components/ui/disclosure'
import { ActionButton, Button, IconButton } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogSection,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { CheckboxField, Field, Switch } from '@/components/ui/form'
import { FileDrop } from '@/components/ui/file-drop'
import { ImageDropzone } from '@/components/ui/image-dropzone'
import { Input, Textarea } from '@/components/ui/input'
import { OAuthProviderButton } from '@/components/ui/oauth-provider-button'
import { PasswordInput } from '@/components/ui/password-input'
import { ProgressBar } from '@/components/ui/progress'
import { SearchField } from '@/components/ui/search-field'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { MenuSelect, NativeSelect, type MenuSelectGroup } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { FigureGroup } from '@/components/ui/figure-group'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useToast } from '@/components/ui/toast'
import { Tooltip } from '@/components/ui/tooltip'
import { YearSelector } from '@/components/ui/year-selector'
import { COST_CATEGORIES, type ShowCost } from '@/lib/costs'
import { MERCH_CATEGORIES, PURCHASE_SOURCES } from '@/lib/merch'
import { matchesSearch } from '@/lib/search'
import { AchievementSpecimens } from './AchievementSpecimens'
import { GlobalSearchSpecimen } from './GlobalSearchSpecimen'
import { IdentitySpecimens } from './IdentitySpecimens'
import { RecapArtworkSpecimen } from './RecapArtworkSpecimen'
import { IntroductionSpecimen } from './IntroductionSpecimen'
import { InstallCardSpecimens, InstallSettingsSpecimens } from './InstallSpecimens'
import { ResponsiveFrame } from './ResponsiveFrame'
import { ThemeWorkshop } from './ThemeWorkshop'
import { MerchKit } from './MerchKit'
import { ShowdownKit } from './ShowdownKit'
import { ProfileCardKit } from './ProfileCardKit'
import { searchSample } from './kit-data'
import { appearanceModes, isExperimentalTheme, themeRegistry, type AppearanceMode, type ThemeId } from '@/lib/theme-registry'

/*
 * Development-only UI Kit. Every block renders the real shared component from
 * components/ui (or the shared domain component), never a recreated mock, with
 * synthetic data only. See docs/v2/DESIGN.md section 13.
 */

const sections = [
  ['themes', 'Theme workshop'],
  ['foundations', 'Foundations'],
  ['buttons', 'Buttons'],
  ['forms', 'Form controls'],
  ['filters', 'Filters & navigation'],
  ['surfaces', 'Surfaces & status'],
  ['feedback', 'Feedback'],
  ['overlays', 'Dialogs & menus'],
  ['privacy', 'Financial privacy'],
  ['domain', 'Domain components'],
  ['identities', 'Artists, venues & members'],
  ['achievements', 'Achievements'],
  ['compositions', 'Compositions'],
] as const

const tokenSwatches = [
  ['background', 'bg-background'],
  ['card', 'bg-card'],
  ['muted', 'bg-muted'],
  ['accent', 'bg-accent'],
  ['surface-raised', 'bg-surface-raised'],
  ['primary', 'bg-primary'],
  ['primary-fill', 'bg-primary-fill'],
  ['success', 'bg-success'],
  ['warning', 'bg-warning'],
  ['danger', 'bg-danger'],
  ['border', 'bg-border'],
] as const

function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-24 space-y-5 border-t border-border pt-8">
      <div>
        <h2 id={`${id}-heading`} className="text-xl font-headline tracking-headline">{title}</h2>
        {description && <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  )
}

function Specimen({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-bold tracking-label text-muted-foreground uppercase">{label}</p>
      <div className={className ?? 'flex flex-wrap items-center gap-3'}>{children}</div>
    </div>
  )
}

const menuSelectGroups: MenuSelectGroup[] = [
  { options: [{ value: '', label: 'Not specified' }] },
  { label: 'Providers', options: ['Ticketmaster', 'AXS', 'DICE', 'Eventbrite', 'TicketWeb', 'Universe'].map((name) => ({ value: name.toLowerCase(), label: name })) },
  { label: 'Another way', options: ['Email', 'Physical ticket', 'Guest list', 'Other'].map((name) => ({ value: name.toLowerCase(), label: name })) },
]

export function UiKit() {
  const { preferences, savePreferences, theme: effectiveAppearance } = useTheme()
  const { showToast } = useToast()

  const [searchText, setSearchText] = useState('')
  const [segment, setSegment] = useState<'detailed' | 'compact'>('detailed')
  const [year, setYear] = useState(2026)
  const [chips, setChips] = useState<Record<string, boolean>>({ going: true })
  const [flag, setFlag] = useState(false)
  const [notify, setNotify] = useState(true)
  const [select, setSelect] = useState('soonest')
  const [menuSelect, setMenuSelect] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmLoading, setConfirmLoading] = useState(false)
  const [confirmError, setConfirmError] = useState('')
  const confirmTrigger = useRef<HTMLButtonElement>(null)
  const [neutralConfirmOpen, setNeutralConfirmOpen] = useState(false)
  const [loadingDemo, setLoadingDemo] = useState(false)
  const [dropImage, setDropImage] = useState<string | null>(null)
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null)

  useEffect(() => {
    if (avatarPreview) return () => URL.revokeObjectURL(avatarPreview)
  }, [avatarPreview])

  const filteredSample = useMemo(() => searchSample.filter((name) => matchesSearch([name], searchText)), [searchText])

  const themeIds = Object.keys(themeRegistry) as ThemeId[]

  return (
    <main className="mx-auto max-w-[var(--app-content-width)] space-y-10 px-4 pb-16 pt-6">
      <header className="space-y-4">
        <div className="space-y-1">
          <Badge variant="warning" dot>Development only</Badge>
          <h1 className="text-3xl font-headline tracking-headline">UI Kit</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            The canonical shared components, rendered live with synthetic data. This page is a 404 in every build and
            deployment. Theme and appearance choices are saved to this browser’s UI Kit preview.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-4 rounded-card border bg-card p-4">
          <Field label="Color theme" className="w-48">
            <NativeSelect
              value={preferences.theme_id ?? ''}
              onChange={(e) => void savePreferences({ theme_id: e.target.value === '' ? null : (e.target.value as ThemeId) })}
            >
              <option value="">Default (follows app)</option>
              {themeIds.map((id) => <option key={id} value={id}>{themeRegistry[id].label}{isExperimentalTheme(id) ? ' (Experimental)' : ''}</option>)}
            </NativeSelect>
          </Field>
          <div className="grid gap-1.5">
            <span className="text-sm font-medium">Appearance</span>
            <SegmentedControl
              label="Appearance"
              value={preferences.appearance_mode}
              onValueChange={(mode: AppearanceMode) => void savePreferences({ appearance_mode: mode })}
              options={appearanceModes.map((mode) => ({ value: mode, label: mode[0].toUpperCase() + mode.slice(1) }))}
            />
            <p className="text-xs text-muted-foreground" role="status">
              Configured: {preferences.appearance_mode}. Effective: {effectiveAppearance}.
            </p>
          </div>
        </div>

        <nav aria-label="UI Kit sections">
          <ChipGroup label="Jump to section">
            {sections.map(([id, label]) => (
              <a key={id} href={`#${id}`} className="inline-flex h-9 items-center rounded-full border border-border bg-card px-3 text-[0.8125rem] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring">
                {label}
              </a>
            ))}
          </ChipGroup>
        </nav>
      </header>

      {/* ───────────── Theme workshop (MAINT-08.1) ───────────── */}
      <Section id="themes" title="Theme workshop" description="MAINT-08.1. Every theme side by side in the same composition: the real navigation, page header, Detailed and Compact show cards with a synthetic poster, actions, status colours, a form, and the menu, dialogs and notice (open them inside a frame). Each frame is pinned to one theme and appearance; System frames follow this device. Nothing here changes the kit's own theme.">
        <ThemeWorkshop />
      </Section>

      {/* ───────────── Foundations ───────────── */}
      <Section id="foundations" title="Foundations" description="Semantic tokens, type, radii and sizing. Components never use raw colours; everything below follows the selected theme and appearance.">
        <Specimen label="Semantic colour tokens" className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {tokenSwatches.map(([name, cls]) => (
            <div key={name} className="space-y-1.5">
              <div className={`h-12 rounded-control border border-border ${cls}`} />
              <p className="text-xs font-medium">{name}</p>
            </div>
          ))}
        </Specimen>

        <Specimen label="Typography (Satoshi)" className="grid gap-2">
          <p className="text-3xl font-headline tracking-headline">Page title · 30 / 800</p>
          <p className="text-xl font-headline tracking-headline">Section heading · 20 / 800</p>
          <p className="text-[1.0625rem] font-bold">Panel title · 17 / 700</p>
          <p className="text-sm">Body text · 14 / 400. The quick brown fox jumps over the lazy dog, 0123456789.</p>
          <p className="text-[0.8125rem] font-medium">Control label · 13 / 500</p>
          <p className="text-xs text-muted-foreground">Caption · 12 / muted</p>
          <p className="text-xs font-bold tracking-label uppercase text-muted-foreground">Overline · 12 / 700 / uppercase</p>
        </Specimen>

        <Specimen label="Sizing and shape standards" className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1 rounded-card border bg-card p-3 text-sm"><b>Control height</b><p className="text-muted-foreground">44px: buttons, search, inputs, selects, segmented controls, icon buttons (square).</p></div>
          <div className="space-y-1 rounded-card border bg-card p-3 text-sm"><b>Compact / chip height</b><p className="text-muted-foreground">36px: dense inline rows (`sm`) and filter chips.</p></div>
          <div className="space-y-1 rounded-card border bg-card p-3 text-sm"><b>Radii</b><p className="text-muted-foreground">Controls 8px, chips 6px (pills for filter chips), cards 14px. Icons 16px (lucide only).</p></div>
        </Specimen>

        <Specimen label="Brand mark (Tally, DEC-500): header, sign-in and legal pages" className="flex flex-wrap items-end gap-8">
          <div className="inline-flex items-center gap-2 text-[1.0625rem] font-extrabold tracking-[-0.035em] lg:gap-2.5">
            <BrandMark className="size-[1.625rem] lg:size-7" />Show Tracker
          </div>
          <p className="flex flex-col items-center gap-1.5 text-[1.0625rem] font-extrabold tracking-[-0.035em]"><BrandMark className="size-12" />Show Tracker</p>
          <p className="inline-flex items-center gap-2 font-bold"><BrandMark className="size-6" />Show Tracker</p>
          <p className="max-w-sm text-xs text-muted-foreground">The brand&apos;s own colours, not theme roles: the light-ground set in Light and the dark-ground set in Dark, in every theme. Decorative; the wordmark beside it is the name.</p>
        </Specimen>
      </Section>

      {/* ───────────── Buttons ───────────── */}
      <Section id="buttons" title="Buttons" description="One recipe: 44px high, 8px radius, 13px/500 label, 16px icons, 2px ring focus. ActionButton is the toolbar/row control (secondary by default).">
        <Specimen label="Variants (44px)">
          <Button>Primary</Button>
          <Button variant="outline">Secondary (outline)</Button>
          <Button variant="secondary">Tonal</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="link">Link</Button>
        </Specimen>
        <Specimen label="With icons">
          <Button><Plus />Add Show</Button>
          <ActionButton><Download />Download</ActionButton>
          <ActionButton variant="default"><Plus />Add Item</ActionButton>
        </Specimen>
        <Specimen label="Compact (36px, dense inline rows only)">
          <Button size="sm">Primary</Button>
          <Button size="sm" variant="outline">Secondary</Button>
          <Button size="sm" variant="ghost">Ghost</Button>
          <Button size="sm" variant="destructive">Delete</Button>
        </Specimen>
        <Specimen label="Icon-only (named; square 44px / 36px)">
          <IconButton label="Edit" variant="outline"><Pencil /></IconButton>
          <IconButton label="Add" variant="default"><Plus /></IconButton>
          <IconButton label="Delete" variant="ghost" className="text-danger hover:bg-danger/12 hover:text-danger"><Trash2 /></IconButton>
          <IconButton label="More options" size="icon-sm"><MoreVertical /></IconButton>
          <ActionButton iconOnly="mobile" aria-label="Download (icon-only under 640px)"><Download /><span className="hidden sm:inline">Download</span></ActionButton>
        </Specimen>
        <Specimen label="States">
          <Button disabled>Disabled</Button>
          <Button variant="outline" disabled>Disabled</Button>
          <Button loading={loadingDemo} onClick={() => { setLoadingDemo(true); setTimeout(() => setLoadingDemo(false), 1800) }}>
            {loadingDemo ? 'Saving…' : 'Click for loading'}
          </Button>
          <Button variant="outline" aria-pressed="true">Pressed</Button>
          <Button className="outline-2 outline-offset-2 outline-ring">Focus (static preview)</Button>
        </Specimen>
        <Specimen label="Authentication providers">
          <form className="grid w-full max-w-sm gap-3"
            action={async () => { await new Promise(resolve => setTimeout(resolve, 1200)) }}>
            <OAuthProviderButton provider="google" />
            <OAuthProviderButton provider="discord" />
          </form>
        </Specimen>
      </Section>

      {/* ───────────── Forms ───────────── */}
      <Section id="forms" title="Form controls" description="Field wires the label, description and error to one control (ids, aria-describedby, aria-invalid). Inputs, textareas and selects share one chrome.">
        <div className="grid gap-5 md:grid-cols-2">
          <Field label="Text input" required description="Helper text sits under the control.">
            <Input placeholder="Show title" />
          </Field>
          <Field label="With validation error" error="Enter a valid positive amount.">
            <Input defaultValue="abc" />
          </Field>
          <Field label="Disabled">
            <Input defaultValue="Read only value" disabled />
          </Field>
          <Field label="Password visibility" description="The eye button shows or hides a synthetic sample.">
            <PasswordInput defaultValue="fixture-password" autoComplete="off" />
          </Field>
          <Field label="Select (native)">
            <NativeSelect value={select} onChange={(e) => setSelect(e.target.value)}>
              <option value="soonest">Date: soonest first</option>
              <option value="latest">Date: latest first</option>
            </NativeSelect>
          </Field>
          <Field label="Select (menu)" description="Option list drawn in the page: capped to the viewport and scrollable. Used in dialogs and for grouped lists.">
            <MenuSelect value={menuSelect} onValueChange={setMenuSelect} groups={menuSelectGroups} />
          </Field>
          <Field label="Textarea" className="md:col-span-2">
            <Textarea rows={3} placeholder="Additional information…" />
          </Field>
          <div className="grid gap-1.5 md:col-span-2">
            {/* SearchField names its own input (aria-label) and search landmark; it needs no Field wrapper. */}
            <SearchField value={searchText} onValueChange={setSearchText} label="Search sample artists" placeholder="Try “cafe” (accents and case are ignored)" />
            <p className="text-sm text-muted-foreground" role="status">
              {filteredSample.length ? filteredSample.join(' · ') : 'No matches'}
            </p>
          </div>
        </div>

        <div className="grid gap-5 md:grid-cols-2">
          <Specimen label="Checkbox" className="grid">
            <CheckboxField label="Signed" description="Autographed by the artist" checked={flag} onChange={(e) => setFlag(e.target.checked)} />
            <CheckboxField label="Disabled option" disabled />
          </Specimen>
          <Specimen label="Switch (applies immediately)" className="grid gap-3">
            <label className="flex items-center justify-between gap-3 text-sm font-medium">
              Notify me about new releases
              <Switch aria-label="Notify me about new releases" checked={notify} onCheckedChange={setNotify} />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm font-medium opacity-60">
              Disabled switch
              <Switch aria-label="Disabled switch" checked={false} onCheckedChange={() => {}} disabled />
            </label>
          </Specimen>
        </div>

        <Specimen label="Segmented control (single choice) and Tabs (in-page views)" className="flex flex-wrap items-start gap-4">
          <SegmentedControl
            label="Layout"
            value={segment}
            onValueChange={setSegment}
            options={[{ value: 'detailed', label: 'Detailed' }, { value: 'compact', label: 'Compact' }]}
          />
          <Tabs defaultValue="upcoming" className="gap-3">
            <TabsList aria-label="Sample views"><TabsTrigger value="upcoming">Upcoming</TabsTrigger><TabsTrigger value="past">Past</TabsTrigger></TabsList>
            <TabsContent value="upcoming" className="text-sm text-muted-foreground">Upcoming content</TabsContent>
            <TabsContent value="past" className="text-sm text-muted-foreground">Past content</TabsContent>
          </Tabs>
        </Specimen>
      </Section>

      {/* ───────────── Filters & navigation ───────────── */}
      <Section id="filters" title="Filters & navigation" description="Filter chips (toggle, aria-pressed) narrow a list; the year selector is a single-choice chip row; link tabs (Profile) and the app shell below are route navigation.">
        <Specimen label="Filter chips (multi-select, with count and icon)">
          <ChipGroup label="RSVP status">
            {['going', 'maybe', 'not_going'].map((key) => (
              <FilterChip key={key} selected={Boolean(chips[key])} count={key === 'going' ? 12 : undefined} onClick={() => setChips((c) => ({ ...c, [key]: !c[key] }))}>
                {key === 'not_going' ? 'Not going' : key[0].toUpperCase() + key.slice(1)}
              </FilterChip>
            ))}
            <FilterChip selected={false} disabled>Disabled</FilterChip>
            <FilterChip selected={false} icon={<Search aria-hidden="true" />} className="outline-2 outline-offset-2 outline-ring">Focus (static)</FilterChip>
          </ChipGroup>
        </Specimen>
        <Specimen label="Administration filter toolbar (MAINT-19B; two chip groups, one row with a separator in a wide administration panel, wrapping when narrow)">
          <div style={{ containerType: 'inline-size', containerName: 'settings-admin' }}>
            <div className="admin-filter-toolbar">
              <ChipGroup label="Badge type">
                <FilterChip selected={Boolean(chips.lifetime)} onClick={() => setChips((c) => ({ ...c, lifetime: !c.lifetime }))}>Lifetime</FilterChip>
                <FilterChip selected={Boolean(chips.yearly)} onClick={() => setChips((c) => ({ ...c, yearly: !c.yearly }))}>Yearly</FilterChip>
              </ChipGroup>
              <ChipGroup label="Status">
                {['Active', 'Archived', 'Revoked'].map((label) => (
                  <FilterChip key={label} selected={Boolean(chips[label])} onClick={() => setChips((c) => ({ ...c, [label]: !c[label] }))}>{label}</FilterChip>
                ))}
              </ChipGroup>
            </div>
          </div>
        </Specimen>
        <Specimen label="Year selector">
          <YearSelector years={[2026, 2025, 2024, 2023]} value={year} onValueChange={setYear} />
        </Specimen>
        <Specimen label="Navigation" className="grid gap-2">
          <p className="text-sm text-muted-foreground">
            The primary navigation (bottom bar under 1024px, top bar from 1024px) is the real application shell
            rendered around this page. Profile section tabs are the link-tab family in components/ProfileTabs; see
            Compositions for them in context, and for the list that replaces them on phones.
          </p>
        </Specimen>
      </Section>

      {/* ───────────── Surfaces & status ───────────── */}
      <Section id="surfaces" title="Surfaces & status" description="Cards are flat (no shadow), 14px radius, 1px border. Badges and progress use semantic tokens.">
        <div className="grid gap-4 md:grid-cols-3">
          <Card><CardHeader><CardTitle>Card</CardTitle><CardDescription>Default `--card` surface</CardDescription></CardHeader><CardContent className="text-sm">Body content</CardContent></Card>
          <Card tone="raised"><CardHeader><CardTitle>Raised</CardTitle><CardDescription>Nested inset on `--muted`</CardDescription></CardHeader><CardContent className="text-sm">Body content</CardContent></Card>
          <Card tone="dashed"><CardHeader><CardTitle>Dashed</CardTitle><CardDescription>Empty / placeholder area</CardDescription></CardHeader><CardContent className="text-sm">Body content</CardContent></Card>
        </div>
        <Specimen label="Badges">
          <Badge>Neutral</Badge><Badge variant="outline">Outline</Badge><Badge variant="primary">Primary</Badge>
          <Badge variant="info">Info</Badge><Badge variant="success">Success</Badge><Badge variant="warning">Warning</Badge><Badge variant="danger">Danger</Badge>
          <Badge variant="success" dot>Going</Badge><Badge variant="warning" dot>Maybe</Badge><Badge variant="danger" dot>Revoked</Badge>
        </Specimen>
        <Specimen label="Disclosure (expandable section)" className="grid max-w-xl gap-2">
          <Disclosure title="Authorized server" summary="Server 900000000000000001 · America/New_York" status={<Badge variant="info">Server set</Badge>}>
            <p className="text-sm text-muted-foreground">Closed by default. The header says what the section is and how it stands; the body opens on demand and stays mounted while closed, so a half-typed form survives a collapse.</p>
          </Disclosure>
          <Disclosure title="Show announcements" summary="No channel set, so nothing is announced" status={<Badge>Not set</Badge>} defaultOpen>
            <p className="text-sm text-muted-foreground">This one starts open (defaultOpen).</p>
          </Disclosure>
        </Specimen>
        <Specimen label="Progress bars" className="grid max-w-xl gap-3">
          <ProgressBar value={68} label="Completion" />
          <ProgressBar value={40} label="Warning example" tone="warning" size="lg" />
          <ProgressBar value={90} label="Success example" tone="success" size="sm" />
          <ProgressBar value={15} label="Danger example" tone="danger" />
        </Specimen>
        <Specimen label="Figure group" className="max-w-xl">
          <FigureGroup
            title="You"
            figures={[
              { label: 'Attended', value: 6 },
              { label: 'First', value: 'Feb 5, 2026', text: true },
              { label: 'Most recent', value: 'Oct 9, 2026', text: true },
            ]}
            note="Upcoming: Going to 1 · Maybe 1"
          />
        </Specimen>
        <Specimen label="Loading: skeleton and spinner" className="flex flex-wrap items-center gap-6">
          <div className="grid w-64 gap-2"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-3.5 w-1/2" /><Skeleton className="h-20 rounded-card" /></div>
          <Spinner label="Loading" size="lg" />
        </Specimen>
      </Section>

      {/* ───────────── Feedback ───────────── */}
      <Section id="feedback" title="Feedback" description="Toasts for transient results, alerts for region-level messages, state panels for empty and failed views, tooltips for supplementary text.">
        <Specimen label="Toasts">
          <Button variant="outline" onClick={() => showToast({ title: 'Expense added', type: 'success' })}>Success</Button>
          <Button variant="outline" onClick={() => showToast({ title: 'Error', description: 'Failed to save the item.', type: 'error' })}>Error</Button>
          <Button variant="outline" onClick={() => showToast({ title: 'Heads up', description: 'Informational message.', type: 'info' })}>Info</Button>
        </Specimen>
        <Specimen label="Alerts (inline)" className="grid max-w-2xl gap-3">
          <Alert tone="danger">Could not save your preference. Please try again.</Alert>
          <Alert tone="warning">Spotify integration is not configured.</Alert>
          <Alert tone="success">Invitation created.</Alert>
          <Alert tone="info">You’re offline. Some features may be unavailable.</Alert>
        </Specimen>
        <div className="grid gap-4 md:grid-cols-2">
          <EmptyState icon={Search} title="No items match" description="Try a different search or clear the filters." actionLabel="Add first item" onAction={() => {}} secondaryLabel="Clear filters" onSecondary={() => {}} />
          <ErrorState title="Couldn’t load your collection" description="Failed to load merch." onRetry={() => {}} />
        </div>
        <Specimen label="Tooltip (hover or focus; Escape dismisses)">
          <Tooltip content="Download calendar file"><IconButton label="Download" variant="outline"><Download /></IconButton></Tooltip>
          <Tooltip content="Below the control" side="bottom"><Button variant="outline">Hover or focus me</Button></Tooltip>
        </Specimen>
      </Section>

      {/* ───────────── Overlays ───────────── */}
      <Section id="overlays" title="Dialogs & menus" description="Dialogs and menus are Radix primitives (focus trap, Escape, focus return) in the shared recipe. Confirmations use ConfirmDialog, never window.confirm.">
        <Specimen label="Dialog (form) · Confirm (destructive) · Confirm (default) · Menu">
          <Dialog>
            <DialogTrigger asChild><Button variant="outline">Form dialog</Button></DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Add expense</DialogTitle>
                <DialogDescription>Fields use the shared Field and control chrome.</DialogDescription>
              </DialogHeader>
              <Field label="Category"><NativeSelect>{COST_CATEGORIES.map((c) => <option key={c.value}>{c.label}</option>)}</NativeSelect></Field>
              <Field label="Amount" required error="Enter a valid positive amount."><Input defaultValue="x" /></Field>
              <DialogFooter><Button variant="outline">Cancel</Button><Button>Save</Button></DialogFooter>
            </DialogContent>
          </Dialog>
          <Button variant="destructive" ref={confirmTrigger} onClick={() => {
            setConfirmError('')
            setConfirmOpen(true)
          }}>Destructive confirm</Button>
          <Button variant="outline" onClick={() => setNeutralConfirmOpen(true)}>Neutral confirm</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><ActionButton>Menu<ChevronDown /></ActionButton></DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem><Pencil />Edit</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive"><Trash2 />Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </Specimen>
        <Specimen label="Account menu (32px avatar in a 44px target · no profile)" className="flex flex-wrap items-center gap-6">
          <AccountMenuButton displayName="Sample Member" avatarUrl={null} avatarSize={32} triggerClassName="grid size-[var(--control-height)] place-items-center hover:bg-accent" />
          <AccountMenuButton displayName={null} avatarUrl={null} avatarSize={32} triggerClassName="grid size-[var(--control-height)] place-items-center hover:bg-accent" />
          <p className="max-w-md text-sm text-muted-foreground">
            Links are live and Sign out calls the real action (it only redirects here, without a session).
          </p>
        </Specimen>
        <Specimen label="Sized dialog family (confirm, form, complex, picker)">
          <Dialog>
            <DialogTrigger asChild><Button variant="outline">Sized form</Button></DialogTrigger>
            <DialogContent size="form">
              <DialogHeader>
                <DialogTitle>Edit venue</DialogTitle>
                <DialogDescription>Compact card on phones and desktop; header, scrolling body, pinned footer.</DialogDescription>
              </DialogHeader>
              <DialogBody>
                <Field label="Name" required><Input defaultValue="Sample Hall" /></Field>
                <Field label="City" required><Input defaultValue="Boston" /></Field>
              </DialogBody>
              <DialogFooter error="Example validation message above actions.">
                <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
                <Button type="button">Save venue</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Dialog>
            <DialogTrigger asChild><Button variant="outline">Complex form</Button></DialogTrigger>
            <DialogContent size="complex">
              <DialogHeader>
                <DialogTitle>Add show</DialogTitle>
                <DialogDescription>Full-screen on phones, 576px card on desktop.</DialogDescription>
              </DialogHeader>
              <DialogBody>
                <DialogSection title="Details">
                  <Field label="Title" required><Input defaultValue="Sample Night" /></Field>
                  <div className="dialog-grid-2">
                    <Field label="Date" required><Input type="date" /></Field>
                    <Field label="Time" required><NativeSelect defaultValue="20:00"><option value="20:00">8:00 PM</option></NativeSelect></Field>
                  </div>
                </DialogSection>
                <DialogSection title="Notes">
                  <Field label="Notes"><Textarea rows={3} placeholder="Additional information…" /></Field>
                </DialogSection>
              </DialogBody>
              <DialogFooter>
                <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
                <Button type="button">Add show</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Dialog>
            <DialogTrigger asChild><Button variant="outline">Picker</Button></DialogTrigger>
            <DialogContent size="picker">
              <DialogHeader tools={<SearchField value="" onValueChange={() => {}} label="Search shows" placeholder="Title, venue or city" />}>
                <DialogTitle>Add existing shows</DialogTitle>
                <DialogDescription>Header search stays pinned while the list scrolls.</DialogDescription>
              </DialogHeader>
              <DialogBody>
                <ul className="grid gap-0.5">
                  <li key="a"><CheckboxField label="Sample Night One" description="Sat Nov 14 · Sample Hall, Boston" /></li>
                  <li key="b"><CheckboxField label="Sample Night Two" description="Sun Nov 15 · Sample Room, Cambridge" /></li>
                </ul>
              </DialogBody>
              <DialogFooter>
                <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
                <Button type="button">Add shows</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </Specimen>
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="Delete Item"
          description={<>Are you sure you want to delete <strong>“Sample Tee”</strong>? This action cannot be undone.</>}
          confirmLabel="Delete Item"
          loadingLabel="Deleting..."
          loading={confirmLoading}
          error={confirmError}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            confirmTrigger.current?.focus()
          }}
          onConfirm={() => {
            const retry = Boolean(confirmError)
            setConfirmError('')
            setConfirmLoading(true)
            setTimeout(() => {
              setConfirmLoading(false)
              if (retry) setConfirmOpen(false)
              else setConfirmError('The sample could not be deleted. Try again.')
            }, 700)
          }}
        />
        <Specimen label="Sized dialog family (confirm, form, complex, picker)">
          <Dialog>
            <DialogTrigger asChild><Button variant="outline">Sized form</Button></DialogTrigger>
            <DialogContent size="form">
              <DialogHeader>
                <DialogTitle>Edit venue</DialogTitle>
                <DialogDescription>Compact card on phones and desktop; header, scrolling body, pinned footer.</DialogDescription>
              </DialogHeader>
              <DialogBody>
                <Field label="Name" required><Input defaultValue="Sample Hall" /></Field>
                <Field label="City" required><Input defaultValue="Boston" /></Field>
              </DialogBody>
              <DialogFooter error="Example validation message above actions.">
                <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
                <Button type="button">Save venue</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Dialog>
            <DialogTrigger asChild><Button variant="outline">Complex form</Button></DialogTrigger>
            <DialogContent size="complex">
              <DialogHeader>
                <DialogTitle>Add show</DialogTitle>
                <DialogDescription>Full-screen on phones, 576px card on desktop.</DialogDescription>
              </DialogHeader>
              <DialogBody>
                <DialogSection title="Details">
                  <Field label="Title" required><Input defaultValue="Sample Night" /></Field>
                  <div className="dialog-grid-2">
                    <Field label="Date" required><Input type="date" /></Field>
                    <Field label="Time" required><NativeSelect defaultValue="20:00"><option value="20:00">8:00 PM</option></NativeSelect></Field>
                  </div>
                </DialogSection>
                <DialogSection title="Notes">
                  <Field label="Notes"><Textarea rows={3} placeholder="Additional information…" /></Field>
                </DialogSection>
              </DialogBody>
              <DialogFooter>
                <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
                <Button type="button">Add show</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Dialog>
            <DialogTrigger asChild><Button variant="outline">Picker</Button></DialogTrigger>
            <DialogContent size="picker">
              <DialogHeader tools={<SearchField value="" onValueChange={() => {}} label="Search shows" placeholder="Title, venue or city" />}>
                <DialogTitle>Add existing shows</DialogTitle>
                <DialogDescription>Header search stays pinned while the list scrolls.</DialogDescription>
              </DialogHeader>
              <DialogBody>
                <ul className="grid gap-0.5">
                  <li key="a"><CheckboxField label="Sample Night One" description="Sat Nov 14 · Sample Hall, Boston" /></li>
                  <li key="b"><CheckboxField label="Sample Night Two" description="Sun Nov 15 · Sample Room, Cambridge" /></li>
                </ul>
              </DialogBody>
              <DialogFooter>
                <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
                <Button type="button">Add shows</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </Specimen>
        <ConfirmDialog
          open={neutralConfirmOpen}
          onOpenChange={setNeutralConfirmOpen}
          tone="default"
          title="Discard changes?"
          description="Your unsaved changes will be lost."
          confirmLabel="Discard"
          onConfirm={() => setNeutralConfirmOpen(false)}
        />
      </Section>

      {/* ───────────── Financial privacy ───────────── */}
      <Section id="privacy" title="Financial privacy" description="Values are concealed by default and are not rendered while hidden: only a fixed-width translucent censor bar with a generic label. Presentation only; never an authorization boundary.">
        <FinancialPrivacyProvider>
          <div className="space-y-4 rounded-card border bg-card p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium">Synthetic amounts</p>
              <PrivacyToggle subject="sample amounts" />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div><p className="text-xs text-muted-foreground">Hero</p><p className="text-3xl font-headline"><PrivateValue size="hero">$1,284.50</PrivateValue></p></div>
              <div><p className="text-xs text-muted-foreground">Stat</p><p className="font-bold"><PrivateValue>$214.08</PrivateValue></p></div>
              <div><p className="text-xs text-muted-foreground">Inline small</p><p className="font-semibold"><PrivateValue size="sm">$42.00</PrivateValue></p></div>
            </div>
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">Chart bars (uniform length while concealed)</p>
              {[100, 64, 31].map((pct) => (
                <div key={pct} className="h-2 overflow-hidden rounded-full bg-muted">
                  <PrivateBarFill percent={pct} className="h-full rounded-full bg-primary/70" />
                </div>
              ))}
            </div>
            <ConcealableField label="Amount (editable)" concealedLabel="Amount hidden">
              <Input defaultValue="42.00" inputMode="decimal" />
            </ConcealableField>
          </div>
        </FinancialPrivacyProvider>
        <Specimen label="Nothing to conceal (FC-048, QA-017): a region with no recorded amounts shows its zero figures and offers no Reveal / Hide. With the member's preference set to Always shown, pages render the same way: amounts visible, no action." className="max-w-xl">
          <FinancialPrivacyProvider>
            <NothingToConceal>
              <div className="flex items-center justify-between gap-3 rounded-card border bg-card p-4">
                <p className="text-sm">Total recorded spend <span className="font-bold"><PrivateValue size="sm">$0.00</PrivateValue></span></p>
                <PrivacyToggle subject="sample amounts" />
              </div>
            </NothingToConceal>
          </FinancialPrivacyProvider>
        </Specimen>
        <Specimen label="Expense editor (MAINT-19A; made-up expenses: Edit expenses opens one session, and Save changes is refused here because the show does not exist)" className="max-w-xl">
          <ExpenseEditorSpecimen />
        </Specimen>
      </Section>

      {/* ───────────── Domain components ───────────── */}
      <Section id="domain" title="Domain components" description="Shared composites built from the primitives, with synthetic data.">
        <Specimen label="Category icons (replace decorative emoji)" className="grid gap-3">
          <div className="flex flex-wrap gap-3 text-sm">{COST_CATEGORIES.map((c) => <span key={c.value} className="inline-flex items-center gap-1.5"><CostCategoryIcon category={c.value} className="size-4 text-muted-foreground" />{c.label}</span>)}</div>
          <div className="flex flex-wrap gap-3 text-sm">{MERCH_CATEGORIES.map((c) => <span key={c.value} className="inline-flex items-center gap-1.5"><MerchCategoryIcon category={c.value} className="size-4 text-muted-foreground" />{c.label}</span>)}</div>
          <div className="flex flex-wrap gap-3 text-sm">{PURCHASE_SOURCES.map((c) => <span key={c.value} className="inline-flex items-center gap-1.5"><PurchaseSourceIcon source={c.value} className="size-4 text-muted-foreground" />{c.label}</span>)}</div>
        </Specimen>

        <Specimen label="Merchandise: toolbar, artist selector, shelves, filters and one item (FT-0386)" className="grid gap-4">
          <MerchKit />
        </Specimen>

        <Specimen label="Help me choose (Showdown) on made-up data: a round, ties, Undo, a year and the suggestions; nothing is saved (FT-0394)" className="grid gap-4">
          <ShowdownKit />
        </Specimen>

        <Specimen label="File drop (nothing is opened here): drag a file over the page to see it outlined" className="max-w-md">
          <FileDrop onFiles={(files) => showToast({ title: files.length > 1 ? 'One file at a time' : files[0].name, type: 'info' })}>
            <p className="text-base font-bold">Import a CSV or JSON file</p>
            <p className="text-sm text-muted-foreground">Drop it here, or choose it</p>
            <Button>Choose file</Button>
          </FileDrop>
        </Specimen>

        <Specimen label="Profile card: three designs on made-up data, without pictures; nothing is saved (FT-0213)" className="grid gap-4">
          <ProfileCardKit />
        </Specimen>

        <Specimen label="Image dropzone (no upload happens here)" className="max-w-md">
          <ImageDropzone
            id="kit-dropzone"
            label="Poster Image"
            hint="JPEG, PNG, WebP (max 10MB)"
            previewUrl={dropImage}
            hasImage={dropImage !== null}
            onSelect={(e) => { const f = e.target.files?.[0]; if (f) setDropImage(URL.createObjectURL(f)) }}
            onRemove={() => setDropImage(null)}
            dragHandlers={{
              onDragOver: (e) => e.preventDefault(),
              onDrop: (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setDropImage(URL.createObjectURL(f)) },
            }}
          />
        </Specimen>

        <Specimen label="Profile photo with the photo editor (local preview, FC-048 QA-005)" className="max-w-md">
          <ProfileAvatar name="Sample Member" url={avatarPreview} onChange={setAvatarPreview}
            save={async (file) => file ? URL.createObjectURL(file) : null} />
        </Specimen>

        <Specimen label="Edit profile (local preview)">
          <ProfileEditorSpecimen />
        </Specimen>

        <Specimen label="Global search (made-up results, no requests)">
          <GlobalSearchSpecimen />
        </Specimen>

        <Specimen label="Recap artwork export (made-up year, painted flyers, no requests)">
          <RecapArtworkSpecimen />
        </Specimen>

        <Specimen label="One-time introduction (MAINT-16; the real dialog on any step, no claim or request)">
          <IntroductionSpecimen />
        </Specimen>

        <Specimen label="Install Show Tracker: the one-time Home card (FC-054; made-up environments, nothing recorded)">
          <InstallCardSpecimens />
        </Specimen>

        <Specimen label="Install Show Tracker: Settings → This app row, per platform (FC-054)">
          <InstallSettingsSpecimens />
        </Specimen>

        <Specimen label="Appearance picker (Settings layout)" className="max-w-3xl">
          <Card><CardContent><AppearancePicker headingId="kit-appearance" description="Changes apply to the UI Kit and its preview frames." /></CardContent></Card>
        </Specimen>

        <Specimen label="Appearance picker (compact onboarding layout)" className="max-w-[50rem]">
          <AppearancePicker variant="compact" headingId="kit-appearance-compact"
            description="Changes apply to the UI Kit and its preview frames." />
        </Specimen>

      </Section>

      <Section id="identities" title="Artists, venues & members" description="Identity components (Phase 6, MAINT-01, Phase 6A). Linked names open the artist, venue or member page; unresolved names stay plain text, never a dead link. The selector, venue field and username field call their APIs only after typing, and the tracklist only when expanded.">
        <IdentitySpecimens />
      </Section>

      <Section id="achievements" title="Achievements" description="MAINT-12. The bundled medal artwork in every state and the four review sizes, track and standalone cards, edition chips, the detail (a bottom sheet on phones) and the unlock notice. Made-up awards and a placeholder secret; nothing here makes a request.">
        <AchievementSpecimens />
      </Section>

      {/* ───────────── Compositions ───────────── */}
      <Section id="compositions" title="Compositions" description="How the shared components combine on real pages. Each frame renders the actual page components (PageTitleBar, ShowsToolbar, MusicToolbar, ProfileTabs, MerchFilters, ShowRsvp, ShowActions, Dialog) with synthetic data, inside an iframe at a fixed width so the application's own media queries apply. Nothing here calls an API. Use the width switch to review phone, tablet and desktop.">
        <ResponsiveFrame
          name="page-header"
          title="Page header (PageTitleBar)"
          description="Static and transparent with a bottom divider at every width, so the page heading and primary action scroll with content beneath the pinned global header. Shows and Music both use this."
          height={440}
        />
        <ResponsiveFrame
          name="shows-toolbar"
          title="Shows toolbar"
          description="Under 760px, full-width tabs and search sit above the layout switch and Filters. Expand Filters to see RSVP and sort below them. The Filters panel also holds Group RSVP (Upcoming only) and Display options, with the device-local Group related shows switch."
          height={460}
          defaultViewport="820"
        />
        <ResponsiveFrame
          name="music-toolbar"
          title="Music toolbar"
          description="Releases and Artists (n) tabs, view-scoped search, refresh (Releases only) and the range label, under the same page header."
          height={260}
        />
        <ResponsiveFrame
          name="profile-nav"
          title="Profile sections"
          description="Under 760px, the list on the Profile page (ProfileSections): each section with its picture and one fact, then the same list while the facts load. From 760px, the same sections as tabs, starting on Merch; select one to preview its active state."
          height={820}
        />
        <ResponsiveFrame
          name="settings"
          title="Settings"
            description="The Board: one tile for each section with what is saved now, two columns under 760px, three from there and the pass at 340px from 1100px (FT-0387). A section is a page of its own; Administration keeps its 224px sidebar from 760px."
          height={720}
        />
        <ResponsiveFrame
          name="merch-toolbar"
          title="Merchandise collection"
          description="Toolbar, artist selector and shelves. Shelves are rows to swipe under 760px and share rows from 1024px."
          height={720}
          defaultViewport="820"
        />
        <ResponsiveFrame
          name="card-actions"
          title="RSVP controls and card action rows"
          description="Select a response twice to clear it. Select the active response again to clear it."
          height={420}
        />
        <ResponsiveFrame
          name="show-cards"
          title="Show cards: member attendance"
          description="Compact collapsed and expanded, and Detailed. Photos, initials fallbacks, long and duplicate names, large groups, unclaimed legacy identities and empty states. Use the layout switch inside the frame and the viewport switch above it."
          height={900}
          defaultViewport="1180"
        />
        <ResponsiveFrame
          name="series-card"
          title="Event group card"
          description="Expand a grouped card to see its individual shows. The festival example has two matching shows on one Eastern calendar day."
          height={620}
        />
        <ResponsiveFrame
          name="show-calendar"
          title="Calendar tab"
          description="Month grid in Eastern dates with desktop title chips and the whole-month or day agenda beside it (below on smaller screens). Choose a day to filter the agenda."
          height={760}
          defaultViewport="820"
        />
        <ResponsiveFrame
          name="audit-log"
          title="Audit log entries"
          description="Administrator history: expandable entries with before-and-after values and lineup lines. At the phone width long values stack. Invented data."
          height={900}
          defaultViewport="1180"
        />
        <ResponsiveFrame
          name="introduction"
          title="One-time introduction"
          description="MAINT-16. The shared sized dialog: centred from 640px, the full-screen sheet below it. Open any step; Skip, Back and Continue work; the first step embeds the compact appearance picker; the optional last step offers installation (FC-054)."
          height={760}
        />
        <ResponsiveFrame
          name="journal"
          title="Journal"
          description="The gallery, the start of a card, the editor and the finished card, with a server in the page's memory. Invented shows and painted pictures; drafts are kept on this device."
          height={860}
        />
        <ResponsiveFrame
          name="studio"
          title="Studio"
          description="V2.3.5, a proposal. The Journal, ticket stubs and dream festivals in one place, with a server in the page's memory. Invented names and painted pictures. Every design beside each other: ?sheet=tickets and ?sheet=gallery."
          height={860}
        />
        <ResponsiveFrame
          name="dialog-form"
          title="Form dialog"
          description="Header, two-column field grid collapsing to one column on phones, validation message, action footer."
          height={620}
        />
        <ResponsiveFrame
          name="dialog-confirm"
          title="Confirmation dialog"
          description="Destructive confirmation: Cancel is focused first."
          height={320}
        />
        <p className="flex items-center gap-2 text-xs text-muted-foreground"><Check aria-hidden="true" className="size-3.5" />End of kit. Tab through every control to review focus order and indicators.</p>
      </Section>
    </main>
  )
}

const KIT_SHOW = '00000000-0000-4000-8000-00000000c057'
const kitCost = (n: number, category: ShowCost['category'], amount_minor: number, note: string | null): ShowCost => ({
  id: `00000000-0000-4000-8000-00000000c0${n}0`, show_id: KIT_SHOW, user_id: 'kit', category, amount_minor, currency: 'USD', note,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
})

function ExpenseEditorSpecimen() {
  const [costs, setCosts] = useState<ShowCost[]>(() => [kitCost(1, 'ticket', 8550, 'GA, two days'), kitCost(2, 'parking', 2000, null)])
  return (
    <FinancialPrivacyProvider>
      <div className="rounded-card border bg-card p-4"><ExpenseList showId={KIT_SHOW} costs={costs} onChange={setCosts} /></div>
    </FinancialPrivacyProvider>
  )
}

function ProfileEditorSpecimen() {
  const [profile, setProfile] = useState({ display_name: 'Sample Member', avatar_url: null as string | null })
  useEffect(() => {
    const url = profile.avatar_url
    if (url) return () => URL.revokeObjectURL(url)
  }, [profile.avatar_url])

  return (
    <>
      <ProfileAvatarPreview name={profile.display_name} url={profile.avatar_url} />
      <span className="text-sm font-bold">{profile.display_name}</span>
      <EditProfileDialog profile={profile} onSaved={setProfile} save={async (display_name, photo) => ({
        display_name,
        avatar_url: photo === undefined ? profile.avatar_url : photo && URL.createObjectURL(photo),
      })} />
    </>
  )
}
