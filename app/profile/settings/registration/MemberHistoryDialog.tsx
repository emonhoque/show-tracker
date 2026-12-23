'use client'

import { useCallback, useEffect, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { SearchField } from '@/components/ui/search-field'
import { Spinner } from '@/components/ui/spinner'
import { useToast } from '@/components/ui/toast'
import { associateHistory, loadMemberHistory, previewHistoryAssociation, releaseHistory } from './history-actions'
import {
  ASSOCIATION_BLOCKED, describeRecords, releaseBlockerText, UNKNOWN_HISTORY_MESSAGE,
  type AssociationPreview, type HeldIdentity, type HistoryOutcome,
} from './member-history'
import { confirmationMatches } from './member-removal'

// A member's historical records (MIG-063): what is associated, adding unclaimed names (preview, then typed confirmation) and
// releasing one again while nothing has been derived from it. The database is the authority; this dialog explains.

export interface HistoryTarget { id: string; display_name: string }

interface Name { id: string; legacy_name: string }
type Held = { identities: HeldIdentity[] } | { error: string } | null
type Step = { name: 'list' } | { name: 'review'; preview: AssociationPreview } | { name: 'release'; identity: HeldIdentity }

const offline = 'Check your connection and try again.'

async function fetchHeld(id: string): Promise<Held> {
  try {
    return await loadMemberHistory(id)
  } catch {
    return { error: offline }
  }
}

export function MemberHistoryDialog({ target, onClose }: { target: HistoryTarget | null; onClose: () => void }) {
  const { showToast } = useToast()
  const [held, setHeld] = useState<Held>(null)
  const [step, setStep] = useState<Step>({ name: 'list' })
  const [selected, setSelected] = useState<Name[]>([])
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Name[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [typed, setTyped] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const targetId = target?.id
  // A different member starts empty (adjusting state while rendering, not in an effect).
  const [shownId, setShownId] = useState(targetId)
  if (shownId !== targetId) {
    setShownId(targetId)
    setHeld(null); setStep({ name: 'list' }); setSelected([]); setQuery(''); setResults(null); setSearchFailed(false); setTyped(''); setError(''); setNotice('')
  }

  const reload = useCallback(async (id: string) => {
    setHeld(null)
    setHeld(await fetchHeld(id))
  }, [])

  useEffect(() => {
    if (!targetId) return
    let current = true
    void fetchHeld(targetId).then((next) => { if (current) setHeld(next) })
    return () => { current = false }
  }, [targetId])

  function backToList(message = '') {
    setStep({ name: 'list' })
    setTyped('')
    setError('')
    setNotice(message)
  }

  async function search() {
    if (searching) return
    setSearching(true)
    setSearchFailed(false)
    setResults(null)
    try {
      const response = await fetch('/api/legacy-identities/admin' + (query.trim() ? '?q=' + encodeURIComponent(query.trim()) : ''))
      if (!response.ok) throw new Error('Search failed')
      setResults((await response.json()).identities ?? [])
    } catch {
      setSearchFailed(true)
    } finally {
      setSearching(false)
    }
  }

  async function review() {
    if (!target || busy || selected.length === 0) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await previewHistoryAssociation({ userId: target.id, identityIds: selected.map((name) => name.id) })
      if ('preview' in result) setStep({ name: 'review', preview: result.preview })
      else setError(result.error)
    } catch {
      setError(offline)
    } finally {
      setBusy(false)
    }
  }

  /** Runs one write. Anything but a plain refusal returns to the list, which is loaded again. */
  async function apply(run: () => Promise<HistoryOutcome>, done: string) {
    if (!target || busy) return
    setBusy(true)
    setError('')
    let outcome: HistoryOutcome
    try {
      outcome = await run()
    } catch {
      outcome = { error: UNKNOWN_HISTORY_MESSAGE, unknown: true }
    }
    setBusy(false)
    if ('error' in outcome && !outcome.stale && !outcome.unknown) { setError(outcome.error); return }
    if ('done' in outcome) {
      showToast({ title: done, type: 'success' })
      setSelected([])
      setQuery('')
      setResults(null)
      backToList()
    } else backToList(outcome.error)
    await reload(target.id)
  }

  const preview = step.name === 'review' ? step.preview : null
  const matches = Boolean(preview && !preview.blocked && confirmationMatches(typed, preview.confirm_with))
  const identities = held && 'identities' in held ? held.identities : []
  const available = results?.filter((result) => !selected.some((name) => name.id === result.id))
  const name = target?.display_name ?? 'this member'

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy}>
        <DialogHeader>
          <DialogTitle>Historical records for {name}</DialogTitle>
          <DialogDescription>Records kept under a name from before this app, such as attendance, expenses and merchandise.</DialogDescription>
        </DialogHeader>

        {step.name === 'list' && (
          <>
            <DialogBody>
              {notice && <Alert tone="warning">{notice}</Alert>}
              <section aria-labelledby="history-held" className="grid gap-2">
                <h3 id="history-held" className="text-sm font-semibold">Associated names</h3>
                {held === null && <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-busy="true"><Spinner size="sm" label="Loading associated names" />Loading…</p>}
                {held && 'error' in held && <Alert tone="danger">{held.error} <Button type="button" variant="link" size="sm" className="px-0" onClick={() => target && void reload(target.id)}>Try again</Button></Alert>}
                {held && 'identities' in held && identities.length === 0 && <p className="text-sm text-muted-foreground">None yet.</p>}
                {identities.length > 0 && (
                  <ul className="divide-y divide-border border-y border-border">
                    {identities.map((identity) => (
                      <li key={identity.id} className="flex items-start justify-between gap-2 py-2">
                        <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
                          <p className="font-medium">{identity.name}</p>
                          <p className="text-muted-foreground">{describeRecords(identity.records)} · {identity.authority === 'invitation' ? 'From an invitation' : 'Added by an administrator'}</p>
                          {identity.blocker && <p className="text-muted-foreground">{releaseBlockerText(identity.blocker)}</p>}
                        </div>
                        {!identity.blocker && (
                          <Button type="button" variant="ghost" size="sm" aria-label={'Release ' + identity.name}
                            onClick={() => { setError(''); setNotice(''); setStep({ name: 'release', identity }) }}>Release</Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section aria-labelledby="history-add" className="grid gap-2">
                <h3 id="history-add" className="text-sm font-semibold">Add unclaimed names</h3>
                <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void search() }}>
                  <SearchField label="Search historical names" placeholder="Name" wrapperClassName="flex-1" value={query} readOnly={searching}
                    onValueChange={(value) => { if (searching) return; setQuery(value); setResults(null); setSearchFailed(false) }} />
                  <Button type="submit" variant="outline" loading={searching}>Search</Button>
                </form>
                {searchFailed && <Alert tone="danger">Could not search the names. Try again.</Alert>}
                {results?.length === 0 && <p role="status" className="text-sm text-muted-foreground">No unclaimed names match this search.</p>}
                {Boolean(available?.length) && (
                  <ul className="divide-y divide-border border-y border-border">
                    {available?.map((result) => (
                      <li key={result.id} className="flex items-center justify-between gap-2 py-1">
                        <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{result.legacy_name}</span>
                        <Button type="button" variant="outline" size="sm" disabled={selected.length >= 10} aria-label={'Choose ' + result.legacy_name}
                          onClick={() => setSelected((current) => [...current, result])}><Plus aria-hidden="true" /> Choose</Button>
                      </li>
                    ))}
                  </ul>
                )}
                {selected.length > 0 && (
                  <ul aria-label="Chosen names" className="flex flex-wrap gap-2">
                    {selected.map((chosen) => (
                      <li key={chosen.id} className="min-w-0 max-w-full">
                        <Button type="button" variant="outline" size="sm" className="h-auto min-h-9 max-w-full whitespace-normal py-1.5 text-start" aria-label={'Remove ' + chosen.legacy_name + ' from the choice'}
                          onClick={() => setSelected((current) => current.filter((other) => other.id !== chosen.id))}><span className="min-w-0 [overflow-wrap:anywhere]">{chosen.legacy_name}</span> <X aria-hidden="true" /></Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </DialogBody>
            <DialogFooter error={error}>
              <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Close</Button>
              <Button type="button" disabled={selected.length === 0} loading={busy} onClick={() => void review()}>Review</Button>
            </DialogFooter>
          </>
        )}

        {preview && (
          <form onSubmit={(event) => {
            event.preventDefault()
            if (!target || !matches) return
            void apply(() => associateHistory({ userId: target.id, identityIds: selected.map((chosen) => chosen.id), confirm: typed, digest: preview.digest }), 'Historical records added')
          }}>
            <DialogBody>
              {preview.blocked && <Alert tone="danger">{ASSOCIATION_BLOCKED[preview.blocked]}</Alert>}
              <p className="text-sm [overflow-wrap:anywhere]">Names: <strong>{preview.identities.map((identity) => identity.name).join(', ')}</strong></p>
              <p className="text-sm">Added to their account: {describeRecords(preview.attach)}.</p>
              {preview.own_answers_kept > 0 && (
                <p className="text-sm">On {preview.own_answers_kept} {preview.own_answers_kept === 1 ? 'show' : 'shows'} they have already answered. Their answer is kept and the historical one is left as it is.</p>
              )}
              <p className="text-sm text-muted-foreground">Only do this if you know these names are this person. The records include private expenses and merchandise.</p>
              <Field label={<>Type <strong>{preview.confirm_with}</strong> to confirm</>} required
                description={preview.has_username ? 'Their username.' : 'They have no username yet, so use their name.'}>
                <Input name="confirm" autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={80}
                  value={typed} disabled={Boolean(preview.blocked)} onChange={(event) => setTyped(event.target.value)} />
              </Field>
            </DialogBody>
            <DialogFooter error={error}>
              <Button type="button" variant="outline" disabled={busy} onClick={() => backToList()}>Back</Button>
              <Button type="submit" disabled={!matches} loading={busy}>{busy ? 'Adding…' : 'Add records'}</Button>
            </DialogFooter>
          </form>
        )}

        {step.name === 'release' && (
          <>
            <DialogBody>
              <p className="text-sm [overflow-wrap:anywhere]">Release <strong>{step.identity.name}</strong> from {name}? {describeRecords(step.identity.records)} will no longer belong to their account and the name becomes unclaimed again.</p>
            </DialogBody>
            <DialogFooter error={error}>
              <Button type="button" variant="outline" disabled={busy} onClick={() => backToList()}>Back</Button>
              <Button type="button" variant="destructive" loading={busy} onClick={() => {
                const { id: identityId, digest } = step.identity
                if (target) void apply(() => releaseHistory({ userId: target.id, identityId, digest }), 'Historical records released')
              }}>{busy ? 'Releasing…' : 'Release records'}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
