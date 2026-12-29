'use client'

// Set of the Night (FT-0391): on a past show, the sets as portraits. A member who went taps the one set they would go back for; the same tap
// takes it away again, and there is nothing to save. Everyone who opens the show sees who chose which set. Taste, not a rating: the sets
// stand in lineup order, never counted or ranked, and nothing here is required, reminded or notified. A show with nothing to choose and
// nothing to see says nothing. The server decides who may choose which set (only one the member saw, at a show they went to) and which
// picks anyone may see; a pick the lineup or the member's attendance no longer supports is shown to its member alone, with why, and is
// never moved onto another set.
//
// One portrait group is one performance: a back-to-back set is a single button with a single state, however many artists play it, and an
// artist who also plays alone stands there a second time.

import { Fragment, useId, useRef, useState } from 'react'
import Image from 'next/image'
import { Music, Users } from 'lucide-react'
import { MemberIdentity } from '@/components/MemberIdentity'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useToast } from '@/components/ui/toast'
import { isTrustedArtworkUrl } from '@/lib/entities'
import { overNetwork, type SetOfTheNightRequest, type useSetOfTheNight } from '@/lib/hooks/use-set-of-the-night'
import { tagLabel } from '@/lib/lineup-display'
import { boardSets, dormantNote, entryKey, setText, type SetOnPage, type SetOfTheNightBoard, type SetOfTheNightMember, type SetOfTheNightSet } from '@/lib/set-of-the-night'
import type { ShowArtist } from '@/lib/types'

/** A long festival day shows this many sets first, and always every set someone chose. */
const SETS_FIRST = 10
/** This many faces stand under a set; its dialog has every name. */
const FACES_FIRST = 3
/** A name this long gets the room of three portraits. */
const LONG_NAME = 44

/** What a tap asked for: this set, or none. */
interface Wanted { set: SetOfTheNightSet | null }

/**
 * The section, for a past show with a lineup. `night` is the show's board (lib/hooks/use-set-of-the-night.ts), read by the page, so the
 * section can stand in either of its two places without being read again. `side`: beneath the member's own card, which is private, so there it
 * says who can see it; otherwise it stands under the lineup.
 */
export function SetOfTheNight({ showId, lineup, night, side = false, request = overNetwork }: {
  showId: string
  /** The lineup the page shows: the portraits and the order of the sets come from it. */
  lineup: readonly ShowArtist[]
  night: ReturnType<typeof useSetOfTheNight>
  side?: boolean
  request?: SetOfTheNightRequest
}) {
  const { showToast } = useToast()
  const titleId = useId()
  const title = useRef<HTMLHeadingElement>(null)
  const url = `/api/shows/${showId}/set-of-the-night`
  const [all, setAll] = useState(false)
  const [asking, setAsking] = useState<string | null>(null)
  // A tap shows at once. While one is being saved the last tap waits, so quick changes of mind end with the last one.
  const [wanted, setWanted] = useState<Wanted | null>(null)
  const waiting = useRef<Wanted | null>(null)
  const saving = useRef(false)

  const { board, outdated, failed, retry, update } = night
  if (!board) return null
  const { mine, picks, eligible } = board
  if (!eligible && !mine && picks.length === 0) return null

  if (outdated) {
    return (
      <section className="show-sotn" data-side={side || undefined} aria-labelledby={titleId} aria-busy={!failed}>
        <h3 id={titleId} className="night-ask">Set of the Night</h3>
        <p role="status">{failed ? 'Couldn’t update these for the new lineup.' : 'Updating to the new lineup…'}</p>
        {failed && <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={retry}>Try again</Button>}
      </section>
    )
  }

  const saved = mine?.state === 'current' ? entryKey(mine.entryIds) : null
  const chosen = wanted ? wanted.set && entryKey(wanted.set.entryIds) : saved
  const note = mine && !wanted ? dormantNote(mine.state) : null
  const choosing = eligible && !chosen && !note
  const sets = boardSets(board, lineup)
  const shown = all ? sets : sets.filter(({ key, members }, index) => index < SETS_FIRST || members.length > 0 || key === chosen)
  const asked = sets.find(({ key, members }) => key === asking && members.length > 0)

  const save = async (next: Wanted) => {
    setWanted(next)
    waiting.current = next
    if (saving.current) return
    saving.current = true
    try {
      while (waiting.current) {
        const { set }: Wanted = waiting.current
        waiting.current = null
        const response = await request(url, set
          ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entryIds: set.entryIds }) }
          : { method: 'DELETE' })
        const body = await response.json().catch(() => null)
        if (!response.ok) {
          // The lineup or what the member saw changed: show the sets as they now are.
          if (response.status === 409 || response.status === 403) retry()
          throw new Error(response.status < 500 ? body?.error : undefined)
        }
        update(body as SetOfTheNightBoard)
      }
    } catch (error) {
      waiting.current = null
      showToast({ title: (error instanceof Error && !(error instanceof TypeError) && error.message) || 'Couldn’t save your Set of the Night. Try again.', type: 'error', duration: 5000 })
    } finally {
      saving.current = false
      setWanted(null)
    }
  }

  return (
    <section className="show-sotn" data-side={side || undefined} aria-labelledby={titleId}>
      <h3 id={titleId} ref={title} tabIndex={-1} className="night-ask">{choosing ? 'Which set would you go back for?' : 'Set of the Night'}</h3>
      {side && <p className="night-for"><Users aria-hidden="true" />{choosing ? 'Optional. Members can see your pick.' : 'Members can see who picked what.'}</p>}
      {mine && note && (
        <div className="night-gone" role="note">
          <p>Your pick: <b>{mine.set ? setText(mine.set) : mine.label}</b></p>
          <p>{note}</p>
          <Button type="button" variant="link" size="sm" className="px-0" onClick={() => { title.current?.focus(); void save({ set: null }) }}>Remove your pick</Button>
        </div>
      )}
      {sets.length > 0 && (
        <ul role="list" className="night-faces">
          {shown.map(({ key, set, performers, saw, members }) => (
            <li key={key} data-n={Math.min(performers.length, 3)} data-long={setText(set).length > LONG_NAME || undefined}>
              {saw ? (
                <button type="button" className="night-one" aria-pressed={key === chosen} onClick={() => void save({ set: key === chosen ? null : set })}>
                  <SetPortraits set={set} performers={performers} />
                </button>
              ) : (
                <span className="night-one night-still" data-reading={!eligible || undefined}>
                  <SetPortraits set={set} performers={performers} />
                  {eligible && <small>not seen</small>}
                </span>
              )}
              {members.length > 0 && (
                <button type="button" className="night-who" aria-haspopup="dialog" onClick={() => setAsking(key)}
                  aria-label={`${setText(set)}: chosen by ${members.map((member) => (member.you ? 'you' : member.name)).join(', ')}`}>
                  {members.slice(0, FACES_FIRST).map((member) => <Avatar key={member.id} name={member.name} url={member.avatarUrl} size={side ? 22 : 24} className="text-[0.5625rem]" />)}
                  {members.length > FACES_FIRST && <i>+{members.length - FACES_FIRST}</i>}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {(all || shown.length < sets.length) && (
        <Button type="button" variant="ghost" size="sm" className="night-all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${sets.length} sets`}
        </Button>
      )}
      {choosing && !side && <p className="night-rule">Optional. Members who open this show can see your pick.</p>}
      {asked && <WhoChose set={asked.set} members={asked.members} onClose={() => setAsking(null)} />}
    </section>
  )
}

/** One set: a portrait for each artist, the first in front, and the name under them as the lineup writes it. */
function SetPortraits({ set, performers }: Pick<SetOnPage, 'set' | 'performers'>) {
  return (
    <>
      <span className="night-face" data-n={Math.min(performers.length, 3)} aria-hidden="true">
        {performers.map(({ key, image }) => <Portrait key={key} src={image} />)}
      </span>
      <b>{performers.map(({ key, name }, index) => <Fragment key={key}>{index > 0 && <i> b2b </i>}{name}</Fragment>)}</b>
      {tagLabel(set.tag) && <small>{tagLabel(set.tag)}</small>}
    </>
  )
}

/** An artist without a picture gets the note the lineup uses, in the same circle. */
function Portrait({ src }: { src: string | null }) {
  const [broken, setBroken] = useState<string | null>(null)
  if (!src || broken === src || !isTrustedArtworkUrl(src)) return <span className="night-blank"><Music /></span>
  return <span><Image src={src} alt="" width={58} height={58} draggable={false} onError={() => setBroken(src)} /></span>
}

/** Everyone who chose this set, in the order they chose it, each opening their profile. */
function WhoChose({ set, members, onClose }: { set: SetOfTheNightSet; members: readonly SetOfTheNightMember[]; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="confirm">
        <DialogHeader>
          <DialogTitle>{setText(set)}</DialogTitle>
          <DialogDescription>Set of the Night for</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul role="list" className="night-list">
            {members.map((member) => (
              <li key={member.id}>
                <MemberIdentity member={{ userId: member.id, displayName: member.name, avatarUrl: member.avatarUrl, username: member.username }} link />
                {member.you && <span>(you)</span>}
              </li>
            ))}
          </ul>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
