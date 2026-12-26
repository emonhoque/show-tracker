'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown, Pencil, Plus, Trash2 } from 'lucide-react'
import { PrimaryNavigation } from '@/components/AppNavigation'
import { IntroductionSpecimen } from './IntroductionSpecimen'
import { GlobalSearchProvider } from '@/components/search/SearchOpener'
import { PrivacyToggle, FinancialPrivacyProvider, useFinancialPrivacy } from '@/components/FinancialPrivacy'
import { isPriceSort, type MerchSort } from '@/lib/merch'
import { MerchFilters } from '@/components/MerchFilters'
import { MusicToolbar } from '@/components/MusicToolbar'
import { ProfileSections } from '@/components/profile/ProfileSections'
import { ProfileTabs } from '@/components/ProfileTabs'
import '@/components/profile-shell.css'
import { ShowActions } from '@/components/ShowActions'
import { TicketEditorDialog } from '@/components/TicketEditorDialog'
import { GuestQuestion } from '@/components/GuestQuestion'
import { ShowGuests } from '@/components/ShowGuests'
import { TicketQuestion } from '@/components/TicketQuestion'
import { TicketStatusLine } from '@/components/TicketStatusLine'
import { TicketProviderField } from '@/components/TicketProviderField'
import { ShowAttendance } from '@/components/ShowAttendance'
import { ShowPoster } from '@/components/ShowPoster'
import { formatDaysUntilShow, formatShowClock, formatUserTime } from '@/lib/time'
import { ShowRsvp, type RsvpStatus } from '@/components/ShowRsvp'
import { ShowsToolbar, ShowDensityControl, type ShowSort } from '@/components/ShowsToolbar'
import type { TicketFilter } from '@/lib/show-list-filters'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { ActionButton, Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { CheckboxField, Field, Switch } from '@/components/ui/form'
import { Input, Textarea } from '@/components/ui/input'
import { PageTitleBar } from '@/components/ui/page-title-bar'
import { ProgressBar } from '@/components/ui/progress'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Tabs } from '@/components/ui/tabs'
import { ToastProvider, useToast } from '@/components/ui/toast'
import { MerchCard } from '@/components/MerchCard'
import { SeriesCard } from '@/components/SeriesCard'
import { AppearancePicker } from '@/components/AppearancePicker'
import { AdminLinks } from '@/components/settings/AdminLinks'
import { LegalSettingsLinks } from '@/components/settings/LegalSettingsLinks'
import { ResponsiveTitle } from '@/components/ProfileShell'
import { BackToParent } from '@/components/profile/BackToParent'
import { SettingsBoard } from '@/components/settings/SettingsBoard'
import { SettingsLayout, SettingsPanel, settingsTitleBar } from '@/components/settings/SettingsLayout'
import type { CalendarSubscription } from '@/lib/hooks/use-calendar-subscription'
import { administrationSections, isAdministrationSection, settingsSections, type SettingsSection } from '@/lib/settings-sections'
import { ShowCalendar } from '@/components/ShowCalendar'
import { showMonthOf } from '@/lib/show-calendar'
import { matchesSearch } from '@/lib/search'
import { isCompactCardSurfaceClick } from '@/lib/compact-show-card'
import { afterRsvp, noTicket, type MyTicket } from '@/lib/tickets'
import type { RSVPSummary, SeriesRef, Show } from '@/lib/types'
import { AuditEntry } from '@/components/audit/AuditEntry'
import { auditDays } from '@/lib/audit'
import { syntheticAttendanceScenarios, syntheticAttendees, syntheticAuditEvents, syntheticMerch, syntheticRsvps, syntheticShow } from './kit-data'
import type { FrameName } from './frame-names'
import '@/app/shows/shows.css'
import '@/app/music/music.css'
import '@/components/profile-shell.css'

/*
 * Each frame renders ONE composition using the same components, wrappers and
 * page CSS as the real page, with synthetic data and no network calls. The kit
 * embeds them in fixed-width iframes (ResponsiveFrame) so the real media queries
 * apply at phone, tablet and desktop widths. Data-driven actions use local
 * state or inert handlers. Export and download use the synthetic show.
 */

function Filler({ count = 6 }: { count?: number }) {
  return (
    <div className="grid gap-3 pb-8">
      {Array.from({ length: count }, (_, index) => (
        <Card key={index}>
          <CardHeader>
            <CardTitle>Sample content {index + 1}</CardTitle>
            <CardDescription>Scroll this frame: the page heading scrolls naturally with the content.</CardDescription>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Synthetic placeholder text so there is something to scroll underneath the page header.
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

function PageHeaderFrame() {
  return (
    <main className="show-page">
      <PageTitleBar
        title="Shows"
        actions={<Button type="button"><Plus aria-hidden="true" />Add Show</Button>}
      />
      <Filler />
    </main>
  )
}

function ShowsToolbarFrame() {
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming')
  const [query, setQuery] = useState('')
  const [rsvp, setRsvp] = useState('all')
  const [ticket, setTicket] = useState<TicketFilter>('all')
  const [sort, setSort] = useState<ShowSort>('soonest')
  const [open, setOpen] = useState(false)
  const [grouped, setGrouped] = useState(true)
  const [compact, setCompact] = useState(false)
  const [status, setStatus] = useState(new Set(['all']))
  const [people, setPeople] = useState<Set<string>>(new Set())
  const toggle = (setter: typeof setStatus) => (value: string) =>
    setter((current) => {
      if (value === 'all') return new Set(['all'])
      const next = new Set(current)
      next.delete('all')
      if (next.has(value)) next.delete(value)
      else next.add(value)
      return next.size ? next : new Set(['all'])
    })
  const togglePerson = (value: string | null) => setPeople((current) => {
    const next = value === null ? new Set<string>() : new Set(current)
    if (value !== null && !next.delete(value)) next.add(value)
    return next
  })
  const hasGroup = !status.has('all') || people.size > 0
  return (
    <main className="show-page">
      <PageTitleBar title="Shows" actions={<Button type="button"><Plus aria-hidden="true" />Add Show</Button>} />
      <Tabs value={tab} onValueChange={(value) => setTab(value === 'past' ? 'past' : 'upcoming')}>
        <ShowsToolbar
          viewingPast={tab === 'past'}
          searchQuery={query}
          onSearchChange={setQuery}
          myRsvpFilter={rsvp}
          onMyRsvpFilterChange={setRsvp}
          ticketFilter={ticket}
          onTicketFilterChange={setTicket}
          sort={sort}
          onSortChange={setSort}
          filtersOpen={open}
          onFiltersOpenChange={setOpen}
          filtersActive={rsvp !== 'all' || (tab === 'upcoming' && (ticket !== 'all' || hasGroup))}
          hasGroupFilters={hasGroup}
          grouped={grouped}
          onGroupedChange={setGrouped}
          selectedStatusFilters={status}
          selectedPeopleFilters={people}
          availableAttendees={syntheticAttendees}
          onStatusFilterToggle={toggle(setStatus)}
          onPeopleFilterToggle={togglePerson}
          onClearAllFilters={() => { setStatus(new Set(['all'])); setPeople(new Set()) }}
        >
          <div className="show-result-row">
            <p className="show-result">24<span className="show-result-tab"> {tab}</span> shows</p>
            <ShowDensityControl isCompact={compact} onCompactChange={setCompact} />
          </div>
        </ShowsToolbar>
      </Tabs>
    </main>
  )
}

function MusicToolbarFrame() {
  const [view, setView] = useState<'releases' | 'artists'>('releases')
  const [search, setSearch] = useState('')
  return (
    <main className="music-page">
      <PageTitleBar title="Music" actions={<ActionButton type="button" variant="default"><Plus aria-hidden="true" className="h-4 w-4" />Add artist</ActionButton>} />
      <Tabs value={view} onValueChange={(next) => { setView(next === 'artists' ? 'artists' : 'releases'); setSearch('') }}>
        <MusicToolbar
          view={view}
          artistCount={12}
          refreshing={false}
          refreshDisabled={false}
          onRefresh={() => {}}
          search={search}
          onSearchChange={setSearch}
          rangeLabel={view === 'releases' ? '90 days' : 'Tracked for the whole group'}
        />
      </Tabs>
    </main>
  )
}

function ProfileNavFrame() {
  const [activePath, setActivePath] = useState('/profile/merch')
  return (
    <main className="profile-page" data-kind="root">
      <ProfileTabs preview={{ activePath, onSelect: setActivePath }} />
      {/* Phones: the same sections as a list, with facts and before they arrive. */}
      <ProfileSections preview summaries={{
        passport: { venues: 5, cities: 2 },
        badges: { discovered: 15, total: 38, latest: { name: 'Double Digits', artKey: 'shows_10', secret: false } },
        goals: { count: 1, reached: 0, next: { kind: 'shows', target: 14, current: 10, period: 'year', artist: null } },
        bucketList: { open: 3, seen: 1, image: null, next: { artist: 'Sample Artist', startsAt: '2027-02-06T01:00:00Z', timeZone: null } },
        recap: { year: 2026, current: true, shows: 10, image: null },
        merch: { items: 0, image: null },
      }} />
      <div className="mt-6"><ProfileSections preview summaries={null} loading /></div>
      <Filler count={4} />
    </main>
  )
}

function MerchToolbarFrame() {
  return (
    <FinancialPrivacyProvider>
      <MerchToolbarFrameContent />
    </FinancialPrivacyProvider>
  )
}

function MerchToolbarFrameContent() {
  const { revealed } = useFinancialPrivacy()
  const [sort, setSort] = useState<MerchSort>('newest')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [artist, setArtist] = useState('')
  const [signedOnly, setSignedOnly] = useState(false)
  const [customOnly, setCustomOnly] = useState(false)
  const [showLinkedOnly, setShowLinkedOnly] = useState(false)
  const filtered = syntheticMerch.filter((item) =>
    matchesSearch([item.name, item.artist_name, item.show?.title, item.notes], search)
    && (!category || item.category === category)
    && (!artist || item.artist_name === artist)
    && (!signedOnly || item.is_signed)
    && (!customOnly || item.is_custom)
    && (!showLinkedOnly || item.show))
  return (
    <main className="profile-page">
      <MerchFilters
        search={search}
        selectedCategory={category}
        selectedArtist={artist}
        signedOnly={signedOnly}
        customOnly={customOnly}
        showLinkedOnly={showLinkedOnly}
        availableCategories={['shirt', 'vinyl']}
        categoryCounts={{ shirt: 1, vinyl: 1 }}
        availableArtists={syntheticMerch.map((item) => item.artist_name)}
        hasSigned
        hasCustom
        hasShowLinked
        filteredCount={filtered.length}
        totalCount={syntheticMerch.length}
        sort={isPriceSort(sort) && !revealed ? 'newest' : sort}
        hasPrices
        pricesRevealed={revealed}
        onSortChange={setSort}
        onSearchChange={setSearch}
        onCategoryChange={setCategory}
        onArtistChange={setArtist}
        onSignedToggle={setSignedOnly}
        onCustomToggle={setCustomOnly}
        onShowLinkedToggle={setShowLinkedOnly}
        onClearAll={() => {
          setSearch('')
          setCategory('')
          setArtist('')
          setSignedOnly(false)
          setCustomOnly(false)
          setShowLinkedOnly(false)
        }}
        actions={<><PrivacyToggle subject="merch prices" /><ActionButton variant="default"><Plus />Add Item</ActionButton></>}
      />
    </main>
  )
}

function CardActionsFrame() {
  const [upcoming, setUpcoming] = useState<RsvpStatus | null>(null)
  const [past, setPast] = useState<RsvpStatus | null>('going')
  return (
    <main className="show-page grid gap-4 py-4">
      <Card>
        <CardHeader><CardTitle>RSVP</CardTitle><CardDescription>Select the active response again to clear it.</CardDescription></CardHeader>
        <CardContent><ShowRsvp isPast={false} status={upcoming} onChange={setUpcoming} /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>RSVP: past show</CardTitle></CardHeader>
        <CardContent><ShowRsvp isPast status={past} onChange={setPast} /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Show action row</CardTitle><CardDescription>Same component as the Shows page (links, calendar, share, overflow menu).</CardDescription></CardHeader>
        <CardContent>
          <ShowActions show={syntheticShow} isPast={false} isAdmin hasLineup loading={false}
            onCopyInfo={() => {}} onCopyLink={() => {}} onEdit={() => {}} onDuplicate={() => {}} onDelete={() => {}} />
        </CardContent>
      </Card>
      <div className="merch-grid">
        {syntheticMerch.slice(0, 1).map((item) => <MerchCard key={item.id} item={item} onEdit={() => {}} onDelete={() => {}} />)}
      </div>
    </main>
  )
}

/**
 * A show card assembled from the same shared pieces as components/ShowCard.tsx
 * (poster, attendance, personal RSVP controls, action row, Compact surface-click
 * rule). It keeps RSVP state local, because the real card saves through the API.
 */
function KitShowCard({ show, rsvps, isPast = false, compact }: {
  show: Show
  rsvps: RSVPSummary
  isPast?: boolean
  compact: boolean
}) {
  const [status, setStatus] = useState<RsvpStatus | null>(null)
  const [expanded, setExpanded] = useState(false)
  // Local stand-ins for the saved ticket record: the real card persists these through /api/shows/[id]/ticket.
  const [ticket, setTicket] = useState<MyTicket>(noTicket)
  const [questionOpen, setQuestionOpen] = useState(false)
  // Guest attendance (FT-0315): "Bringing any guests?" follows the ticket question; the saved count is a local stand-in too.
  const [guestAsk, setGuestAsk] = useState(false)
  const [guests, setGuests] = useState(0)
  const [editorOpen, setEditorOpen] = useState(false)
  const showQuestion = questionOpen && !ticket.questionResolved && status === 'going' && !isPast
  const showGuestQuestion = guestAsk && !showQuestion && guests === 0 && status === 'going' && !isPast
  const cardShow = { ...show, myTicket: ticket }
  const collapsed = compact && !expanded
  const toggleExpanded = () => setExpanded(value => !value)
  return (
    <article className="show-row" data-compact={compact ? '' : undefined} data-collapsed={collapsed ? '' : undefined}
      onClick={compact ? event => { if (isCompactCardSurfaceClick(event)) toggleExpanded() } : undefined}>
      <ShowPoster src={show.poster_url ?? null} title={show.title} id={show.id} venue={show.venue} city={show.city} />
      <div className="show-info">
        <div className="show-event">
          <header className="show-summary">
            <h2 className="show-title">{show.title}{isPast && <span className="show-past-label">Past</span>}</h2>
            <p className="show-venue">{show.venue} · {show.city}</p>
            <p className="show-when">
              <time className="show-date" dateTime={show.date_time}>
                {formatUserTime(show.date_time, '')}
                {formatShowClock(show.date_time, show.time_local) && <>, <span className="whitespace-nowrap">{formatShowClock(show.date_time, show.time_local)}</span></>}
              </time>
              {!isPast && <span className="show-countdown">{formatDaysUntilShow(show.date_time)}</span>}
            </p>
          </header>
          {!collapsed && <div className="show-lineup"><p>Doors open at 7 pm.</p></div>}
        </div>
        <div className="show-community">
          <ShowAttendance rsvps={rsvps} isPast={isPast} variant={collapsed ? 'compact' : 'detailed'} />
        </div>
        <div className="show-bar">
          <ShowRsvp isPast={isPast} status={status}
            actions={<ShowActions show={cardShow} isPast={isPast} isAdmin={false} hasLineup={false} loading={false} bar withoutMenu={collapsed}
              onCopyInfo={() => {}} onCopyLink={() => {}} onEditTicket={() => setEditorOpen(true)} />}
            onChange={(next) => {
              setStatus(next)
              setQuestionOpen(next === 'going' && !isPast && !ticket.questionResolved)
              setGuestAsk(next === 'going' && !isPast)
              if (next !== 'going') setGuests(0)
              // Mirrors the server: an explicit Not Going resets the shared status and reopens the question; private details stay (DEC-126, DEC-129).
              setTicket((current) => afterRsvp({ myTicket: current }, next).myTicket)
            }}
            expand={compact ? {
            collapsed,
            label: `${collapsed ? 'Expand' : 'Collapse'} ${show.title}`,
            onToggle: toggleExpanded,
          } : undefined}>
            {!isPast && (
              <div className="show-ticket" aria-live="polite">
                {showQuestion && (
                  <TicketQuestion onAnswer={async (answer) => {
                    setTicket((current) => ({ ...current, status: answer === 'yes' ? 'secured' : answer === 'not_yet' ? 'not_yet' : current.status, questionResolved: true }))
                  }} />
                )}
                {showGuestQuestion && <GuestQuestion onAnswer={() => setGuestAsk(false)} onSave={async (count) => { setGuests(count); setGuestAsk(false) }} />}
                {!collapsed && !showQuestion && <TicketStatusLine show={cardShow} ticket={ticket} onEdit={() => setEditorOpen(true)} />}
              </div>
            )}
            {status === 'going' && !showGuestQuestion && (guests > 0 || !collapsed) && <ShowGuests title={show.title} count={guests} onChange={async (count) => setGuests(count)} />}
          </ShowRsvp>
        </div>
        {!isPast && (
          <TicketEditorDialog open={editorOpen} onOpenChange={setEditorOpen} show={cardShow} ticket={ticket}
            save={async (edit) => ({ status: edit.status, providerOverride: edit.providerOverride, accessMethod: edit.accessMethod, questionResolved: true })}
            onSaved={setTicket} />
        )}
      </div>
    </article>
  )
}

function ShowCardsFrame() {
  const [layout, setLayout] = useState<'compact' | 'detailed'>('compact')
  return (
    <main className="show-page grid gap-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-48 text-sm text-muted-foreground">
          Click a Compact card to expand it. Names and photos are synthetic.
        </p>
        <SegmentedControl label="Show layout" value={layout} onValueChange={setLayout}
          options={[{ value: 'detailed', label: 'Detailed' }, { value: 'compact', label: 'Compact' }]} />
      </div>
      <div className="show-list">
        {syntheticAttendanceScenarios.map(scenario => (
          <section key={scenario.id} className="grid gap-2" aria-label={scenario.label}>
            <h3 className="text-xs font-bold tracking-label text-muted-foreground uppercase">{scenario.label}</h3>
            <KitShowCard key={layout} show={scenario.show} rsvps={scenario.rsvps} isPast={scenario.isPast}
              compact={layout === 'compact'} />
          </section>
        ))}
      </div>
    </main>
  )
}

const kitSeries: SeriesRef = { id: 'kit-series', name: 'Sample Festival Weekend', type: 'festival' }
const kitLongSeries: SeriesRef = { id: 'kit-series-long', name: 'An Exceptionally Long Group Name That Must Wrap Instead Of Overflowing Its Card On A Narrow Phone', type: null }

/** The series card of the Shows list: collapsed by default, expanding to the real show cards (here the kit card). */
function SeriesCardFrame() {
  const [open, setOpen] = useState<Record<string, boolean>>({ 'kit-series-long': false, 'kit-series': false })
  const dates = (series: SeriesRef): Show[] => {
    const times = series.type === 'festival'
      ? ['2027-06-12T23:00:00Z', '2027-06-13T02:00:00Z']
      : ['2027-06-12T23:00:00Z', '2027-06-13T23:00:00Z']
    return times.map((time, index) => ({
      ...syntheticShow, id: `${series.id}-${index}`, title: `${syntheticShow.title} · show ${index + 1}`,
      date_time: time, series_id: series.id, series,
    }))
  }
  return (
    <main className="show-page grid gap-4 py-4">
      <div className="show-list">
        {[kitSeries, kitLongSeries].map((series) => (
          <SeriesCard key={series.id} series={series} shows={dates(series)} isPast={false} filtered={series.type === 'festival'}
            expanded={open[series.id] ?? false} onExpandedChange={(expanded) => setOpen((current) => ({ ...current, [series.id]: expanded }))}
            renderShow={(show) => <KitShowCard show={show} rsvps={syntheticRsvps} compact />} />
        ))}
      </div>
    </main>
  )
}

/** The Calendar tab: the real ShowCalendar with a synthetic month, served to it by a stand-in for /api/shows/month. */
function ShowCalendarFrame() {
  const [month, setMonth] = useState(() => showMonthOf(new Date()))
  const [day, setDay] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const original = window.fetch
    window.fetch = async (input, init) => {
      const url = new URL(String(input), window.location.href)
      if (url.pathname !== '/api/shows/month') return original(input, init)
      const requested = url.searchParams.get('month') ?? month
      const at = (dayOfMonth: string, hour: string, id: string, myStatus: Show['myStatus'] = null): Show => ({
        ...syntheticShow, id: `kit-${id}-${requested}`, title: `Sample Night ${id}`, date_time: `${requested}-${dayOfMonth}T${hour}:00:00Z`, myStatus,
      })
      return Response.json({ month: requested, shows: [at('05', '23', 'A', 'going'), at('05', '23', 'B'), at('12', '23', 'C', 'maybe'), at('21', '01', 'D', 'not_going'), at('28', '23', 'E')] })
    }
    queueMicrotask(() => setReady(true))
    return () => { window.fetch = original }
  }, [month])
  if (!ready) return null
  return (
    <main className="show-page grid gap-4 py-4">
      <ShowCalendar month={month} day={day} onMonthChange={(next) => { setMonth(next); setDay(null) }} onDayChange={setDay} />
    </main>
  )
}

function DialogFormFrame() {
  const [open, setOpen] = useState(false)
  const [provider, setProvider] = useState('')
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button className="m-4">Open form dialog</Button></DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add item</DialogTitle>
          <DialogDescription>Header, fields in a responsive grid, then the action footer.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" required><Input placeholder="Tour Tee" /></Field>
          <Field label="Category"><NativeSelect><option>Shirt</option><option>Vinyl</option></NativeSelect></Field>
          <TicketProviderField value={provider} ticketUrl="https://www.ticketmaster.com/event/123" onChange={setProvider} />
          <Field label="Quantity" error="Enter a whole number from 1 to 999."><Input defaultValue="0" inputMode="numeric" /></Field>
          <Field label="Purchase date"><Input type="date" /></Field>
          <Field label="Notes" className="sm:col-span-2"><Textarea rows={3} /></Field>
          <CheckboxField label="Signed" description="Autographed by the artist" className="sm:col-span-2" />
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
          <DialogClose asChild><Button>Save</Button></DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DialogConfirmFrame() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="destructive" className="m-4" onClick={() => setOpen(true)}>Open confirmation dialog</Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Delete Item"
        description={<>Are you sure you want to delete <strong>“Sample Tee”</strong>? This action cannot be undone.</>}
        confirmLabel="Delete Item"
        onConfirm={() => setOpen(false)}
      />
    </>
  )
}

/**
 * MAINT-08.1 theme workshop: one page-like composition of the real primary navigation, page header, show cards
 * (Detailed with a poster, Compact past), actions, status colours, a form and the overlays. The UI Kit loads it
 * once per theme and appearance through ?theme=…&appearance=… (ThemeProvider pins kit frames to that pair).
 */
function ThemeWorkshopFrame() {
  return (
    <GlobalSearchProvider>
      <div className="app-shell">
        <ToastProvider>
          <ThemeWorkshopContent />
        </ToastProvider>
      </div>
    </GlobalSearchProvider>
  )
}

function ThemeWorkshopContent() {
  const { showToast } = useToast()
  const [view, setView] = useState<'upcoming' | 'past'>('upcoming')
  const [query, setQuery] = useState('')
  const [chips, setChips] = useState<Record<string, boolean>>({ going: true })
  const [notify, setNotify] = useState(true)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const posterShow = { ...syntheticShow, poster_url: '/dev-ui-kit/poster.svg' }
  return (
    <>
      <PrimaryNavigation pathname="/shows" member={{ id: 'kit-member', displayName: 'Sample Member', avatarUrl: null }} />
      <main className="show-page grid gap-4 pb-6">
        <PageTitleBar title="Shows" actions={<Button type="button"><Plus aria-hidden="true" />Add Show</Button>} />
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl label="Show list" value={view} onValueChange={setView}
            options={[{ value: 'upcoming', label: 'Upcoming' }, { value: 'past', label: 'Past' }]} />
          <SearchField value={query} onValueChange={setQuery} label="Search shows" placeholder="Search shows" className="min-w-0 flex-1" />
        </div>
        <ChipGroup label="RSVP status">
          {([['going', 'Going'], ['maybe', 'Maybe'], ['not_going', 'Not going']] as const).map(([key, label]) => (
            <FilterChip key={key} selected={Boolean(chips[key])} onClick={() => setChips((current) => ({ ...current, [key]: !current[key] }))}>{label}</FilterChip>
          ))}
        </ChipGroup>
        <div className="show-list">
          <KitShowCard show={posterShow} rsvps={syntheticRsvps} compact={false} />
          <KitShowCard show={syntheticShow} rsvps={syntheticRsvps} compact isPast />
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Actions</CardTitle>
            <CardDescription>Delete keeps its own wording, icon and fill, apart from the primary action.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button>Save</Button>
            <Button variant="outline">Cancel</Button>
            <Button variant="secondary">Tonal</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="destructive"><Trash2 aria-hidden="true" />Delete show</Button>
            <Button variant="link">Open link</Button>
            <Button disabled>Disabled</Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Status</CardTitle></CardHeader>
          <CardContent className="grid gap-3">
            <div className="flex flex-wrap gap-2">
              <Badge variant="success" dot>Going</Badge>
              <Badge variant="warning" dot>Maybe</Badge>
              <Badge dot>Not going</Badge>
              <Badge variant="info">Info</Badge>
              <Badge variant="primary">Primary</Badge>
              <Badge variant="danger" dot>Revoked</Badge>
            </div>
            <Alert tone="success">Invitation created.</Alert>
            <Alert tone="warning">Spotify integration is not configured.</Alert>
            <Alert tone="danger">Could not save your preference. Try again.</Alert>
            <Alert tone="info">You are offline. Some features may be unavailable.</Alert>
            <ProgressBar value={68} label="Badge progress" />
          </CardContent>
        </Card>
        <Card tone="raised">
          <CardContent className="grid gap-1 text-sm">
            <p className="font-semibold">Foreground text on a raised surface</p>
            <p className="text-muted-foreground">Muted text for descriptions and metadata.</p>
            <p className="text-text-subtle">Subtle text for dates and navigation labels.</p>
            <p className="text-primary">Accent text for links and selected states.</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Form</CardTitle></CardHeader>
          <CardContent className="grid gap-4">
            <Field label="Venue" required><Input defaultValue="Sample Hall" /></Field>
            <Field label="Category"><NativeSelect defaultValue="ticket"><option value="ticket">Ticket</option><option value="travel">Travel</option></NativeSelect></Field>
            <Field label="Quantity" error="Enter a whole number from 1 to 999."><Input defaultValue="0" inputMode="numeric" /></Field>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span>Notify me about new releases</span>
              <Switch aria-label="Notify me about new releases" checked={notify} onCheckedChange={setNotify} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Menus, dialogs and notices</CardTitle>
            <CardDescription>Open each one to review the overlay surfaces over the page.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Dialog>
              <DialogTrigger asChild><Button variant="outline">Form dialog</Button></DialogTrigger>
              <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
                <DialogHeader>
                  <DialogTitle>Add expense</DialogTitle>
                  <DialogDescription>Recorded against Sample Show. Amounts stay private to you.</DialogDescription>
                </DialogHeader>
                <Field label="Amount"><Input defaultValue="42.00" inputMode="decimal" /></Field>
                <Field label="Notes"><Textarea rows={2} /></Field>
                <CheckboxField label="Split with the group" />
                <DialogFooter>
                  <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
                  <DialogClose asChild><Button>Save</Button></DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><ActionButton>Menu<ChevronDown /></ActionButton></DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem><Pencil />Edit</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive"><Trash2 />Delete</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="outline" onClick={() => setConfirmOpen(true)}>Delete confirmation</Button>
            <Button variant="outline" onClick={() => showToast({ title: 'Expense added', type: 'success' })}>Notice</Button>
          </CardContent>
        </Card>
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="Delete Sample Show?"
          description="The show, its RSVPs and its expenses are removed for everyone. This cannot be undone."
          confirmLabel="Delete show"
          onConfirm={() => setConfirmOpen(false)}
        />
      </main>
    </>
  )
}

const KIT_PROFILE = { display_name: 'Sample Member', avatar_url: null, pronouns: null, is_admin: true, username: 'sample', bio: 'Front left, every time.' }
const KIT_CALENDAR = {
  state: { kind: 'ready', status: { available: true, active: false, last_fetched_at: null } }, busy: false, error: '', clearError: () => {}, run: async () => false,
} satisfies CalendarSubscription

/** The Settings Board and layout with local state. Only Appearance and Administration need no account. */
function SettingsFrame() {
  const [section, setSection] = useState<SettingsSection | null>(null)
  const shown = section ?? 'account'
  const { title, wideTitle, parent } = settingsTitleBar(section)
  return (
    <main className="profile-page" data-kind="settings" data-back={wideTitle ? undefined : 'wide'}>
      <PageTitleBar title={wideTitle ? <ResponsiveTitle title={title} wideTitle={wideTitle} /> : title} className="profile-title-bar"
        leading={parent && <BackToParent {...parent} onSelect={() => setSection(isAdministrationSection(section) ? 'administration' : null)} />} />
      <SettingsLayout section={section} showAdministration unsaved={['account']} onNavigate={setSection}
        board={<SettingsBoard profile={KIT_PROFILE} showAdministration unsaved={['account']} calendar={KIT_CALENDAR} onNavigate={setSection}
          facts={{ notifications: { inApp: 6, push: 4, quiet: { start: '22:00', end: '08:00' } }, spendingShown: false, nameShared: true }} />}>
        {shown === 'appearance' ? (
          <Card className="settings-card settings-appearance"><AppearancePicker headingId="appearance-heading" /></Card>
        ) : (
          <SettingsPanel section={shown} title={[...settingsSections, ...administrationSections].find(({ id }) => id === shown)!.label}
            description={shown === 'administration' ? 'Manage who can join and the secret badges, and review changes.' : 'This preview has no account, so the category has no controls.'}>
            {shown === 'administration' && <AdminLinks />}
            {shown === 'privacy' && <LegalSettingsLinks />}
          </SettingsPanel>
        )}
      </SettingsLayout>
    </main>
  )
}

/** Audit log entries inside the admin content container, so the narrow comparison layout applies at phone width. */
function AuditLogFrame() {
  return (
    <main className="p-3">
      <div className="settings-admin-content">
        {auditDays(syntheticAuditEvents, new Date(Date.UTC(2027, 2, 6, 23))).map((day) => (
          <section key={day.day}>
            <h3 className="audit-day">{day.label}</h3>
            <ul className="audit-events">
              {day.events.map((event) => <AuditEntry key={event.id} event={event} defaultOpen={event.id === 4} onShowRecord={() => {}} />)}
            </ul>
          </section>
        ))}
      </div>
    </main>
  )
}

const frames: Record<FrameName, () => ReactNode> = {
  'page-header': PageHeaderFrame,
  'shows-toolbar': ShowsToolbarFrame,
  'music-toolbar': MusicToolbarFrame,
  'profile-nav': ProfileNavFrame,
  settings: SettingsFrame,
  'merch-toolbar': MerchToolbarFrame,
  'card-actions': CardActionsFrame,
  'show-cards': ShowCardsFrame,
  'series-card': SeriesCardFrame,
  'show-calendar': ShowCalendarFrame,
  'audit-log': AuditLogFrame,
  'dialog-form': DialogFormFrame,
  'dialog-confirm': DialogConfirmFrame,
  'theme-workshop': ThemeWorkshopFrame,
  introduction: IntroductionFrame,
}

/** The one-time introduction (MAINT-16): open any step; `?step=N` opens it on load. */
function IntroductionFrame() {
  return <div className="m-4"><IntroductionSpecimen /></div>
}

export function KitFrame({ name }: { name: FrameName }) {
  const Composition = frames[name]
  return <Composition />
}
