'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus, Unlink2 } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { SearchField } from '@/components/ui/search-field'
import { useToast } from '@/components/ui/toast'

interface LegacyIdentity {
  id: string
  legacy_name: string
}

export function LegacyMappings({ id }: { id: string }) {
  const { showToast } = useToast()
  const [mapped, setMapped] = useState<LegacyIdentity[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<LegacyIdentity[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const [addingId, setAddingId] = useState<string | null>(null)
  const [removeTarget, setRemoveTarget] = useState<LegacyIdentity | null>(null)
  const [removing, setRemoving] = useState(false)
  const [removeError, setRemoveError] = useState('')
  const searchInput = useRef<HTMLInputElement>(null)
  const removeTrigger = useRef<HTMLButtonElement | null>(null)
  const path = '/api/invitations/admin/' + id + '/legacy-identities'

  const loadMappings = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setLoadFailed(false)
    try {
      const response = await fetch(path, { signal })
      if (!response.ok) throw new Error('Could not load mappings')
      const data = await response.json()
      if (!signal?.aborted) setMapped(data.identities ?? [])
    } catch {
      if (!signal?.aborted) setLoadFailed(true)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [path])

  useEffect(() => {
    const request = new AbortController()
    queueMicrotask(() => {
      if (!request.signal.aborted) void loadMappings(request.signal)
    })
    return () => request.abort()
  }, [loadMappings])

  async function searchIdentities() {
    if (searching) return
    setSearching(true)
    setSearchFailed(false)
    setResults(null)
    try {
      const parameters = query.trim() ? '?q=' + encodeURIComponent(query.trim()) : ''
      const response = await fetch('/api/legacy-identities/admin' + parameters)
      if (!response.ok) throw new Error('Search failed')
      const data = await response.json()
      setResults(data.identities ?? [])
    } catch {
      setSearchFailed(true)
    } finally {
      setSearching(false)
    }
  }

  async function addMapping(identity: LegacyIdentity) {
    if (addingId || removing) return
    setAddingId(identity.id)
    try {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ legacyIdentityId: identity.id }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        showToast({ title: 'Could not approve identity', description: data.error, type: 'error' })
        return
      }
      const { applied } = await response.json().catch(() => ({}))
      setResults((current) => current?.filter((result) => result.id !== identity.id) ?? null)
      searchInput.current?.focus()
      showToast({ title: 'Legacy identity approved', description: applied ? 'Their historical records were added to their account.' : undefined, type: 'success' })
      await loadMappings()
    } catch {
      showToast({ title: 'Could not approve identity', description: 'Check your connection and try again.', type: 'error' })
    } finally {
      setAddingId(null)
    }
  }

  async function removeMapping() {
    if (!removeTarget || addingId || removing) return
    setRemoving(true)
    setRemoveError('')
    try {
      const response = await fetch(path + '/' + removeTarget.id, { method: 'DELETE' })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        setRemoveError(data.error || 'Could not remove identity. Try again.')
        return
      }
      setMapped((current) => current.filter((identity) => identity.id !== removeTarget.id))
      removeTrigger.current = null
      setRemoveTarget(null)
      showToast({ title: 'Legacy identity removed', type: 'success' })
    } catch {
      setRemoveError('Could not remove identity. Check your connection and try again.')
    } finally {
      setRemoving(false)
    }
  }

  const available = results?.filter((result) => !mapped.some((identity) => identity.id === result.id))

  return (
    <section id={'legacy-' + id} aria-labelledby={'legacy-title-' + id} className="mt-3 grid gap-4 rounded-card border border-border bg-muted/40 p-3">
      <div>
        <h3 id={'legacy-title-' + id} className="text-sm font-bold">Legacy identities</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">Approve unclaimed names to add their historical records to the account created with this invitation link, or one that signs in only with Google or Discord at this email address. For any other account, use Historical records under Registration &amp; Members.</p>
      </div>
      <div className="grid gap-2">
        <h4 className="text-sm font-bold">Approved names</h4>
        {loadFailed && <Alert tone="danger">Could not load approved names. <Button type="button" variant="link" size="sm" className="px-0" onClick={() => void loadMappings()}>Try again</Button></Alert>}
        {loading && mapped.length === 0 && <AdminRecordsLoading label="Loading approved names" />}
        {!loading && !loadFailed && mapped.length === 0 && <p className="text-sm text-muted-foreground">No names approved yet.</p>}
        {mapped.length > 0 && (
          <ul className="divide-y divide-border border-y border-border">
            {mapped.map((identity) => (
              <li key={identity.id} className="flex items-center justify-between gap-2 py-1">
                <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{identity.legacy_name}</span>
                <Button type="button" variant="ghost" size="sm" className="text-danger hover:bg-danger/10"
                  aria-label={'Remove mapping to ' + identity.legacy_name} disabled={Boolean(addingId) || loading}
                  onClick={(event) => {
                    removeTrigger.current = event.currentTarget
                    setRemoveError('')
                    setRemoveTarget(identity)
                  }}>
                  <Unlink2 aria-hidden="true" /> Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="grid gap-2">
        <h4 className="text-sm font-bold">Find unclaimed names</h4>
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void searchIdentities() }}>
          <SearchField ref={searchInput} label="Search legacy display names" placeholder="Display name" wrapperClassName="flex-1"
            value={query} onValueChange={(value) => {
              if (searching) return
              setQuery(value)
              setResults(null)
              setSearchFailed(false)
            }} readOnly={searching} />
          <Button type="submit" variant="outline" loading={searching}>Search</Button>
        </form>
        {searchFailed && <Alert tone="danger">Could not search legacy names. Try searching again.</Alert>}
        {available?.length === 0 && <p role="status" className="text-sm text-muted-foreground">No available names match this search.</p>}
        {Boolean(available?.length) && (
          <ul className="divide-y divide-border border-y border-border">
            {available?.map((identity) => (
              <li key={identity.id} className="flex items-center justify-between gap-2 py-1">
                <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{identity.legacy_name}</span>
                <Button type="button" variant="outline" size="sm" loading={addingId === identity.id}
                  disabled={Boolean(addingId) || loading || loadFailed} aria-label={'Approve ' + identity.legacy_name}
                  onClick={() => void addMapping(identity)}>
                  {addingId !== identity.id && <Plus aria-hidden="true" />} Approve
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog open={Boolean(removeTarget)} onOpenChange={(open) => { if (!open && !removing) setRemoveTarget(null) }}
        title="Remove legacy identity?" description={<>Withdraw approval for future claims of <strong className="[overflow-wrap:anywhere]">{removeTarget?.legacy_name}</strong> through this invitation.</>}
        confirmLabel="Remove approval" loadingLabel="Removing…" loading={removing} error={removeError} onConfirm={removeMapping}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          const target = removeTrigger.current?.isConnected ? removeTrigger.current : searchInput.current
          target?.focus()
        }}
      />
    </section>
  )
}
