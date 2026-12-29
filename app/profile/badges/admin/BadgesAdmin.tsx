'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Archive, ArchiveRestore, Award, Ban, Lock, MoreHorizontal, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { AdminPageActions, AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { AdminFilters } from '@/components/admin/AdminFilters'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { IdentityList, IdentityRow } from '@/components/ui/identity-row'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { CreateBadgeDialog, EditBadgeDialog, LOCK_EXPLANATION, ReactivateBadgeDialog, RevokeBadgeDialog, type BadgeDefinition, type BadgeScope } from '@/app/profile/badges/admin/BadgeDialogs'
import '@/components/settings/admin-directory.css'
import './badges-admin.css'

// MAINT-19C: the secret badge catalog is the page; creating a badge happens in its own dialog. Every action is checked by
// the server (requireAdmin) and the database lifecycle (MIG-040, MIG-048). Edit keeps awards, Archive stops new unlocks
// and keeps awards, Restore resumes them, Delete is only for a badge never awarded, Revoke (MAINT-19F) removes every
// award and keeps the badge archived, and Reactivate (MIG-049) is the one deliberate way back from a revocation: the badge
// becomes active again and members earn it afresh through the ordinary evaluation (no award is restored).

type BadgeStatus = 'active' | 'archived' | 'revoked'
type Sort = 'name' | 'newest' | 'earned'

const SCOPE_LABELS: Record<BadgeScope, string> = { lifetime: 'Lifetime', year: 'Yearly' }
const STATUS_LABELS: Record<BadgeStatus, string> = { active: 'Active', archived: 'Archived', revoked: 'Revoked' }
const SORT_LABELS: Record<Sort, string> = { name: 'Name A–Z', newest: 'Newest first', earned: 'Most earned' }
const statusOf = (definition: BadgeDefinition): BadgeStatus =>
  definition.revoked_at ? 'revoked' : definition.archived_at ? 'archived' : 'active'
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

export default function BadgesAdminPage({ mayRevoke = false }: {
  /** badges.revoke: taking a badge away from everybody and giving it back (V2.3.6). The server asks again. */
  mayRevoke?: boolean
}) {
  return (
    <AdminWorkspaceLayout section="secret-badges" title="Secret Badges" description="Badges members unlock by seeing selected artists or owning their merch.">
      <BadgeWorkspace mayRevoke={mayRevoke} />
    </AdminWorkspaceLayout>
  )
}

function BadgeWorkspace({ mayRevoke }: { mayRevoke: boolean }) {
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
    // The row's own Edit button when it was pressed, otherwise the menu the entry was in.
    actionTrigger.current = document.activeElement?.closest<HTMLElement>('.admin-quick')
      ?? document.querySelector<HTMLElement>(`[data-badge-actions="${definition.id}"]`)
    open(definition)
  }

  return (
    <div className="admin-directory-page">
      <AdminPageActions>
        <Button ref={createButton} type="button" onClick={() => setCreating(true)}><Plus aria-hidden="true" />Create badge</Button>
      </AdminPageActions>
      <div className="admin-toolbar">
        <SearchField ref={recordsSearch} label="Search badge catalog" placeholder="Name, description or key" value={query} maxLength={100} onValueChange={setQuery} />
        <NativeSelect aria-label="Sort badges" value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
          {(Object.keys(SORT_LABELS) as Sort[]).filter((value) => value !== 'earned' || countsAvailable)
            .map((value) => <option key={value} value={value}>{SORT_LABELS[value]}</option>)}
        </NativeSelect>
      <AdminFilters active={[
        ...[...scopes].map((value) => ({ key: value, label: SCOPE_LABELS[value], clear: () => setScopes(flip(scopes, value)) })),
        ...[...statuses].map((value) => ({ key: value, label: STATUS_LABELS[value], clear: () => setStatuses(flip(statuses, value)) })),
      ]}>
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
      </AdminFilters>
      </div>
      {!loading && !loadFailed && definitions.length > 0 && (
        <p className="admin-directory-count" role="status">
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
              <BadgeRow key={definition.id} definition={definition} busy={archiving === definition.id} mayRevoke={mayRevoke}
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
        definitions={definitions} mayRevoke={mayRevoke}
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

function BadgeRow({ definition, busy, mayRevoke, onEdit, onArchive, onDelete, onRevoke, onReactivate }: {
  definition: BadgeDefinition
  busy: boolean
  mayRevoke: boolean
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
            {definition.scope === 'year' && <Badge variant="info">{SCOPE_LABELS[definition.scope]}</Badge>}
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
          <Button type="button" variant="outline" className="admin-quick" onClick={onEdit} aria-label={`Edit ${definition.name}`}><Pencil aria-hidden="true" />Edit</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton type="button" variant="outline" label={`More actions for ${definition.name}`} loading={busy}
                data-badge-actions={definition.id}>
                {!busy && <MoreHorizontal aria-hidden="true" />}
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onEdit}><Pencil aria-hidden="true" />Edit badge</DropdownMenuItem>
              {status === 'active' && <DropdownMenuItem onSelect={onArchive}><Archive aria-hidden="true" />Archive (stop new unlocks)</DropdownMenuItem>}
              {status === 'archived' && <DropdownMenuItem onSelect={onArchive}><ArchiveRestore aria-hidden="true" />Restore (allow unlocks again)</DropdownMenuItem>}
              {/* Reactivate is not Restore: it ends a revocation and lets members earn the badge afresh. */}
              {status === 'revoked' && mayRevoke && <DropdownMenuItem onSelect={onReactivate}><RotateCcw aria-hidden="true" />Reactivate badge…</DropdownMenuItem>}
              {(!definition.locked || (status !== 'revoked' && mayRevoke)) && <DropdownMenuSeparator />}
              {/* A badge members have earned is archived or revoked instead (MIG-040 refuses its deletion). */}
              {!definition.locked && (
                <DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 aria-hidden="true" />Delete badge…</DropdownMenuItem>
              )}
              {definition.locked && status !== 'revoked' && mayRevoke && (
                <DropdownMenuItem variant="destructive" onSelect={onRevoke}><Ban aria-hidden="true" />Revoke from all members…</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    />
  )
}
