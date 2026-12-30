'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from '@/components/PressLink'
import { Layers, ListPlus, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'
import { AdminPageActions, AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { AdminFilters } from '@/components/admin/AdminFilters'
import { SeriesAddShowsDialog } from '@/components/SeriesAddShowsDialog'
import { SeriesDialog } from '@/components/SeriesDialog'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CheckboxField } from '@/components/ui/form'
import { IdentityList, IdentityRow, IdentityThumb } from '@/components/ui/identity-row'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import {
  GROUP_SIZE_FILTERS, GROUP_SIZE_LABELS, GROUP_SORTS, GROUP_SORT_LABELS, GROUP_TYPE_FILTERS, GROUP_TYPE_LABELS,
  filterGroups, groupsStart, removalSummary, removeGroups, showCountText, sortGroups,
  type DirectoryGroup, type GroupSizeFilter, type GroupSort, type GroupTypeFilter, type RemovalOutcome,
} from '@/lib/group-directory'
import { addedText } from '@/lib/group-membership'
import { useStartAddress } from '@/lib/hooks/use-start-address'
import { useMay } from '@/lib/hooks/use-admin-status'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { useRememberedIn } from '@/lib/page-memory'
import { seriesPath } from '@/lib/show-share'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import { useLoad } from '@/lib/hooks/use-load'
import { readResponse } from '@/lib/read-response'
import type { SeriesRef } from '@/lib/types'
import './group-management.css'
import '@/components/settings/admin-directory.css'

// MAINT-18 (18E): the directory of every group, for whoever may manage groups; the route asks again. Removal is
// DELETE /api/series/[id], for whoever may also delete them. Removing a group
// keeps every show: nothing is ever selected for removal until the administrator picks it.

const PAGE_SIZE = 50

export default function GroupManagement() {
  return (
    <AdminWorkspaceLayout section="group-management" title="Group Management">
      <Directory />
    </AdminWorkspaceLayout>
  )
}

async function readGroups(signal: AbortSignal): Promise<DirectoryGroup[]> {
  const data = await readResponse<{ groups?: DirectoryGroup[] } | null>(await fetch('/api/series/directory', { cache: 'no-store', signal }), 'load')
  if (!data?.groups) throw new Error('load')
  return data.groups
}

const formatDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
function dateText(group: DirectoryGroup) {
  if (!group.first_date || !group.last_date) return 'No shows yet'
  return group.first_date === group.last_date ? formatDay(group.first_date) : `${formatDay(group.first_date)} – ${formatDay(group.last_date)}`
}

function Directory() {
  const { showToast } = useToast()
  const { load, reload, setData } = useLoad(readGroups)
  const memory = useReturnMemory('admin:groups')
  const mayDelete = useMay('groups.delete')
  const address = useStartAddress()
  useReturnedScroll(memory, load.phase === 'ready')
  const [search, setSearch] = useRememberedIn(memory, 'search', '')
  const [types, setTypes] = useRememberedIn<ReadonlySet<GroupTypeFilter>>(memory, 'types', () => groupsStart(address()).types)
  const [sizes, setSizes] = useRememberedIn<ReadonlySet<GroupSizeFilter>>(memory, 'sizes', () => groupsStart(address()).sizes)
  const [sort, setSort] = useRememberedIn<GroupSort>(memory, 'sort', 'name')
  const [visible, setVisible] = useRememberedIn(memory, 'visible', PAGE_SIZE)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<DirectoryGroup | null>(null)
  /** The group existing shows are being added to: chosen in its row, or the one just created. */
  const [adding, setAdding] = useState<{ id: string; name: string } | null>(null)
  const [removing, setRemoving] = useState<DirectoryGroup[] | null>(null)
  const searchField = useRef<HTMLInputElement>(null)

  const groups = useMemo(() => (load.phase === 'ready' ? load.data : []), [load])
  const shown = useMemo(() => sortGroups(filterGroups(groups, { search, types, sizes }), sort), [groups, search, types, sizes, sort])

  const flip = <T,>(set: ReadonlySet<T>, value: T) => { const next = new Set(set); if (!next.delete(value)) next.add(value); return next }
  const clear = () => { setSearch(''); setTypes(new Set()); setSizes(new Set()); setVisible(PAGE_SIZE) }
  const toggleSelected = (id: string) => setSelected((current) => flip(current, id))

  // The filters stay in the address, so a reload or a shared link opens the same list.
  useEffect(() => {
    const url = new URL(window.location.href)
    url.searchParams.delete('type'); url.searchParams.delete('size')
    for (const type of types) url.searchParams.append('type', type)
    for (const size of sizes) url.searchParams.append('size', size)
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`)
  }, [types, sizes])

  const chosen = groups.filter((group) => selected.has(group.id))

  if (load.phase === 'loading') return <AdminRecordsLoading label="Loading groups" toolbar />
  if (load.phase === 'error') {
    return <ErrorState title="Could not load groups" description="Check your connection and try again." onRetry={reload} />
  }

  const filtered = Boolean(search.trim()) || types.size > 0 || sizes.size > 0
  const toggleType = (type: GroupTypeFilter) => { setTypes(flip(types, type)); setVisible(PAGE_SIZE) }
  const toggleSize = (size: GroupSizeFilter) => { setSizes(flip(sizes, size)); setVisible(PAGE_SIZE) }
  const page = shown.slice(0, visible)

  return (
    <div className="admin-directory-page">
      <AdminPageActions>
        <Button type="button" onClick={() => setCreating(true)}><Plus aria-hidden="true" />Add group</Button>
      </AdminPageActions>
      <div className="admin-toolbar">
        <SearchField ref={searchField} label="Search groups" placeholder="Group name or city" value={search} maxLength={100}
          onValueChange={(value) => { setSearch(value); setVisible(PAGE_SIZE) }} />
        <NativeSelect aria-label="Sort groups" value={sort} onChange={(event) => setSort(event.target.value as GroupSort)}>
          {GROUP_SORTS.map((value) => <option key={value} value={value}>{GROUP_SORT_LABELS[value]}</option>)}
        </NativeSelect>
      <AdminFilters active={[
        ...[...types].map((type) => ({ key: type, label: GROUP_TYPE_LABELS[type], clear: () => toggleType(type) })),
        ...[...sizes].map((size) => ({ key: size, label: GROUP_SIZE_LABELS[size], clear: () => toggleSize(size) })),
      ]}>
      <div className="admin-filter-toolbar">
        <ChipGroup label="Filter groups by type">
          {GROUP_TYPE_FILTERS.map((type) => (
            <FilterChip key={type} selected={types.has(type)} onClick={() => toggleType(type)}>{GROUP_TYPE_LABELS[type]}</FilterChip>
          ))}
        </ChipGroup>
        <ChipGroup label="Filter groups by size">
          {GROUP_SIZE_FILTERS.map((size) => (
            <FilterChip key={size} selected={sizes.has(size)} onClick={() => toggleSize(size)}>{GROUP_SIZE_LABELS[size]}</FilterChip>
          ))}
        </ChipGroup>
      </div>
      </AdminFilters>
      </div>
      <p className="admin-directory-count" role="status">
        {shown.length === groups.length ? `${groups.length} ${groups.length === 1 ? 'group' : 'groups'}` : `${shown.length} of ${groups.length} groups`}
      </p>

      {groups.length === 0 ? (
        <EmptyState icon={Layers} title="No groups yet" description="Tours, festivals and other groups appear here once they are created." actionLabel="Add group" onAction={() => setCreating(true)} />
      ) : shown.length === 0 ? (
        <EmptyState plain icon={Layers} title="No groups match" description="Try a different search or filter." actionLabel={filtered ? 'Clear search and filters' : undefined} onAction={filtered ? clear : undefined} />
      ) : (
        <>
          <IdentityList className="admin-directory">
            {page.map((group) => (
              <GroupRow key={group.id} group={group} checked={selected.has(group.id)} onToggle={mayDelete ? () => toggleSelected(group.id) : undefined}
                onEdit={() => setEditing(group)} onAddShows={() => setAdding(group)} onRemove={mayDelete ? () => setRemoving([group]) : undefined} />
            ))}
          </IdentityList>
          {shown.length > page.length && (
            <Button variant="outline" className="justify-self-center" onClick={() => setVisible(visible + PAGE_SIZE)}>
              Show more ({shown.length - page.length} remaining)
            </Button>
          )}
        </>
      )}

      {chosen.length > 0 && (
        <div className="admin-selection" role="region" aria-label="Selected groups">
          <p role="status">{chosen.length} {chosen.length === 1 ? 'group' : 'groups'} selected</p>
          <Button variant="outline" onClick={() => setSelected(new Set())}>Clear selection</Button>
          <Button variant="destructive" onClick={() => setRemoving(chosen)}><Trash2 aria-hidden="true" />Remove selected…</Button>
        </div>
      )}

      {creating && (
        <SeriesDialog open onOpenChange={setCreating}
          onSaved={(saved: SeriesRef) => {
            reload()
            showToast({ title: 'Group created', description: `“${saved.name}” was created.`, type: 'success', duration: 3000 })
            // A new group is empty, and its shows usually exist already.
            setAdding({ id: saved.id, name: saved.name })
          }} />
      )}
      {adding && (
        <SeriesAddShowsDialog open onOpenChange={(open) => { if (!open) setAdding(null) }} seriesId={adding.id} seriesName={adding.name}
          onAdded={(count) => { reload(); showToast({ title: addedText(count), description: `To “${adding.name}”.`, type: 'success', duration: 3000 }) }} />
      )}
      {editing && (
        <SeriesDialog open onOpenChange={(open) => { if (!open) setEditing(null) }} series={editing}
          onSaved={(saved: SeriesRef) => {
            setData((current) => current.map((group) => group.id === saved.id
              ? { ...group, name: saved.name, type: saved.type, description: saved.description ?? null, artwork_url: saved.artwork_url ?? null } : group))
            showToast({ title: 'Group saved', description: `“${saved.name}” was updated.`, type: 'success', duration: 3000 })
          }} />
      )}
      {removing && (
        <RemoveGroupsDialog groups={removing} onClose={() => setRemoving(null)} returnFocus={() => searchField.current?.focus()}
          onRemoved={(ids) => {
            setData((current) => current.filter((group) => !ids.includes(group.id)))
            setSelected((current) => new Set([...current].filter((id) => !ids.includes(id))))
          }} />
      )}
    </div>
  )
}

function GroupRow({ group, checked, onToggle, onEdit, onAddShows, onRemove }: {
  group: DirectoryGroup
  checked: boolean
  /** Without these two the person may not delete groups. */
  onToggle?: () => void
  onEdit: () => void
  onAddShows: () => void
  onRemove?: () => void
}) {
  const art = group.artwork_url && isTrustedBlobUrl(group.artwork_url) ? group.artwork_url : null
  return (
    <IdentityRow
      thumb={(
        <span className="group-row-lead">
          {onToggle && <CheckboxField label={<span className="sr-only">Select {group.name}</span>} checked={checked} onChange={onToggle} />}
          <IdentityThumb src={art} kind="group" size={36} />
        </span>
      )}
      title={<Link href={seriesPath({ id: group.id, slug: group.slug })} className="hover:underline">{group.name}</Link>}
      meta={(
        <>
          <span className="group-row-meta">{group.type ? GROUP_TYPE_LABELS[group.type] : 'No type'} · {showCountText(group.show_count)} · {dateText(group)}</span>
          <span className="group-row-meta">{group.places.length > 0 ? group.places.join(' · ') : 'No cities'}</span>
          <span className="group-row-flags">
            {group.show_count === 1 && <Badge variant="warning">Single show</Badge>}
            {group.show_count === 0 && <Badge variant="warning">Empty</Badge>}
          </span>
        </>
      )}
      actions={(
        <>
          <Button variant="outline" className="admin-quick" onClick={onAddShows} aria-label={`Add shows to ${group.name}`}><ListPlus aria-hidden="true" />Add shows</Button>
          <Button variant="outline" className="admin-quick" onClick={onEdit} aria-label={`Edit ${group.name}`}><Pencil aria-hidden="true" />Edit</Button>
          {onRemove && <Button variant="outline" className="admin-quick" onClick={onRemove} aria-label={`Remove ${group.name}`}><Trash2 aria-hidden="true" />Remove</Button>}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton type="button" label={`More actions for ${group.name}`} variant="outline" className="admin-menu-only"><MoreHorizontal aria-hidden="true" /></IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onAddShows}><ListPlus aria-hidden="true" />Add shows</DropdownMenuItem>
              <DropdownMenuItem onSelect={onEdit}><Pencil aria-hidden="true" />Edit group</DropdownMenuItem>
              {onRemove && <DropdownMenuItem variant="destructive" onSelect={onRemove}><Trash2 aria-hidden="true" />Remove group…</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    />
  )
}

async function deleteGroup(id: string): Promise<{ ok: boolean; error?: string }> {
  const response = await fetch(`/api/series/${id}`, { method: 'DELETE' })
  if (response.ok) return { ok: true }
  const data = await response.json().catch(() => ({}))
  return { ok: false, error: data.error || 'Could not remove the group.' }
}

/** One confirmation for one or many groups, then each group's own result. Cancel has the initial focus. */
function RemoveGroupsDialog({ groups, onClose, onRemoved, returnFocus }: {
  groups: DirectoryGroup[]
  onClose: () => void
  /** After a removal the row the dialog came from is gone. */
  returnFocus: () => void
  onRemoved: (ids: string[]) => void
}) {
  const { showToast } = useToast()
  const [busy, setBusy] = useState(false)
  const [outcomes, setOutcomes] = useState<RemovalOutcome[] | null>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const removed = useRef(false)
  const summary = removalSummary(groups)

  const confirm = async () => {
    setBusy(true)
    const results = await removeGroups(groups, deleteGroup)
    const done = results.filter((result) => result.ok)
    removed.current = done.length > 0
    setBusy(false)
    // The message below says it when everything worked; the results stay open only when something did not.
    if (done.length === results.length) onClose()
    else setOutcomes(results)
    if (done.length > 0) {
      onRemoved(done.map((result) => result.id))
      showToast({ title: done.length === 1 ? 'Group removed' : 'Groups removed', description: `${done.length} of ${results.length} removed. Their shows were kept.`, type: done.length === results.length ? 'success' : 'info', duration: 5000 })
    }
  }

  const failed = outcomes?.filter((outcome) => !outcome.ok) ?? []
  const noun = groups.length === 1 ? 'group' : 'groups'
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="confirm" busy={busy} onOpenAutoFocus={(event) => { event.preventDefault(); cancelRef.current?.focus() }}
        onCloseAutoFocus={(event) => { if (removed.current) { event.preventDefault(); returnFocus() } }}>
        <DialogHeader>
          <DialogTitle>{outcomes ? 'Removal finished' : `Remove ${groups.length} ${noun}?`}</DialogTitle>
          <DialogDescription>
            {outcomes
              ? `${outcomes.length - failed.length} of ${outcomes.length} removed. Every show stays, with its RSVPs, attendance, expenses and achievements.`
              : `${showCountText(summary.shows)} will be kept. Only the ${noun} ${groups.length === 1 ? 'is' : 'are'} removed; each show stays, with its RSVPs, attendance, expenses and achievements, and simply has no group.${groups.some((group) => group.type === 'festival') ? ' Expenses members recorded for a whole festival are deleted with it, and cannot be restored.' : ''}`}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="group-removal-list" aria-label={outcomes ? 'Results' : 'Groups to remove'}>
            {(outcomes ?? summary.groups.map((group) => ({ ...group, ok: undefined as boolean | undefined }))).map((item) => {
              const outcome = outcomes?.find((entry) => entry.id === item.id)
              const count = summary.groups.find((group) => group.id === item.id)?.show_count ?? 0
              return (
                <li key={item.id} className="group-removal-result" data-ok={outcome ? String(outcome.ok) : undefined}>
                  <span>{item.name}</span>
                  <span>{outcome ? (outcome.ok ? 'Removed' : outcome.error) : showCountText(count)}</span>
                </li>
              )
            })}
          </ul>
          {failed.length > 0 && <Alert tone="danger">{failed.length} {failed.length === 1 ? 'group was' : 'groups were'} not removed and {failed.length === 1 ? 'is' : 'are'} still listed. Nothing else was changed.</Alert>}
        </DialogBody>
        <DialogFooter>
          {outcomes ? (
            <Button type="button" onClick={onClose}>Done</Button>
          ) : (
            <>
              <Button type="button" variant="outline" ref={cancelRef} onClick={onClose} disabled={busy}>Cancel</Button>
              <Button type="button" variant="destructive" loading={busy} onClick={() => void confirm()}>
                {busy ? 'Removing…' : `Remove ${groups.length} ${noun}`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
