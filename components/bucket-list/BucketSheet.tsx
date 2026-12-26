'use client'

import type { ReactNode } from 'react'
import Link from '@/components/PressLink'
import { RotateCcw, Target, Trash2, User } from 'lucide-react'
import { ArtistPicture } from '@/components/artists/ArtistPicture'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, focusDialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/form'
import { showsInOrder, type PageEntry, type SeenNight, type UpcomingShow } from '@/lib/bucket-list-page'
import { shortDay, times } from '@/lib/entity-history'
import { nearDay } from '@/lib/goal-words'
import { goalTitle, type GoalKind } from '@/lib/goals'
import { showPath } from '@/lib/show-share'

export interface RelatedGoal { id: string; kind: GoalKind; artist_id: string | null; target: number; current: number }
/** An artist of the list: still to see (`entry`), or one night they were seen (`night`). */
export type OpenedArtist = { entry: PageEntry; night?: undefined } | { night: SeenNight; entry?: undefined }

/** "Sat Dec 26" with its place, as one link to the show. */
export function ShowLine({ show, now }: { show: UpcomingShow; now: Date }) {
  return (
    <p className="bucket-date">
      <Link href={showPath(show)}><b>{nearDay({ date_time: show.date_time, time_zone: show.venue_time_zone }, now, true)}</b> <span>{[show.venue, show.city].filter(Boolean).join(', ')}</span></Link>
      <Answer show={show} />
    </p>
  )
}
export const Answer = ({ show }: { show: UpcomingShow }) => (show.going ? <Badge variant="success">Going</Badge> : show.maybe ? <Badge variant="warning">Maybe</Badge> : null)

/** Everything about one artist of the list in one place: their dates, the alert switch and every action. */
export function BucketSheet({ opened, goal, listed, busy, now, onClose, onAlerts, onAgain, onGoal, onRemove }: {
  opened: OpenedArtist | null
  /** The member's running goal for this artist. */
  goal: RelatedGoal | null
  /** The artist of a seen night is on the list to see again already. */
  listed: boolean
  busy: boolean
  now: Date
  onClose: () => void
  onAlerts: (entry: PageEntry, alerts: boolean) => void
  onAgain: (night: SeenNight) => void
  /** Left out while the member hides Goals. */
  onGoal?: (entry: PageEntry) => void
  onRemove: (opened: OpenedArtist) => void
}) {
  const artist = opened?.entry ?? opened?.night
  return (
    <Dialog open={opened !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      {opened && artist && (
        <DialogContent size="form" onOpenAutoFocus={focusDialogTitle}>
          <DialogHeader>
            <DialogTitle tabIndex={-1}>{artist.artist_name}</DialogTitle>
            <DialogDescription>{opened.entry ? `On your list since ${day(opened.entry.created_at)}` : `Listed ${day(opened.night.listed_at)}`}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="bucket-sheet-top">
              <ArtistPicture id={artist.artist_id} name={artist.artist_name} src={artist.image_url} eager />
              <div>
                {opened.entry ? <>
                  {showsInOrder(opened.entry).map((show) => <ShowLine key={show.id} show={show} now={now} />)}
                  {opened.entry.upcoming.length === 0 && <p>No upcoming show yet.</p>}
                  {opened.entry.last_before && <p className="bucket-note">You’ve seen them {times(opened.entry.times_before)}, last on {shortDay(opened.entry.last_before)}.</p>}
                </> : (
                  <p><b>Seen {shortDay(opened.night.show)}</b><br /><Link href={showPath(opened.night.show)}>{opened.night.show.title}</Link><br />
                    <span className="bucket-note">{[opened.night.show.venue, opened.night.show.city].filter(Boolean).join(', ')}</span></p>
                )}
                {goal && <p className="bucket-note">Goal: <Link href="/profile/goals">{goalTitle(goal, artist.artist_name)}</Link>, {goal.current} of {goal.target}</p>}
              </div>
            </div>
            {opened.entry && (
              <label className="bucket-alerts">
                <span><b>Tell me about new shows</b><small id="bucket-alerts-note">One notification when a new show lists {artist.artist_name}.</small></span>
                <Switch checked={opened.entry.alerts} aria-disabled={busy || undefined} aria-label="Tell me about new shows" aria-describedby="bucket-alerts-note" onCheckedChange={(alerts) => onAlerts(opened.entry, alerts)} />
              </label>
            )}
            <div className="bucket-actions">
              {opened.night && !listed && <Action icon={<RotateCcw />} busy={busy} onClick={() => onAgain(opened.night)}>I want to see them again</Action>}
              {opened.entry && !goal && onGoal && <Action icon={<Target />} onClick={() => onGoal(opened.entry)}>Set a goal to see them</Action>}
              <Link href={`/artists/${artist.artist_id}`}><User aria-hidden="true" />Open artist page</Link>
              <Action icon={<Trash2 />} busy={busy} onClick={() => onRemove(opened)}>{opened.entry ? 'Remove from bucket list' : 'Remove from Seen'}</Action>
            </div>
          </DialogBody>
        </DialogContent>
      )}
    </Dialog>
  )
}

const day = (instant: string) => shortDay({ date_time: instant, venue_time_zone: null })
/** While something is saved it does nothing but keeps the keyboard, which the browser would take from a disabled control. */
const Action = ({ icon, busy = false, onClick, children }: { icon: ReactNode; busy?: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" aria-disabled={busy || undefined} onClick={() => { if (!busy) onClick() }}><span aria-hidden="true">{icon}</span>{children}</button>
)
