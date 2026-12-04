'use client'

import { useState, type ReactNode } from 'react'
import { Music, Plus } from 'lucide-react'
import { PrivacyToggle, FinancialPrivacyProvider } from '@/components/FinancialPrivacy'
import { MerchFilters } from '@/components/MerchFilters'
import { MusicToolbar } from '@/components/MusicToolbar'
import { ProfileTabs } from '@/components/ProfileTabs'
import { ShowActions } from '@/components/ShowActions'
import { ShowAttendance } from '@/components/ShowAttendance'
import { ShowRsvp, type RsvpStatus } from '@/components/ShowRsvp'
import { ShowsToolbar, type ShowSort } from '@/components/ShowsToolbar'
import { ActionButton, Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { CheckboxField, Field } from '@/components/ui/form'
import { Input, Textarea } from '@/components/ui/input'
import { PageTitleBar } from '@/components/ui/page-title-bar'
import { NativeSelect } from '@/components/ui/select'
import { Tabs } from '@/components/ui/tabs'
import { MerchCard } from '@/components/MerchCard'
import { matchesSearch } from '@/lib/search'
import { isCompactCardSurfaceClick } from '@/lib/compact-show-card'
import { syntheticMerch, syntheticRsvps, syntheticShow } from './kit-data'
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
            <CardDescription>Scroll this frame: the header stays put on narrow widths.</CardDescription>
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
  const [sort, setSort] = useState<ShowSort>('soonest')
  const [open, setOpen] = useState(false)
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
          sort={sort}
          onSortChange={setSort}
          filtersOpen={open}
          onFiltersOpenChange={setOpen}
          filtersActive={rsvp !== 'all' || hasGroup}
          hasGroupFilters={hasGroup}
          isCompact={compact}
          onCompactChange={setCompact}
          selectedStatusFilters={status}
          selectedPeopleFilters={people}
          availableAttendees={['Alex', 'Sam', 'Jordan']}
          onStatusFilterToggle={toggle(setStatus)}
          onPeopleFilterToggle={togglePerson}
          onClearAllFilters={() => { setStatus(new Set(['all'])); setPeople(new Set()) }}
        />
      </Tabs>
    </main>
  )
}

function MusicToolbarFrame() {
  const [search, setSearch] = useState('')
  return (
    <main className="music-page">
      <PageTitleBar title="Music" actions={<ActionButton type="button" variant="default"><Plus aria-hidden="true" className="h-4 w-4" />Add Artist</ActionButton>} />
      <MusicToolbar
        manageArtists={<ActionButton type="button"><Music aria-hidden="true" className="h-4 w-4" />Manage Artists</ActionButton>}
        refreshing={false}
        refreshDisabled={false}
        onRefresh={() => {}}
        search={search}
        onSearchChange={setSearch}
        rangeLabel="Last 13 weeks"
      />
    </main>
  )
}

function ProfileNavFrame() {
  const [activePath, setActivePath] = useState('/my-profile/merch')
  return (
    <main className="profile-page">
      <ProfileTabs preview={{ activePath, onSelect: setActivePath }} />
      <Filler count={4} />
    </main>
  )
}

function MerchToolbarFrame() {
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
      <FinancialPrivacyProvider>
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
      </FinancialPrivacyProvider>
    </main>
  )
}

function CardActionsFrame() {
  const [upcoming, setUpcoming] = useState<RsvpStatus | null>(null)
  const [past, setPast] = useState<RsvpStatus | null>('going')
  const [compact, setCompact] = useState<RsvpStatus | null>('maybe')
  const [collapsed, setCollapsed] = useState(true)
  const toggleExpanded = () => setCollapsed(value => !value)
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
        <CardHeader><CardTitle>Compact row</CardTitle><CardDescription>Click the card or use the chevron. RSVP buttons change your response independently.</CardDescription></CardHeader>
        <CardContent>
          <article className="show-row" data-compact="" data-collapsed={collapsed ? '' : undefined}
            onClick={event => {
              if (isCompactCardSurfaceClick(event)) toggleExpanded()
            }}>
            <div className="show-info">
              <div className="show-event">
                <div className="show-summary"><h3 className="show-title">{syntheticShow.title}</h3></div>
                {!collapsed && <div className="show-lineup"><p>Doors open at 7 pm.</p></div>}
              </div>
              <div className="show-community">
                <ShowAttendance rsvps={syntheticRsvps} isPast={false} collapsed={collapsed} />
                <ShowRsvp isPast={false} status={compact} onChange={setCompact} expand={{
                  collapsed,
                  label: `${collapsed ? 'Expand' : 'Collapse'} ${syntheticShow.title}`,
                  onToggle: toggleExpanded,
                }} />
              </div>
            </div>
          </article>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Show action row</CardTitle><CardDescription>Same component as the Shows page (links, calendar, share, overflow menu).</CardDescription></CardHeader>
        <CardContent>
          <ShowActions show={syntheticShow} rsvps={syntheticRsvps} isPast={false} isAdmin hasLineup loading={false}
            onCopyInfo={() => {}} onCopyLink={() => {}} onEdit={() => {}} onDuplicate={() => {}} onDelete={() => {}} />
        </CardContent>
      </Card>
      <div className="merch-grid">
        {syntheticMerch.slice(0, 1).map((item) => <MerchCard key={item.id} item={item} onEdit={() => {}} onDelete={() => {}} />)}
      </div>
    </main>
  )
}

function DialogFormFrame() {
  const [open, setOpen] = useState(false)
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

const frames: Record<FrameName, () => ReactNode> = {
  'page-header': PageHeaderFrame,
  'shows-toolbar': ShowsToolbarFrame,
  'music-toolbar': MusicToolbarFrame,
  'profile-nav': ProfileNavFrame,
  'merch-toolbar': MerchToolbarFrame,
  'card-actions': CardActionsFrame,
  'dialog-form': DialogFormFrame,
  'dialog-confirm': DialogConfirmFrame,
}

export function KitFrame({ name }: { name: FrameName }) {
  const Composition = frames[name]
  return <Composition />
}
