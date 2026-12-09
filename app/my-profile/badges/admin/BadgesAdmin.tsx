'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Image from 'next/image'
import { AlertTriangle, Archive, ArchiveRestore, Award, Ban, Lock, MoreHorizontal, Music, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { ConfirmDialog, DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Field } from '@/components/ui/form'
import { IdentityList, IdentityRow } from '@/components/ui/identity-row'
import { Input, Textarea } from '@/components/ui/input'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import '@/components/settings/admin-directory.css'
import './badges-admin.css'

// MAINT-19C: the secret badge catalog is the page; creating a badge happens in its own dialog. Every action is checked by
// the server (requireAdmin) and the database lifecycle (MIG-040, MIG-048). Edit keeps awards, Archive stops new unlocks
// and keeps awards, Restore resumes them, Delete is only for a badge never awarded, Revoke (MAINT-19F) removes every
// award and keeps the badge archived, and Reactivate (MIG-049) is the one deliberate way back from a revocation: the badge
// becomes active again and members earn it afresh through the ordinary evaluation (no award is restored).

type BadgeScope = 'lifetime' | 'year'
type BadgeStatus = 'active' | 'archived' | 'revoked'
type Sort = 'name' | 'newest' | 'earned'

interface BadgeDefinition {
  id: string
  key: string
  spotify_id: string
  name: string
  description: string
  image_url: string | null
  scope: BadgeScope
  created_at: string
  /** Archived: no new awards; earned ones stay with their holders. */
  archived_at: string | null
  /** Revoked (MIG-048): every award removed and archived, until an administrator reactivates it (MIG-049). */
  revoked_at: string | null
  revoked_reason: string | null
  /** Ever awarded: the artist and unlock type are fixed, and the badge can be archived but not deleted. */
  locked: boolean
  /** Current awards (the badge and its merch version, every yearly edition) and distinct holders; absent if unread. */
  awards?: number
  members?: number
}

interface SpotifyArtist {
  id: string
  name: string
  images: Array<{ url: string; height: number; width: number }>
}

const SCOPE_LABELS: Record<BadgeScope, string> = { lifetime: 'Lifetime', year: 'Yearly' }
const STATUS_LABELS: Record<BadgeStatus, string> = { active: 'Active', archived: 'Archived', revoked: 'Revoked' }
const SORT_LABELS: Record<Sort, string> = { name: 'Name A–Z', newest: 'Newest first', earned: 'Most earned' }
const LOCK_EXPLANATION = 'Artist and unlock type are locked because members have earned this badge.'

const statusOf = (definition: BadgeDefinition): BadgeStatus =>
  definition.revoked_at ? 'revoked' : definition.archived_at ? 'archived' : 'active'
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

function pickImage(images: SpotifyArtist['images']): string | null {
  return (images.findLast((image) => image.width >= 200 || image.height >= 200) ?? images.at(-1))?.url ?? null
}

function ArtistArtwork({ url }: { url: string | null }) {
  return url ? (
    <Image unoptimized src={'/api/image-proxy?url=' + encodeURIComponent(url)}
      alt="" width={40} height={40} className="size-10 shrink-0 rounded-control object-cover" />
  ) : (
    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-control bg-muted text-muted-foreground">
      <Music className="size-4" />
    </span>
  )
}

function BadgeFields({
  name,
  description,
  scope = 'lifetime',
  nameRef,
  scopeLocked = false,
  onNameChange,
  onDescriptionChange,
  onScopeChange,
}: {
  name: string
  description: string
  scope?: BadgeScope
  nameRef?: React.Ref<HTMLInputElement>
  scopeLocked?: boolean
  onNameChange: (value: string) => void
  onDescriptionChange: (value: string) => void
  onScopeChange: (value: BadgeScope) => void
}) {
  return (
    <>
      <Field label="Badge name" required>
        <Input ref={nameRef} name="name" value={name} onChange={(e) => onNameChange(e.target.value)} required maxLength={100} />
      </Field>
      <Field label="Description" required>
        <Textarea name="description" value={description} onChange={(e) => onDescriptionChange(e.target.value)} required maxLength={300} rows={2} />
      </Field>
      <Field label="Unlock type" description={scopeLocked
        ? LOCK_EXPLANATION
        : 'Lifetime badges unlock once. Yearly badges can unlock each year the artist is seen.'}>
        <NativeSelect name="scope" value={scope} disabled={scopeLocked}
          onChange={(e) => onScopeChange(e.target.value === 'year' ? 'year' : 'lifetime')}>
          <option value="lifetime">Lifetime</option>
          <option value="year">Yearly</option>
        </NativeSelect>
      </Field>
    </>
  )
}

export default function BadgesAdminPage() {
  return (
    <AdminWorkspaceLayout section="secret-badges" title="Secret badges" description="Manage the badges members unlock by seeing selected artists live or owning their merch.">
      <BadgeWorkspace />
    </AdminWorkspaceLayout>
  )
}

function BadgeWorkspace() {
  const { showToast } = useToast()
  const [definitions, setDefinitions] = useState<BadgeDefinition[]>([])
  const [countsAvailable, setCountsAvailable] = useState(true)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [scopes, setScopes] = useState<ReadonlySet<BadgeScope>>(new Set())
  const [statuses, setStatuses] = useState<ReadonlySet<BadgeStatus>>(new Set())
  const [sort, setSort] = useState<Sort>('name')
  const [archiving, setArchiving] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [editTarget, setEditTarget] = useState<BadgeDefinition | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<BadgeDefinition | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [revokeTarget, setRevokeTarget] = useState<BadgeDefinition | null>(null)
  const [reactivateTarget, setReactivateTarget] = useState<BadgeDefinition | null>(null)
  const latestLoad = useRef(0)
  const actionTrigger = useRef<HTMLElement | null>(null)
  const recordsSearch = useRef<HTMLInputElement>(null)
  const createButton = useRef<HTMLButtonElement>(null)

  const fetchDefinitions = useCallback(async (signal?: AbortSignal) => {
    const load = ++latestLoad.current
    const isCurrent = () => load === latestLoad.current && !signal?.aborted
    setLoading(true)
    setLoadFailed(false)
    try {
      const response = await fetch('/api/badges/admin', { signal, cache: 'no-store' })
      if (!response.ok) throw new Error('Could not load definitions')
      const data = await response.json()
      if (isCurrent()) {
        setDefinitions(data.definitions ?? [])
        setCountsAvailable(data.counts !== false)
      }
    } catch {
      if (isCurrent()) setLoadFailed(true)
    } finally {
      if (isCurrent()) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const request = new AbortController()
    queueMicrotask(() => {
      if (!request.signal.aborted) void fetchDefinitions(request.signal)
    })
    return () => request.abort()
  }, [fetchDefinitions])

  async function deleteBadge() {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    setDeleteError('')
    try {
      const response = await fetch('/api/badges/admin', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: deleteTarget.id }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        setDeleteError(data.error || 'Could not delete badge. Try again.')
        return
      }
      setDefinitions((current) => current.filter((definition) => definition.id !== deleteTarget.id))
      actionTrigger.current = null
      setDeleteTarget(null)
      showToast({ title: 'Badge deleted', type: 'success' })
      void fetchDefinitions()
    } catch {
      setDeleteError('Could not delete badge. Check your connection and try again.')
    } finally {
      setDeleting(false)
    }
  }

  async function setArchived(definition: BadgeDefinition, archived: boolean) {
    if (archiving) return
    setArchiving(definition.id)
    try {
      const response = await fetch('/api/badges/admin', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: definition.id, archived }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        showToast({ title: archived ? 'Could not archive badge' : 'Could not restore badge', description: data.error, type: 'error' })
        return
      }
      showToast({
        title: archived ? 'Badge archived' : 'Badge restored',
        description: archived ? 'Members keep it if they earned it; nobody new can.' : 'Members can earn it again.',
        type: 'success',
      })
      void fetchDefinitions()
    } catch {
      showToast({ title: 'Could not update badge', description: 'Check your connection and try again.', type: 'error' })
    } finally {
      setArchiving(null)
    }
  }

  function returnToRecord(event: Event) {
    event.preventDefault()
    const target = actionTrigger.current?.isConnected ? actionTrigger.current : recordsSearch.current
    target?.focus()
  }

  const flip = <T,>(set: ReadonlySet<T>, value: T) => { const next = new Set(set); if (!next.delete(value)) next.add(value); return next }
  const clearFilters = () => { setQuery(''); setScopes(new Set()); setStatuses(new Set()); recordsSearch.current?.focus() }

  const records = useMemo(() => {
    const term = query.trim().toLowerCase()
    const shown = definitions.filter((definition) =>
      (scopes.size === 0 || scopes.has(definition.scope)) &&
      (statuses.size === 0 || statuses.has(statusOf(definition))) &&
      (!term || [definition.name, definition.description, definition.key].some((text) => text.toLowerCase().includes(term))))
    const byName = (a: BadgeDefinition, b: BadgeDefinition) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    return shown.sort(sort === 'newest' ? (a, b) => b.created_at.localeCompare(a.created_at) || byName(a, b)
      : sort === 'earned' ? (a, b) => (b.members ?? 0) - (a.members ?? 0) || (b.awards ?? 0) - (a.awards ?? 0) || byName(a, b)
      : byName)
  }, [definitions, query, scopes, statuses, sort])

  const filtered = Boolean(query.trim()) || scopes.size > 0 || statuses.size > 0
  const opener = (definition: BadgeDefinition, open: (definition: BadgeDefinition) => void) => () => {
    actionTrigger.current = document.querySelector<HTMLElement>(`[data-badge-actions="${definition.id}"]`)
    open(definition)
  }

  return (
    <div className="badge-catalog">
      <div className="badge-catalog-head">
        <p className="badge-catalog-intro">Hidden from members until they earn them.</p>
        <Button ref={createButton} type="button" onClick={() => setCreating(true)}><Plus aria-hidden="true" />Create badge</Button>
      </div>
      <div className="badge-catalog-controls">
        <SearchField ref={recordsSearch} label="Search badge catalog" placeholder="Name, description or key" value={query} maxLength={100} onValueChange={setQuery} />
        <NativeSelect aria-label="Sort badges" value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
          {(Object.keys(SORT_LABELS) as Sort[]).filter((value) => value !== 'earned' || countsAvailable)
            .map((value) => <option key={value} value={value}>{SORT_LABELS[value]}</option>)}
        </NativeSelect>
      </div>
      <div className="admin-filter-toolbar">
        <ChipGroup label="Filter by unlock type">
          {(['lifetime', 'year'] as const).map((value) => (
            <FilterChip key={value} selected={scopes.has(value)} onClick={() => setScopes(flip(scopes, value))}>{SCOPE_LABELS[value]}</FilterChip>
          ))}
        </ChipGroup>
        <ChipGroup label="Filter by status">
          {(['active', 'archived', 'revoked'] as const).map((value) => (
            <FilterChip key={value} selected={statuses.has(value)} onClick={() => setStatuses(flip(statuses, value))}>{STATUS_LABELS[value]}</FilterChip>
          ))}
        </ChipGroup>
      </div>
      {!loading && !loadFailed && definitions.length > 0 && (
        <p className="badge-catalog-count" role="status">
          {records.length === definitions.length ? plural(definitions.length, 'badge') : `${records.length} of ${plural(definitions.length, 'badge')}`}
        </p>
      )}
      {!countsAvailable && <Alert tone="warning">How many members earned each badge could not be read right now, so it is not shown.</Alert>}

      <div aria-busy={loading}>
        {loadFailed && <ErrorState title="Could not load badges" onRetry={() => void fetchDefinitions()} />}
        {loading && definitions.length === 0 && <AdminRecordsLoading label="Loading badge catalog" />}
        {!loading && !loadFailed && records.length === 0 && (
          <EmptyState icon={Award}
            title={definitions.length === 0 ? 'No secret badges yet' : 'No matching badges'}
            description={definitions.length === 0 ? 'Create the first badge from an artist on Spotify.' : 'Try another name, unlock type or status.'}
            actionLabel={definitions.length === 0 ? 'Create badge' : filtered ? 'Clear search and filters' : undefined}
            onAction={definitions.length === 0 ? () => setCreating(true) : clearFilters}
          />
        )}
        {records.length > 0 && (
          <IdentityList className="admin-directory badge-catalog-list">
            {records.map((definition) => (
              <BadgeRow key={definition.id} definition={definition} busy={archiving === definition.id}
                onEdit={opener(definition, setEditTarget)}
                onArchive={() => void setArchived(definition, !definition.archived_at)}
                onDelete={opener(definition, (target) => { setDeleteError(''); setDeleteTarget(target) })}
                onRevoke={opener(definition, setRevokeTarget)}
                onReactivate={opener(definition, setReactivateTarget)} />
            ))}
          </IdentityList>
        )}
      </div>

      <CreateBadgeDialog open={creating} onClose={() => setCreating(false)} returnFocus={() => createButton.current?.focus()}
        definitions={definitions}
        onReactivate={(definition) => { setCreating(false); setReactivateTarget(definition) }}
        onCreated={() => { showToast({ title: 'Badge created', type: 'success' }); void fetchDefinitions() }} />
      {editTarget && (
        <EditBadgeDialog definition={editTarget} onClose={() => setEditTarget(null)} onCloseAutoFocus={returnToRecord}
          onSaved={() => { showToast({ title: 'Badge updated', type: 'success' }); void fetchDefinitions() }} />
      )}
      <ConfirmDialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open && !deleting) setDeleteTarget(null) }}
        title="Delete secret badge?" description={<><strong className="[overflow-wrap:anywhere]">{deleteTarget?.name}</strong> will be removed. This cannot be undone.</>}
        confirmLabel="Delete badge" loadingLabel="Deleting…" loading={deleting} error={deleteError}
        onConfirm={deleteBadge} onCloseAutoFocus={returnToRecord}
      />
      {revokeTarget && (
        <RevokeBadgeDialog definition={revokeTarget} onClose={() => setRevokeTarget(null)} onCloseAutoFocus={returnToRecord}
          onRevoked={(result) => {
            showToast({
              title: result.already ? 'Badge was already revoked' : 'Badge revoked',
              description: result.already ? 'Nothing else changed.'
                : `${plural(result.awards, 'award')} removed from ${plural(result.members, 'member')}. It stays revoked until an administrator reactivates it.`,
              type: 'success',
              duration: 6000,
            })
            void fetchDefinitions()
          }} />
      )}
      {reactivateTarget && (
        <ReactivateBadgeDialog definition={reactivateTarget} onClose={() => setReactivateTarget(null)} onCloseAutoFocus={returnToRecord}
          onReactivated={(reactivated) => {
            showToast({
              title: reactivated ? 'Badge reactivated' : 'Badge was already active',
              description: reactivated
                ? 'Members who qualify will earn it again the next time their achievements are checked.'
                : 'Nothing changed.',
              type: 'success',
              duration: 6000,
            })
            void fetchDefinitions()
          }} />
      )}
    </div>
  )
}

function BadgeRow({ definition, busy, onEdit, onArchive, onDelete, onRevoke, onReactivate }: {
  definition: BadgeDefinition
  busy: boolean
  onEdit: () => void
  onArchive: () => void
  onDelete: () => void
  onRevoke: () => void
  onReactivate: () => void
}) {
  const status = statusOf(definition)
  const earned = definition.members !== undefined && definition.awards !== undefined
  return (
    <IdentityRow
      className="badge-row"
      thumb={(
        <span className="badge-row-medal" data-status={status}>
          <AchievementMedal secret="earned" secretArtwork={{ kind: 'artist', customUrl: definition.image_url }} size={48} />
        </span>
      )}
      title={definition.name}
      meta={(
        <>
          <span className="badge-row-description">{definition.description}</span>
          <span className="badge-row-flags">
            <Badge variant={definition.scope === 'year' ? 'info' : 'neutral'}>{SCOPE_LABELS[definition.scope]}</Badge>
            {status === 'archived' && <Badge variant="warning">Archived</Badge>}
            {status === 'revoked' && <Badge variant="danger"><Ban aria-hidden="true" />Revoked</Badge>}
            {definition.locked && (
              <Badge variant="outline" title={LOCK_EXPLANATION}>
                <Lock aria-hidden="true" />Locked<span className="sr-only">: {LOCK_EXPLANATION}</span>
              </Badge>
            )}
            {earned && (
              <span className="badge-row-earned">
                {status === 'revoked' ? 'No awards' : definition.awards === 0 ? 'Not earned yet'
                  : `Earned by ${plural(definition.members!, 'member')}${definition.awards !== definition.members ? ` · ${plural(definition.awards!, 'award')}` : ''}`}
              </span>
            )}
          </span>
        </>
      )}
      actions={(
        <>
          <Button type="button" variant="outline" onClick={onEdit} aria-label={`Edit ${definition.name}`}><Pencil aria-hidden="true" />Edit</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton type="button" variant="outline" label={`More actions for ${definition.name}`} loading={busy}
                data-badge-actions={definition.id}>
                {!busy && <MoreHorizontal aria-hidden="true" />}
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {status === 'active' && <DropdownMenuItem onSelect={onArchive}><Archive aria-hidden="true" />Archive (stop new unlocks)</DropdownMenuItem>}
              {status === 'archived' && <DropdownMenuItem onSelect={onArchive}><ArchiveRestore aria-hidden="true" />Restore (allow unlocks again)</DropdownMenuItem>}
              {/* Reactivate is not Restore: it ends a revocation and lets members earn the badge afresh. */}
              {status === 'revoked' && <DropdownMenuItem onSelect={onReactivate}><RotateCcw aria-hidden="true" />Reactivate badge…</DropdownMenuItem>}
              {(!definition.locked || status !== 'revoked') && <DropdownMenuSeparator />}
              {/* A badge members have earned is archived or revoked instead (MIG-040 refuses its deletion). */}
              {!definition.locked && (
                <DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 aria-hidden="true" />Delete badge…</DropdownMenuItem>
              )}
              {definition.locked && status !== 'revoked' && (
                <DropdownMenuItem variant="destructive" onSelect={onRevoke}><Ban aria-hidden="true" />Revoke from all members…</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    />
  )
}

function CreateBadgeDialog({ open, onClose, onCreated, returnFocus, definitions, onReactivate }: {
  open: boolean
  onClose: () => void
  onCreated: () => void
  returnFocus: () => void
  definitions: readonly BadgeDefinition[]
  /** The artist's badge was revoked: reactivating it replaces creating another. */
  onReactivate: (definition: BadgeDefinition) => void
}) {
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<SpotifyArtist[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const [artist, setArtist] = useState<SpotifyArtist | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [scope, setScope] = useState<BadgeScope>('lifetime')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  /** The badge the server named when it refused a duplicate (another administrator may have made it a moment ago). */
  const [named, setNamed] = useState<{ id: string; name: string; revoked: boolean } | null>(null)
  const artistSearch = useRef<HTMLInputElement>(null)
  const badgeName = useRef<HTMLInputElement>(null)
  const dirty = artist !== null || Boolean(searchQuery.trim())
  const found = artist ? definitions.find((definition) => definition.spotify_id === artist.id) : undefined
  const existing = found ? { id: found.id, name: found.name, revoked: found.revoked_at !== null, archived: found.archived_at !== null } : named ? { ...named, archived: false } : null

  const reset = () => {
    setSearchQuery(''); setSearchResults(null); setSearchFailed(false); setArtist(null); setNamed(null)
    setName(''); setDescription(''); setScope('lifetime'); setError(''); setDiscardOpen(false)
  }
  const close = () => { reset(); onClose() }
  const requestClose = () => {
    if (saving) return
    if (dirty) setDiscardOpen(true)
    else close()
  }

  async function searchArtists() {
    if (searching || !searchQuery.trim()) return
    setSearching(true)
    setSearchFailed(false)
    setSearchResults(null)
    try {
      const response = await fetch('/api/artists/search?q=' + encodeURIComponent(searchQuery))
      if (!response.ok) throw new Error('Artist search failed')
      const data = await response.json()
      setSearchResults(data.artists ?? [])
    } catch {
      setSearchFailed(true)
    } finally {
      setSearching(false)
    }
  }

  function choose(chosen: SpotifyArtist) {
    setArtist(chosen)
    setSearchResults(null)
    setName(chosen.name + ' Award')
    setDescription('Saw ' + chosen.name + ' live')
    setScope('lifetime')
    setError('')
    setNamed(null)
    requestAnimationFrame(() => badgeName.current?.focus())
  }

  function changeArtist() {
    setArtist(null)
    setNamed(null)
    requestAnimationFrame(() => artistSearch.current?.focus())
  }

  async function create() {
    if (!artist || saving) return
    if (!name.trim() || !description.trim()) {
      setError('Enter a badge name and description.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const response = await fetch('/api/badges/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spotify_id: artist.id, image_url: pickImage(artist.images), name: name.trim(), description: description.trim(), scope }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        if (response.status === 409 && data.existing?.id) {
          setNamed({ id: data.existing.id, name: data.existing.name, revoked: data.existing.revoked === true })
          return
        }
        setError(data.error || 'Try creating the badge again.')
        return
      }
      close()
      onCreated()
    } catch {
      setError('Check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (!next) requestClose() }}>
        <DialogContent size="form" busy={saving}
          onOpenAutoFocus={(event) => { event.preventDefault(); artistSearch.current?.focus() }}
          onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus() }}
          onEscapeKeyDown={(event) => { if (dirty) { event.preventDefault(); setDiscardOpen(true) } }}
          onInteractOutside={(event) => { if (dirty) { event.preventDefault(); setDiscardOpen(true) } }}>
          <DialogHeader>
            <DialogTitle>Create a secret badge</DialogTitle>
            <DialogDescription>{artist ? 'Name the badge and choose how often it can unlock.' : 'Find the artist on Spotify to start a badge.'}</DialogDescription>
          </DialogHeader>
          {!artist ? (
            <DialogBody>
              <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void searchArtists() }}>
                <SearchField ref={artistSearch} label="Search artists on Spotify" placeholder="Artist name" wrapperClassName="flex-1"
                  value={searchQuery} onValueChange={(value) => {
                    if (searching) return
                    setSearchQuery(value)
                    setSearchResults(null)
                    setSearchFailed(false)
                  }} readOnly={searching} />
                <Button type="submit" variant="outline" disabled={!searchQuery.trim()} loading={searching}>Search</Button>
              </form>
              {searchFailed && <Alert tone="danger">Could not search Spotify. Try searching again.</Alert>}
              {searchResults?.length === 0 && <p role="status" className="text-sm text-muted-foreground">No artists found. Try another name.</p>}
              {Boolean(searchResults?.length) && (
                <ul aria-label="Spotify results" className="focus-inset-stack max-h-72 divide-y divide-border overflow-y-auto rounded-card border border-border">
                  {searchResults?.map((result) => (
                    <li key={result.id}>
                      <Button type="button" variant="ghost" className="h-auto min-h-11 w-full justify-start gap-3 whitespace-normal px-2 py-1.5 text-left"
                        onClick={() => choose(result)}>
                        <ArtistArtwork url={pickImage(result.images)} />
                        <span className="min-w-0 [overflow-wrap:anywhere]">{result.name}</span>
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </DialogBody>
          ) : (
            <form onSubmit={(event) => { event.preventDefault(); void create() }}>
              <DialogBody>
                <div className="flex items-center gap-2 border-b border-border pb-3">
                  <ArtistArtwork url={pickImage(artist.images)} />
                  <p className="min-w-0 flex-1 text-sm font-bold [overflow-wrap:anywhere]">{artist.name}</p>
                  <Button type="button" variant="ghost" size="sm" onClick={changeArtist} disabled={saving}>Change artist</Button>
                </div>
                {existing ? (
                  <Alert tone={existing.revoked ? 'warning' : 'info'}>
                    {existing.revoked ? (
                      <>
                        A badge for this artist, <strong className="[overflow-wrap:anywhere]">{existing.name}</strong>, was revoked. Reactivate it to let
                        members earn it again; a second badge for the same artist cannot be created.
                      </>
                    ) : (
                      <>
                        <strong className="[overflow-wrap:anywhere]">{existing.name}</strong> already exists for this artist{existing.archived ? ' and is archived. Restore it from the catalog to let members unlock it again' : ''}.
                        A second badge for the same artist cannot be created.
                      </>
                    )}
                  </Alert>
                ) : (
                  <BadgeFields nameRef={badgeName} name={name} description={description} scope={scope}
                    onNameChange={setName} onDescriptionChange={setDescription} onScopeChange={setScope} />
                )}
              </DialogBody>
              <DialogFooter error={error}>
                <Button type="button" variant="outline" disabled={saving} onClick={requestClose}>Cancel</Button>
                {existing?.revoked ? (
                  <Button type="button" onClick={() => {
                    const target = definitions.find((definition) => definition.id === existing.id)
                    if (target) { reset(); onReactivate(target) }
                  }} disabled={!definitions.some((definition) => definition.id === existing.id)}>
                    <RotateCcw aria-hidden="true" />Reactivate “{existing.name}”
                  </Button>
                ) : (
                  <Button type="submit" loading={saving} disabled={Boolean(existing)}>{saving ? 'Creating…' : 'Create badge'}</Button>
                )}
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen} subject="badge" onDiscard={close} />
    </>
  )
}

function EditBadgeDialog({ definition, onClose, onSaved, onCloseAutoFocus }: {
  definition: BadgeDefinition
  onClose: () => void
  onSaved: () => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const [name, setName] = useState(definition.name)
  const [description, setDescription] = useState(definition.description)
  const [scope, setScope] = useState<BadgeScope>(definition.scope)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [discardOpen, setDiscardOpen] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const dirty = name.trim() !== definition.name || description.trim() !== definition.description ||
    (!definition.locked && scope !== definition.scope)

  const requestClose = () => {
    if (saving) return
    if (dirty) setDiscardOpen(true)
    else onClose()
  }

  async function save() {
    if (saving) return
    if (!name.trim() || !description.trim()) {
      setError('Enter a badge name and description.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const response = await fetch('/api/badges/admin', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // A locked unlock type is not sent, so it is never a change.
        body: JSON.stringify({ id: definition.id, name: name.trim(), description: description.trim(), ...(definition.locked ? {} : { scope }) }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        setError(data.error || 'Try saving the badge again.')
        return
      }
      onClose()
      onSaved()
    } catch {
      setError('Check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) requestClose() }}>
        <DialogContent size="form" busy={saving} onCloseAutoFocus={onCloseAutoFocus}
          onOpenAutoFocus={(event) => { event.preventDefault(); nameRef.current?.focus() }}
          onEscapeKeyDown={(event) => { if (dirty) { event.preventDefault(); setDiscardOpen(true) } }}
          onInteractOutside={(event) => { if (dirty) { event.preventDefault(); setDiscardOpen(true) } }}>
          <DialogHeader>
            <DialogTitle>Edit secret badge</DialogTitle>
            <DialogDescription>Update the label, description, or how often the badge can unlock. Members keep the badge if they earned it.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => { event.preventDefault(); void save() }}>
            <DialogBody>
              <BadgeFields nameRef={nameRef} name={name} description={description} scope={scope} scopeLocked={definition.locked}
                onNameChange={setName} onDescriptionChange={setDescription} onScopeChange={setScope} />
              <p className="text-xs text-muted-foreground">Badge key <span className="font-mono [overflow-wrap:anywhere]">{definition.key}</span> (never changes)</p>
              {definition.revoked_at && (
                <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Revoked {new Date(definition.revoked_at).toLocaleString()}{definition.revoked_reason ? `: ${definition.revoked_reason}` : ''}</p>
              )}
            </DialogBody>
            <DialogFooter error={error}>
              <Button type="button" variant="outline" disabled={saving} onClick={requestClose}>Cancel</Button>
              <Button type="submit" loading={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen} subject="badge" onDiscard={onClose} />
    </>
  )
}

/**
 * MAINT-19F: revoking is global and permanent, so the confirmation shows fresh counts, needs a reason for the audit
 * record and the badge name typed in full. If the counts change before it runs, the server refuses and the new counts
 * are shown for a second look.
 */
function RevokeBadgeDialog({ definition, onClose, onRevoked, onCloseAutoFocus }: {
  definition: BadgeDefinition
  onClose: () => void
  onRevoked: (result: { awards: number; members: number; already: boolean }) => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const [counts, setCounts] = useState<{ awards: number; members: number } | null>(null)
  const [countError, setCountError] = useState(false)
  const [changed, setChanged] = useState(false)
  const [reason, setReason] = useState('')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const nameMatches = typed.trim().toLocaleLowerCase() === definition.name.trim().toLocaleLowerCase()
  const ready = counts !== null && nameMatches && reason.trim().length >= 3 && !busy

  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/badges/admin/revocation?id=${definition.id}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || typeof data?.awards !== 'number') throw new Error('counts')
        setCounts({ awards: data.awards, members: data.members })
        setCountError(false)
      })
      .catch(() => { if (!controller.signal.aborted) setCountError(true) })
    return () => controller.abort()
  }, [definition.id, attempt])

  async function revoke() {
    if (!ready || !counts) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/badges/admin/revocation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: definition.id, reason: reason.trim(), confirmation: typed.trim(), expected_awards: counts.awards, expected_members: counts.members }),
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 409 && data.stale) {
        if (typeof data.awards === 'number') setCounts({ awards: data.awards, members: data.members })
        else setAttempt((n) => n + 1)
        setChanged(true)
        setTyped('')
        return
      }
      if (!response.ok) {
        setError(data.error || 'Could not revoke the badge. Try again.')
        return
      }
      onClose()
      onRevoked({ awards: data.awards ?? 0, members: data.members ?? 0, already: data.already_revoked === true })
    } catch {
      setError('Could not revoke the badge. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy} onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={(event) => { event.preventDefault(); cancelRef.current?.focus() }}>
        <DialogHeader>
          <div className="flex items-center gap-2">
            <AlertTriangle aria-hidden="true" className="size-5 shrink-0 text-danger" />
            <DialogTitle>Revoke “{definition.name}” from every member?</DialogTitle>
          </div>
          <DialogDescription>This is not archiving. It removes the badge from everyone who earned it. The removed awards are not restored later.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => { event.preventDefault(); void revoke() }}>
          <DialogBody>
            {changed && <Alert tone="warning">The number of awards changed since you opened this. Check the new numbers, then type the name again.</Alert>}
            {countError ? (
              <ErrorState title="Could not count the awards" description="Revoking needs the current numbers." onRetry={() => setAttempt((n) => n + 1)} />
            ) : (
              <dl className="badge-revoke-figures" aria-busy={counts === null}>
                <div><dt>Members affected</dt><dd>{counts ? counts.members : '…'}</dd></div>
                <div><dt>Award records removed</dt><dd>{counts ? counts.awards : '…'}</dd></div>
              </dl>
            )}
            <ul className="badge-revoke-consequences">
              <li><strong>Existing awards:</strong> every award of this badge is removed, including each yearly edition and the merch version. It disappears from these members’ achievements, profiles and totals.</li>
              <li><strong>Future unlocks:</strong> while it stays revoked nobody can unlock it, including through re-checks, backfills and first sign-in. Restore is not available. An administrator can later choose Reactivate badge, and members then earn it afresh from their attendance.</li>
              <li>The badge itself, attendance, merch and every other badge are kept. To only stop new unlocks, archive it instead.</li>
            </ul>
            <Field label="Reason (kept in the audit log)" required>
              <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={300} disabled={busy}
                placeholder="For example: created for the wrong artist" />
            </Field>
            <Field label={<>Type <strong className="[overflow-wrap:anywhere]">{definition.name}</strong> to confirm</>} required>
              <Input value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" spellCheck={false} maxLength={100} disabled={busy} />
            </Field>
          </DialogBody>
          <DialogFooter error={error}>
            <Button ref={cancelRef} type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="destructive" disabled={!ready} loading={busy}>{busy ? 'Revoking…' : 'Revoke badge'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/**
 * MIG-049: reactivating ends a revocation. It restores no award; the badge becomes active and the ordinary evaluation
 * awards it to every member who qualifies from their whole history, including members whose awards were revoked. A reason
 * goes into the audit log, separate from the revocation event.
 */
function ReactivateBadgeDialog({ definition, onClose, onReactivated, onCloseAutoFocus }: {
  definition: BadgeDefinition
  onClose: () => void
  onReactivated: (reactivated: boolean) => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancelRef = useRef<HTMLButtonElement>(null)
  const ready = reason.trim().length >= 3 && !busy

  async function reactivate() {
    if (!ready) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/badges/admin/reactivation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: definition.id, reason: reason.trim() }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(data.error || 'Could not reactivate the badge. Try again.')
        return
      }
      onClose()
      onReactivated(data.reactivated === true)
    } catch {
      setError('Could not reactivate the badge. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy} onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={(event) => { event.preventDefault(); cancelRef.current?.focus() }}>
        <DialogHeader>
          <div className="flex items-center gap-2">
            <RotateCcw aria-hidden="true" className="size-5 shrink-0 text-primary" />
            <DialogTitle>Reactivate “{definition.name}”?</DialogTitle>
          </div>
          <DialogDescription>This is not Restore. It ends the revocation so members can earn the badge again.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => { event.preventDefault(); void reactivate() }}>
          <DialogBody>
            {definition.revoked_at && (
              <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                Revoked {new Date(definition.revoked_at).toLocaleString()}{definition.revoked_reason ? `: ${definition.revoked_reason}` : ''}
              </p>
            )}
            <ul className="badge-revoke-consequences">
              <li><strong>Who can earn it:</strong> the badge becomes active again. Members who qualify under its unlock rules earn it, from their whole attendance and merch history, including members whose awards were revoked. Members who do not qualify do not.</li>
              <li><strong>Awards:</strong> the revoked awards are not restored. Each member receives it the next time their achievements are checked, once per edition, and may see the unlock.</li>
              <li><strong>Record:</strong> the revocation stays in the audit log, and this reactivation is recorded separately. You can archive or revoke the badge again later.</li>
            </ul>
            <Field label="Reason (kept in the audit log)" required>
              <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={300} disabled={busy}
                placeholder="For example: revoked by mistake" />
            </Field>
          </DialogBody>
          <DialogFooter error={error}>
            <Button ref={cancelRef} type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!ready} loading={busy}>{busy ? 'Reactivating…' : 'Reactivate badge'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
