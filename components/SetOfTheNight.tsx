'use client'

// Set of the Night (FT-0391): under the lineup of a past show, the one set each member who went would pick as their
// favorite, and the member's own pick. Taste, not a rating: the sets stand in lineup order with who chose them, never counted or
// ranked, and nothing here is required, reminded or notified. The section takes no room until there is something to show: a show with
// no pick says nothing to a member who cannot choose. The server decides who may choose which set (only one the member saw, at a show
// they went to) and which picks anyone may see; a pick the lineup or the member's attendance no longer supports is shown to its member
// alone, with why, and is never moved onto another set.
//
// `SetOfTheNightDialog` is the choice on its own, so another surface (for example the post-show review) could open it later.

import { useCallback, useEffect, useId, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { MemberIdentity } from '@/components/MemberIdentity'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useToast } from '@/components/ui/toast'
import { tagLabel } from '@/lib/lineup-display'
import { dormantNote, entryKey, type SetOfTheNightBoard, type SetOfTheNightSet } from '@/lib/set-of-the-night'

/** This many sets first; the rest on request. */
const SETS_FIRST = 3

/** How the section reaches its route. The UI Kit or a test passes a stand-in. */
export type SetOfTheNightRequest = (url: string, init?: RequestInit) => Promise<Response>
const overNetwork: SetOfTheNightRequest = (url, init) => fetch(url, init)

/** One set as the lineup writes it: the names joined by "b2b", and its label as a badge. */
function SetName({ set }: { set: Pick<SetOfTheNightSet, 'artists' | 'tag'> }) {
  return (
    <span className="show-sotn-set">
      {set.artists.join(' b2b ')}
      {tagLabel(set.tag) && <Badge variant="outline">{tagLabel(set.tag)}</Badge>}
    </span>
  )
}

/**
 * The section, for a past show with a lineup. `refresh` changes when something it depends on was saved elsewhere on the page (Artists
 * Seen decides which sets the member may choose), and the board is read again.
 */
export function SetOfTheNight({ showId, refresh, request = overNetwork }: { showId: string; refresh?: unknown; request?: SetOfTheNightRequest }) {
  const { showToast } = useToast()
  const titleId = useId()
  const url = `/api/shows/${showId}/set-of-the-night`
  const [held, setHeld] = useState<{ showId: string; board: SetOfTheNightBoard } | null>(null)
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const [removing, setRemoving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    request(url, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('load failed')
        const board = await response.json() as SetOfTheNightBoard
        if (!Array.isArray(board?.picks) || !Array.isArray(board?.choices)) throw new Error('not a board')
        if (!controller.signal.aborted) setHeld({ showId, board })
      })
      // Optional context: a failed read leaves the page as it was without the feature.
      .catch(() => { if (!controller.signal.aborted) setHeld(null) })
    return () => controller.abort()
  }, [url, showId, refresh, request])

  const board = held?.showId === showId ? held.board : null
  const update = useCallback((next: SetOfTheNightBoard) => setHeld({ showId, board: next }), [showId])
  if (!board) return null
  const { mine, picks, eligible } = board
  if (!eligible && !mine && picks.length === 0) return null

  const current = mine?.state === 'current'
  const note = mine ? dormantNote(mine.state) : null
  const long = picks.length > SETS_FIRST
  const shown = long && !all ? picks.slice(0, SETS_FIRST) : picks

  const remove = async () => {
    setRemoving(true)
    try {
      const response = await request(url, { method: 'DELETE' })
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new Error(body?.error ?? 'Could not remove your Set of the Night')
      update(body as SetOfTheNightBoard)
      showToast({ title: 'Set of the Night removed', type: 'success', duration: 3000 })
    } catch (error) {
      showToast({ title: error instanceof Error ? error.message : 'Could not remove your Set of the Night', type: 'error', duration: 4000 })
    } finally {
      setRemoving(false)
    }
  }

  return (
    <section className="show-sotn" aria-labelledby={titleId}>
      <div className="show-sotn-head">
        <h3 id={titleId} className="show-sotn-title"><Sparkles aria-hidden="true" />Set of the Night</h3>
        {eligible && (
          <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
            {mine ? 'Change' : 'Choose yours'}
          </Button>
        )}
      </div>
      {mine && !current && (
        <div className="show-sotn-mine" role="note">
          <p>Your pick: <SetName set={mine.set ?? { artists: [mine.label], tag: null }} />. {note}</p>
          {!eligible && (
            <Button type="button" variant="link" size="sm" className="px-0" loading={removing} onClick={() => void remove()}>Remove</Button>
          )}
        </div>
      )}
      {picks.length === 0 ? (
        eligible && !mine && <p className="show-sotn-empty">Nobody has picked one yet. It’s optional: the one set you’d go back for.</p>
      ) : (
        <ul role="list" className="show-sotn-list">
          {shown.map(({ set, members }) => (
            <li key={set.key} className="show-sotn-row" data-mine={members.some((member) => member.you) ? '' : undefined}>
              <SetName set={set} />
              <ul role="list" className="show-sotn-members" aria-label={`Chosen by ${members.length === 1 ? '1 member' : `${members.length} members`}`}>
                {members.map((member) => (
                  <li key={member.id}>
                    <MemberIdentity member={{ userId: member.id, displayName: member.name, avatarUrl: member.avatarUrl, username: member.username }} size="compact" link />
                    {member.you && <span className="show-sotn-you"> (you)</span>}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {long && (
        <Button type="button" variant="ghost" size="sm" className="show-sotn-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${picks.length} sets`}
        </Button>
      )}
      {open && <SetOfTheNightDialog showId={showId} board={board} request={request} onClose={() => setOpen(false)} onSaved={update} />}
    </section>
  )
}

/** The choice: one set the member saw, or none. Saving or removing closes it and hands back the board as it now stands. */
export function SetOfTheNightDialog({ showId, board, request = overNetwork, onClose, onSaved }: {
  showId: string
  board: SetOfTheNightBoard
  request?: SetOfTheNightRequest
  onClose: () => void
  onSaved: (board: SetOfTheNightBoard) => void
}) {
  const { showToast } = useToast()
  const name = useId()
  const [choices, setChoices] = useState(board.choices)
  const initial = board.mine?.state === 'current' ? entryKey(board.mine.entryIds) : null
  const [picked, setPicked] = useState<string | null>(initial)
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null)
  const [problem, setProblem] = useState('')
  const url = `/api/shows/${showId}/set-of-the-night`

  const send = async (kind: 'save' | 'remove') => {
    const set = choices.find((choice) => entryKey(choice.entryIds) === picked)
    if (busy || (kind === 'save' && !set)) return
    setBusy(kind)
    setProblem('')
    try {
      const response = await request(url, kind === 'save'
        ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entryIds: set!.entryIds }) }
        : { method: 'DELETE' })
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        setProblem(body?.error ?? 'Couldn’t save. Try again.')
        // The lineup or what the member saw changed: offer the sets as they now are.
        if (response.status === 409 || response.status === 403) {
          const fresh = await request(url, { cache: 'no-store' }).then((answer) => (answer.ok ? answer.json() as Promise<SetOfTheNightBoard> : null)).catch(() => null)
          if (fresh) {
            setChoices(fresh.choices)
            if (!fresh.choices.some((choice) => entryKey(choice.entryIds) === picked)) setPicked(null)
          }
        }
        return
      }
      onSaved(body as SetOfTheNightBoard)
      showToast({ title: kind === 'save' ? 'Set of the Night saved' : 'Set of the Night removed', type: 'success', duration: 3000 })
      onClose()
    } catch {
      setProblem('Couldn’t save. Try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      <DialogContent size="form" busy={busy !== null}>
        <DialogHeader>
          <DialogTitle>Your Set of the Night</DialogTitle>
          <DialogDescription>The one set you’d go back for. It’s optional, and members who open this show can see your pick.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {choices.length === 0 ? (
            <p className="text-sm text-muted-foreground">No set you saw is on this lineup now.</p>
          ) : (
            <fieldset className="show-sotn-choices">
              <legend className="sr-only">Sets you saw</legend>
              {choices.map((choice) => {
                const key = entryKey(choice.entryIds)
                return (
                  <label key={key} className="show-sotn-choice" data-focus-proxy="">
                    <input type="radio" name={name} value={key} checked={picked === key} disabled={busy !== null} onChange={() => setPicked(key)} />
                    <SetName set={choice} />
                  </label>
                )
              })}
            </fieldset>
          )}
          <p className="mt-3 text-sm text-muted-foreground">Only sets you saw are listed. Artists Seen changes which.</p>
        </DialogBody>
        <DialogFooter error={problem}>
          {board.mine && (
            <Button type="button" variant="ghost" className="sm:me-auto" loading={busy === 'remove'} disabled={busy !== null} onClick={() => void send('remove')}>
              Remove
            </Button>
          )}
          <Button type="button" variant="outline" disabled={busy !== null} onClick={onClose}>Cancel</Button>
          <Button type="button" loading={busy === 'save'} disabled={busy !== null || !picked || picked === initial} onClick={() => void send('save')}>
            {busy === 'save' ? 'Saving…' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
