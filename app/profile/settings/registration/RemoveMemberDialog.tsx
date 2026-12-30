'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Alert } from '@/components/ui/alert'
import { confirmationMatches, describeImpact, UNKNOWN_REMOVAL_MESSAGE, type MemberRemovalPreview } from './member-removal'
import { previewMemberRemoval, removeMember } from './actions'

// Remove member (Bundle 4, B-112): preview of exactly what changes, typed confirmation of the username, and a clear result. The database is the
// authority (administrator check, self and last-administrator refusal, stale-preview detection); this dialog explains and never decides.

export interface RemovalTarget { id: string; display_name: string; username: string | null }

type State =
  | { phase: 'loading' }
  | { phase: 'failed'; message: string; gone?: boolean }
  | { phase: 'unknown'; message: string }
  | { phase: 'ready'; preview: MemberRemovalPreview }

async function fetchPreview(id: string): Promise<State> {
  try {
    const result = await previewMemberRemoval(id)
    return 'preview' in result ? { phase: 'ready', preview: result.preview } : { phase: 'failed', message: result.error, gone: result.gone }
  } catch {
    return { phase: 'failed', message: 'Check your connection and try again.' }
  }
}

export function RemoveMemberDialog({ target, onClose, onRemoved, onRefresh }: {
  target: RemovalTarget | null
  onClose: () => void
  onRemoved: (target: RemovalTarget, details: { photoNotDeleted: boolean }) => void
  /** Reload the member list (used when the outcome of a removal could not be confirmed). */
  onRefresh: () => void
}) {
  const [state, setState] = useState<State>({ phase: 'loading' })
  const [typed, setTyped] = useState('')
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const targetId = target?.id
  // A different member starts with an empty confirmation (adjusting state while rendering, not in an effect).
  const [shownId, setShownId] = useState(targetId)
  if (shownId !== targetId) { setShownId(targetId); setTyped(''); setError(''); setNotice(''); setState({ phase: 'loading' }) }

  // Reload from an event handler (retry, or after a stale preview).
  const load = useCallback(async (id: string, keepNotice = false) => {
    setState({ phase: 'loading' })
    setError('')
    if (!keepNotice) setNotice('')
    setState(await fetchPreview(id))
  }, [])

  // The first load for a member. The reset to "loading" happens while rendering (below), so this effect only applies the answer.
  useEffect(() => {
    if (!targetId) return
    let current = true
    void fetchPreview(targetId).then((next) => { if (current) setState(next) })
    return () => { current = false }
  }, [targetId])

  const ready = state.phase === 'ready' ? state.preview : null
  const impact = ready ? describeImpact(ready) : null
  const matches = Boolean(ready && !ready.blocked && confirmationMatches(typed, ready.confirm_with))

  async function submit() {
    if (!target || !ready || !matches || removing) return
    setRemoving(true)
    setError('')
    try {
      const result = await removeMember({ userId: target.id, confirm: typed, digest: ready.digest })
      if ('removed' in result) { onRemoved(target, { photoNotDeleted: result.photoNotDeleted === true }); return }
      if (result.unknown) {
        // The removal may have committed. No retry from here: the administrator checks the member list first.
        setState({ phase: 'unknown', message: result.error })
        return
      }
      if (result.stale) {
        setTyped('')
        setNotice(result.error)
        await load(target.id, true)
        return
      }
      setError(result.error)
      if (result.gone) setState({ phase: 'failed', message: result.error, gone: true })
    } catch {
      // The request may have been carried out before the connection failed.
      setState({ phase: 'unknown', message: UNKNOWN_REMOVAL_MESSAGE })
    } finally {
      setRemoving(false)
    }
  }

  const name = target?.display_name ?? 'this member'
  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => { if (!open && !removing) onClose() }}>
      <DialogContent size="form" busy={removing}
        onOpenAutoFocus={(event) => { event.preventDefault(); titleRef.current?.focus() }}>
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1}>Remove {name}?</DialogTitle>
          <DialogDescription>
            This permanently removes their account and personal data. It cannot be undone.
          </DialogDescription>
        </DialogHeader>
        {state.phase === 'loading' && (
          <DialogBody><p className="flex items-center gap-2 text-sm text-muted-foreground" aria-busy="true"><Spinner size="sm" label="Loading what would change" />Checking what would change…</p></DialogBody>
        )}
        {state.phase === 'failed' && (
          <>
            <DialogBody><Alert tone="danger">{state.message}</Alert></DialogBody>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>Close</Button>
              {!state.gone && target && <Button type="button" onClick={() => void load(target.id)}>Try again</Button>}
            </DialogFooter>
          </>
        )}
        {state.phase === 'unknown' && (
          <>
            <DialogBody><Alert tone="danger">{state.message}</Alert></DialogBody>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>Close</Button>
              <Button type="button" onClick={() => { onRefresh(); onClose() }}>Refresh member list</Button>
            </DialogFooter>
          </>
        )}
        {ready && impact && (
          <form onSubmit={(event) => { event.preventDefault(); void submit() }}>
            <DialogBody>
              {notice && <Alert tone="warning">{notice}</Alert>}
              {ready.is_admin && !ready.blocked && <Alert tone="warning">This member is an administrator. Their administrator access ends with the account.</Alert>}
              {ready.blocked === 'self' && <Alert tone="danger">You cannot remove your own account.</Alert>}
              {ready.blocked === 'last_admin' && <Alert tone="danger">The last administrator cannot be removed.</Alert>}
              <section aria-labelledby="removal-deleted" className="grid gap-1">
                <h3 id="removal-deleted" className="text-sm font-semibold">Deleted</h3>
                <ul className="list-disc ps-5 text-sm">{impact.deleted.map((line) => <li key={line}>{line}</li>)}</ul>
                {/* The same for every member: whether they have one is not said (DEC-999). */}
                <p className="text-sm">If they made Journal cards or anything in Studio, that and its photos are deleted too.</p>
                {impact.permanent && <p className="text-sm font-medium">{impact.permanent}</p>}
              </section>
              {impact.notes.length > 0 && (
                <section aria-labelledby="removal-kept" className="grid gap-1">
                  <h3 id="removal-kept" className="text-sm font-semibold">Kept or changed</h3>
                  <ul className="list-disc ps-5 text-sm">{impact.notes.map((line) => <li key={line}>{line}</li>)}</ul>
                </section>
              )}
              <Field label={<>Type <strong>{ready.confirm_with}</strong> to confirm</>} required
                description={ready.has_username ? 'Their username.' : 'They have no username yet, so use their name.'}>
                <Input ref={inputRef} name="confirm" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={80}
                  value={typed} disabled={Boolean(ready.blocked)} onChange={(event) => setTyped(event.target.value)} />
              </Field>
            </DialogBody>
            <DialogFooter error={error}>
              <Button type="button" variant="outline" disabled={removing} onClick={onClose}>Cancel</Button>
              <Button type="submit" variant="destructive" disabled={!matches} loading={removing}>{removing ? 'Removing…' : 'Remove member'}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
