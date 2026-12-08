'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { Archive, ArchiveRestore, Award, Lock, Music, Pencil, Plus, Trash2 } from 'lucide-react'
import { AdminColumns, AdminRecordsLoading, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { ConfirmDialog, DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input, Textarea } from '@/components/ui/input'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'

type BadgeScope = 'lifetime' | 'year'

interface BadgeDefinition {
  id: string
  key: string
  name: string
  description: string
  image_url: string | null
  scope: BadgeScope
  /** Archived: no new awards; earned ones stay with their holders. */
  archived_at: string | null
  /** Ever awarded: the artist and unlock type are fixed, and the badge can be archived but not deleted. */
  locked: boolean
}

interface SpotifyArtist {
  id: string
  name: string
  images: Array<{ url: string; height: number; width: number }>
}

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
  onNameChange?: (value: string) => void
  onDescriptionChange?: (value: string) => void
  onScopeChange?: (value: BadgeScope) => void
}) {
  return (
    <>
      <Field label="Badge name" required>
        <Input
          ref={nameRef}
          name="name"
          defaultValue={onNameChange ? undefined : name}
          value={onNameChange ? name : undefined}
          onChange={onNameChange ? (e) => onNameChange(e.target.value) : undefined}
          required
          maxLength={100}
        />
      </Field>
      <Field label="Description" required>
        <Textarea
          name="description"
          defaultValue={onDescriptionChange ? undefined : description}
          value={onDescriptionChange ? description : undefined}
          onChange={onDescriptionChange ? (e) => onDescriptionChange(e.target.value) : undefined}
          required
          maxLength={300}
          rows={2}
        />
      </Field>
      <Field label="Unlock type" description={scopeLocked
        ? 'Locked because members have earned this badge.'
        : 'Lifetime badges unlock once. Yearly badges can unlock each year the artist is seen.'}>
        <NativeSelect
          name="scope"
          defaultValue={onScopeChange ? undefined : scope}
          value={onScopeChange ? scope : undefined}
          onChange={onScopeChange ? (e) => onScopeChange(e.target.value === 'year' ? 'year' : 'lifetime') : undefined}
          disabled={scopeLocked}
        >
          <option value="lifetime">Lifetime</option>
          <option value="year">Yearly</option>
        </NativeSelect>
      </Field>
    </>
  )
}

function badgeFields(form: HTMLFormElement) {
  const data = new FormData(form)
  return {
    name: String(data.get('name') ?? '').trim(),
    description: String(data.get('description') ?? '').trim(),
    // A disabled (locked) unlock type is not submitted, so it is not sent as a change.
    ...(data.has('scope') ? { scope: data.get('scope') === 'year' ? 'year' : 'lifetime' } : {}),
  }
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
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState('all')
  const [status, setStatus] = useState('active')
  const [archiving, setArchiving] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<SpotifyArtist[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const [selectedArtist, setSelectedArtist] = useState<SpotifyArtist | null>(null)
  const [creating, setCreating] = useState(false)
  const [editTarget, setEditTarget] = useState<BadgeDefinition | null>(null)
  const [editNameVal, setEditNameVal] = useState('')
  const [editDescVal, setEditDescVal] = useState('')
  const [editScopeVal, setEditScopeVal] = useState<BadgeScope>('lifetime')
  const [discardEditOpen, setDiscardEditOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<BadgeDefinition | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const latestLoad = useRef(0)
  const actionTrigger = useRef<HTMLButtonElement | null>(null)
  const recordsSearch = useRef<HTMLInputElement>(null)
  const artistSearch = useRef<HTMLInputElement>(null)
  const badgeName = useRef<HTMLInputElement>(null)
  const editName = useRef<HTMLInputElement>(null)

  const fetchDefinitions = useCallback(async (signal?: AbortSignal) => {
    const load = ++latestLoad.current
    const isCurrent = () => load === latestLoad.current && !signal?.aborted
    setLoading(true)
    setLoadFailed(false)
    try {
      const response = await fetch('/api/badges/admin', { signal })
      if (!response.ok) throw new Error('Could not load definitions')
      const data = await response.json()
      if (isCurrent()) setDefinitions(data.definitions ?? [])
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

  useEffect(() => {
    if (selectedArtist) badgeName.current?.focus()
  }, [selectedArtist])

  async function saveBadge(form: HTMLFormElement, editing: boolean) {
    const showError = (message: string) => {
      if (editing) setEditError(message)
      else showToast({ title: 'Could not save badge', description: message, type: 'error' })
    }
    const fields = badgeFields(form)
    if (!fields.name || !fields.description) {
      showError('Enter a badge name and description.')
      return
    }
    if (editing && (!editTarget || saving)) return
    if (!editing && (!selectedArtist || creating)) return
    if (editing) setEditError('')
    const setPending = editing ? setSaving : setCreating
    setPending(true)
    try {
      const response = await fetch('/api/badges/admin', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editTarget && editing ? { id: editTarget.id, ...fields } : {
          spotify_id: selectedArtist?.id,
          image_url: selectedArtist && pickImage(selectedArtist.images),
          ...fields,
        }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        showError(data.error || 'Try saving the badge again.')
        return
      }
      if (editing) setEditTarget(null)
      else clearArtist()
      showToast({ title: editing ? 'Badge updated' : 'Badge created', type: 'success' })
      void fetchDefinitions()
    } catch {
      showError('Check your connection and try again.')
    } finally {
      setPending(false)
    }
  }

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

  function clearArtist() {
    setSelectedArtist(null)
    // The search field remounts after the artist form is removed.
    requestAnimationFrame(() => artistSearch.current?.focus())
  }

  function returnToRecord(event: Event) {
    event.preventDefault()
    const target = actionTrigger.current?.isConnected ? actionTrigger.current : recordsSearch.current
    target?.focus()
  }

  const searchTerm = query.trim().toLowerCase()
  const records = definitions.filter((definition) =>
    (scope === 'all' || definition.scope === scope) &&
    (status === 'all' || (status === 'archived') === (definition.archived_at !== null)) &&
    (definition.name.toLowerCase().includes(searchTerm) || definition.key.toLowerCase().includes(searchTerm)))

  const isEditDirty = Boolean(editTarget) && (
    editNameVal.trim() !== editTarget!.name ||
    editDescVal.trim() !== editTarget!.description ||
    (!editTarget!.locked && editScopeVal !== editTarget!.scope)
  )

  const requestEditClose = () => {
    if (saving) return
    if (isEditDirty) setDiscardEditOpen(true)
    else setEditTarget(null)
  }

  return (
    <AdminColumns>
      <section aria-labelledby="create-badge" className="min-w-0">
        <h3 id="create-badge" className="text-lg font-bold">Create a secret badge</h3>
        {!selectedArtist ? (
          <>
            <p className="mt-1 text-sm text-muted-foreground">Find the artist on Spotify to start a badge.</p>
            <form className="mt-4 flex gap-2" onSubmit={(event) => { event.preventDefault(); void searchArtists() }}>
              <SearchField ref={artistSearch} label="Search artists on Spotify" placeholder="Artist name" wrapperClassName="flex-1"
                value={searchQuery} onValueChange={(value) => {
                  if (searching) return
                  setSearchQuery(value)
                  setSearchResults(null)
                  setSearchFailed(false)
                }} readOnly={searching} />
              <Button type="submit" variant="outline" disabled={!searchQuery.trim()} loading={searching}>Search</Button>
            </form>
            {searchFailed && <Alert tone="danger" className="mt-3">Could not search Spotify. Try searching again.</Alert>}
            {searchResults?.length === 0 && <p role="status" className="mt-3 text-sm text-muted-foreground">No artists found. Try another name.</p>}
            {Boolean(searchResults?.length) && (
              <ul aria-label="Spotify results" className="focus-inset-stack mt-3 max-h-72 divide-y divide-border overflow-y-auto rounded-card border border-border">
                {searchResults?.map((artist) => (
                  <li key={artist.id}>
                    <Button type="button" variant="ghost" className="h-auto min-h-11 w-full justify-start gap-3 whitespace-normal px-2 py-1.5 text-left"
                      onClick={() => {
                        setSelectedArtist(artist)
                        setSearchResults(null)
                        setSearchQuery('')
                      }}>
                      <ArtistArtwork url={pickImage(artist.images)} />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{artist.name}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <form className="mt-4 grid gap-4" onSubmit={(event) => { event.preventDefault(); void saveBadge(event.currentTarget, false) }}>
            <div className="flex items-center gap-2 border-b border-border pb-3">
              <ArtistArtwork url={pickImage(selectedArtist.images)} />
              <p className="min-w-0 flex-1 text-sm font-bold [overflow-wrap:anywhere]">{selectedArtist.name}</p>
              <Button type="button" variant="ghost" size="sm" onClick={clearArtist} disabled={creating}>Change artist</Button>
            </div>
            <BadgeFields nameRef={badgeName} name={selectedArtist.name + ' Award'} description={'Saw ' + selectedArtist.name + ' live'} />
            <Button type="submit" className="w-full" loading={creating}>
              {!creating && <Plus aria-hidden="true" />} {creating ? 'Creating…' : 'Create badge'}
            </Button>
          </form>
        )}
      </section>

      <section aria-labelledby="badge-records" className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 id="badge-records" className="text-lg font-bold">Badge catalog</h3>
          {definitions.length > 0 && <p className="text-sm tabular-nums text-muted-foreground">{definitions.length} {definitions.length === 1 ? 'badge' : 'badges'}</p>}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_9.5rem_9.5rem]">
          <SearchField ref={recordsSearch} label="Search badge catalog" placeholder="Search names or keys" value={query} onValueChange={setQuery} />
          <NativeSelect aria-label="Filter by unlock type" value={scope} onChange={(event) => setScope(event.target.value)}>
            <option value="all">All unlock types</option>
            <option value="lifetime">Lifetime</option>
            <option value="year">Yearly</option>
          </NativeSelect>
          <NativeSelect aria-label="Filter by status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
            <option value="all">All statuses</option>
          </NativeSelect>
        </div>
        <div className="mt-3 grid gap-3" aria-busy={loading}>
          {loadFailed && <ErrorState title="Could not load badges" onRetry={() => void fetchDefinitions()} />}
          {loading && definitions.length === 0 && <AdminRecordsLoading label="Loading badge catalog" />}
          {!loading && !loadFailed && records.length === 0 && (
            <EmptyState icon={Award}
              title={definitions.length === 0 ? 'No secret badges yet' : 'No matching badges'}
              description={definitions.length === 0 ? 'Search for an artist to create the first badge.' : 'Try another name, key, unlock type or status.'}
              actionLabel={definitions.length ? 'Clear filters' : undefined}
              onAction={() => { setQuery(''); setScope('all'); setStatus('all'); recordsSearch.current?.focus() }}
            />
          )}
          {records.length > 0 && (
            <ul className="divide-y divide-border">
              {records.map((definition) => (
                <li key={definition.id} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 py-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
                  <ArtistArtwork url={definition.image_url} />
                  <div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <h4 className="font-bold [overflow-wrap:anywhere]">{definition.name}</h4>
                      <Badge variant={definition.scope === 'year' ? 'info' : 'neutral'}>{definition.scope === 'year' ? 'Yearly' : 'Lifetime'}</Badge>
                      {definition.archived_at && <Badge variant="warning">Archived</Badge>}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{definition.description}</p>
                    <p className="mt-1 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{definition.key}</p>
                    {definition.locked && (
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Lock aria-hidden="true" className="size-3.5 shrink-0" />
                        Artist and unlock type are locked because members have earned this.
                      </p>
                    )}
                  </div>
                  <div className="col-start-2 flex gap-1 sm:col-start-auto">
                    <IconButton type="button" size="icon-sm" variant="outline" label={'Edit ' + definition.name}
                      onClick={(event) => {
                        actionTrigger.current = event.currentTarget
                        setEditError('')
                        setEditNameVal(definition.name)
                        setEditDescVal(definition.description)
                        setEditScopeVal(definition.scope)
                        setDiscardEditOpen(false)
                        setEditTarget(definition)
                      }}>
                      <Pencil aria-hidden="true" />
                    </IconButton>
                    <IconButton type="button" size="icon-sm" variant="outline" loading={archiving === definition.id}
                      label={(definition.archived_at ? 'Restore ' : 'Archive ') + definition.name}
                      onClick={() => void setArchived(definition, !definition.archived_at)}>
                      {definition.archived_at ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
                    </IconButton>
                    {/* A badge members have earned is archived instead (MIG-040 refuses its deletion). */}
                    {!definition.locked && (
                      <IconButton type="button" size="icon-sm" className="text-danger hover:bg-danger/10" label={'Delete ' + definition.name}
                        onClick={(event) => {
                          actionTrigger.current = event.currentTarget
                          setDeleteError('')
                          setDeleteTarget(definition)
                        }}>
                        <Trash2 aria-hidden="true" />
                      </IconButton>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      <Dialog open={Boolean(editTarget)} onOpenChange={(open) => { if (!open) requestEditClose() }}>
        <DialogContent
          size="form"
          busy={saving}
          onCloseAutoFocus={returnToRecord}
          onOpenAutoFocus={(event) => { event.preventDefault(); editName.current?.focus() }}
          onEscapeKeyDown={(event) => { if (isEditDirty) { event.preventDefault(); setDiscardEditOpen(true) } }}
          onInteractOutside={(event) => { if (isEditDirty) { event.preventDefault(); setDiscardEditOpen(true) } }}
        >
          <DialogHeader>
            <DialogTitle>Edit secret badge</DialogTitle>
            <DialogDescription>Update the label, description, or how often the badge can unlock.</DialogDescription>
          </DialogHeader>
          {editTarget && (
            <form onSubmit={(event) => { event.preventDefault(); void saveBadge(event.currentTarget, true) }}>
              <DialogBody>
                <BadgeFields
                  nameRef={editName}
                  name={editNameVal}
                  description={editDescVal}
                  scope={editScopeVal}
                  scopeLocked={editTarget.locked}
                  onNameChange={setEditNameVal}
                  onDescriptionChange={setEditDescVal}
                  onScopeChange={setEditScopeVal}
                />
              </DialogBody>
              <DialogFooter error={editError}>
                <Button type="button" variant="outline" disabled={saving} onClick={requestEditClose}>Cancel</Button>
                <Button type="submit" loading={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog
        open={discardEditOpen}
        onOpenChange={setDiscardEditOpen}
        subject="badge"
        onDiscard={() => setEditTarget(null)}
      />
      <ConfirmDialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open && !deleting) setDeleteTarget(null) }}
        title="Delete secret badge?" description={<><strong className="[overflow-wrap:anywhere]">{deleteTarget?.name}</strong> will be removed. This cannot be undone.</>}
        confirmLabel="Delete badge" loadingLabel="Deleting…" loading={deleting} error={deleteError}
        onConfirm={deleteBadge} onCloseAutoFocus={returnToRecord}
      />
    </AdminColumns>
  )
}
