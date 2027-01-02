'use client'

import { useCallback, useRef, useState } from 'react'
import Image from 'next/image'
import { AlertTriangle, Music, RotateCcw } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input, Textarea } from '@/components/ui/input'
import { SearchField } from '@/components/ui/search-field'
import { NativeSelect } from '@/components/ui/select'
import { ErrorState } from '@/components/ui/state-panel'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { useLoad } from '@/lib/hooks/use-load'
import { readResponse } from '@/lib/read-response'

// MAINT-19C: the secret badge dialogs (create, edit, revoke with MAINT-19F, reactivate with MIG-049) and the badge model
// they share with the catalog page. Every request is checked by the server (requireAdmin) and by the database lifecycle.

export type BadgeScope = 'lifetime' | 'year'

export interface BadgeDefinition {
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

export const LOCK_EXPLANATION = 'Artist and unlock type are locked because members have earned this badge.'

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

export function CreateBadgeDialog({ open, onClose, onCreated, returnFocus, definitions, mayRevoke, onReactivate }: {
  open: boolean
  onClose: () => void
  onCreated: () => void
  returnFocus: () => void
  definitions: readonly BadgeDefinition[]
  /** Without badges.revoke a revoked badge is named, and somebody who holds it has to reactivate it. */
  mayRevoke: boolean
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
                        A badge for this artist, <strong className="[overflow-wrap:anywhere]">{existing.name}</strong>, was revoked. {mayRevoke ? 'Reactivate it to let members earn it again; a' : 'An administrator with permission to revoke badges can reactivate it; a'} second badge
                        for the same artist cannot be created.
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
                {existing?.revoked && mayRevoke ? (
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
      <DiscardConfirmDialog open={discardOpen} unsaved={open && dirty} onOpenChange={setDiscardOpen} subject="badge" onDiscard={close} />
    </>
  )
}

export function EditBadgeDialog({ definition, onClose, onSaved, onCloseAutoFocus }: {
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
    if (!dirty) return onClose()
    setSaving(true)
    setError('')
    try {
      const response = await fetch('/api/badges/admin', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // Only what was changed here, so it never puts back what somebody else changed meanwhile. A locked unlock type is never a change.
        body: JSON.stringify({
          id: definition.id, name: name.trim() !== definition.name ? name.trim() : undefined,
          description: description.trim() !== definition.description ? description.trim() : undefined,
          scope: !definition.locked && scope !== definition.scope ? scope : undefined,
        }),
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
                <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Revoked {formatAdminTimestamp(definition.revoked_at)}{definition.revoked_reason ? `: ${definition.revoked_reason}` : ''}</p>
              )}
            </DialogBody>
            <DialogFooter error={error}>
              <Button type="button" variant="outline" disabled={saving} onClick={requestClose}>Cancel</Button>
              <Button type="submit" loading={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <DiscardConfirmDialog open={discardOpen} unsaved={dirty} onOpenChange={setDiscardOpen} subject="badge" onDiscard={onClose} />
    </>
  )
}

/**
 * MAINT-19F: revoking is global and permanent, so the confirmation shows fresh counts, needs a reason for the audit
 * record and the badge name typed in full. If the counts change before it runs, the server refuses and the new counts
 * are shown for a second look.
 */
export function RevokeBadgeDialog({ definition, onClose, onRevoked, onCloseAutoFocus }: {
  definition: BadgeDefinition
  onClose: () => void
  onRevoked: (result: { awards: number; members: number; already: boolean }) => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const readCounts = useCallback(async (signal: AbortSignal) => {
    const data = await readResponse<{ awards?: unknown; members: number } | null>(
      await fetch(`/api/badges/admin/revocation?id=${definition.id}`, { cache: 'no-store', signal }), 'counts')
    if (typeof data?.awards !== 'number') throw new Error('counts')
    return { awards: data.awards, members: data.members }
  }, [definition.id])
  const { load, reload, setData } = useLoad(readCounts)
  const counts = load.phase === 'ready' ? load.data : null
  const [changed, setChanged] = useState(false)
  const [reason, setReason] = useState('')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancelRef = useRef<HTMLButtonElement>(null)
  const nameMatches = typed.trim().toLocaleLowerCase() === definition.name.trim().toLocaleLowerCase()
  const ready = counts !== null && nameMatches && reason.trim().length >= 3 && !busy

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
        if (typeof data.awards === 'number') setData(() => ({ awards: data.awards, members: data.members }))
        else reload()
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
            {load.phase === 'error' ? (
              <ErrorState title="Could not count the awards" description="Revoking needs the current numbers." onRetry={reload} />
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
export function ReactivateBadgeDialog({ definition, onClose, onReactivated, onCloseAutoFocus }: {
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
                Revoked {formatAdminTimestamp(definition.revoked_at)}{definition.revoked_reason ? `: ${definition.revoked_reason}` : ''}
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
