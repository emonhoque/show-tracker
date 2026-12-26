'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from '@/components/PressLink'
import { Check, Images, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'
import { ArtistPicture } from '@/components/artists/ArtistPicture'
import { ProfilePoster } from '@/components/member/ProfilePoster'
import { Button, IconButton } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { useFeature } from '@/components/features/FeatureVisibility'
import { useToast } from '@/components/ui/toast'
import { fireConfetti } from '@/lib/confetti'
import type { GoalPage, GoalPageGoal } from '@/lib/goal-page'
import { againYear, aheadSentence, nearDay, nightLine, periodNote, shortTitle } from '@/lib/goal-words'
import { goalTitle, periodLabel, yearPeriod } from '@/lib/goals'
import { useReturnedScroll, useReturnMemory } from '@/lib/navigation-history'
import { answerKeeper, useFirstAnswer, useOpensDrawn } from '@/lib/page-answers'
import { showYear } from '@/lib/show-calendar'
import { showPath } from '@/lib/show-share'
import { GoalDialog, type GoalSeed } from './GoalDialog'
import { GoalProof, type GoalPictures } from './GoalProof'
import { GoalSheet } from './GoalSheet'
import { GoalStarts } from './GoalStarts'
import './goals.css'

type State = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; page: GoalPage; max: number; now: Date }

type GoalAnswer = GoalPage & { max: number }

const BUCKET_LIST = '/profile/goals/bucket-list'
const nearest = (a: GoalPageGoal, b: GoalPageGoal) => b.current / b.target - a.current / a.target || a.created_at.localeCompare(b.created_at)

/**
 * The member's personal goals (FT-0201), private to them. Each is drawn from what it counted (GoalProof), with one sentence about the
 * member's own plans; the numbers come from the server, by the same attendance rules as the Recap. The running ones come first, nearest to
 * done first, then those that start later, those that were reached, each with the night that did it, and those that ended.
 * A goal that is reached is celebrated once: its card leads the page for that visit, and one short burst of the existing confetti plays for
 * the session that first claims it. The claim is saved on the server, so it is never repeated on another visit, session or device.
 */
export function GoalsSection() {
  const first = useFirstAnswer<GoalAnswer>('/api/goals')
  const drawn = useOpensDrawn()
  const [state, setState] = useState<State>(() => {
    if (!first || !drawn) return { phase: 'loading' }
    const { max, ...page } = first.data
    return { phase: 'ready', page, max, now: new Date() }
  })
  const [adding, setAdding] = useState<GoalSeed | null>(null)
  const [editing, setEditing] = useState<GoalPageGoal | null>(null)
  const [opened, setOpened] = useState<string | null>(null)
  const [removing, setRemoving] = useState<GoalPageGoal | null>(null)
  const [removeBusy, setRemoveBusy] = useState(false)
  const [removeError, setRemoveError] = useState('')
  /** Goals whose celebration belongs to this visit. */
  const [won, setWon] = useState<ReadonlySet<string>>(new Set())
  const claimed = useRef(new Set<string>())
  const cards = useRef(new Map<string, HTMLElement>())
  const section = useRef<HTMLElement>(null)
  const listing = useFeature('bucket_list')
  /** The goal whose menu gets the keyboard back when its dialog closes, however the dialog was opened. */
  const edited = useRef<string | null>(null)
  const { showToast } = useToast()
  useReturnedScroll(useReturnMemory('goals'), state.phase === 'ready')

  const receive = useCallback(({ max, ...page }: GoalAnswer) => {
    const fresh = page.goals.filter((goal) => goal.reached && !goal.celebrated_at)
    if (fresh.length > 0) setWon((before) => new Set([...before, ...fresh.map((goal) => goal.id)]))
    setState({ phase: 'ready', page, max, now: new Date() })
  }, [])
  const load = useCallback(async (quiet = false) => {
    try {
      const keep = answerKeeper('/api/goals')
      const response = await fetch('/api/goals', { headers: { 'Cache-Control': 'no-cache' } })
      const data = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(data?.goals)) throw new Error('load')
      if (keep(data) || !quiet) receive(data as GoalAnswer)
    } catch {
      if (quiet) showToast({ title: 'Your goals could not be refreshed', description: 'What you see may be out of date. Check your connection and reload the page.', type: 'error' })
      else setState({ phase: 'error' })
    }
  }, [showToast, receive])
  // What came with the page, or was kept from the last visit, is taken in before the first paint; the kept one is read again behind it.
  const opening = useRef(first)
  useLayoutEffect(() => {
    const answer = opening.current
    opening.current = null
    if (answer) receive(answer.data)
    if (!answer?.current) queueMicrotask(() => void load(answer !== null))
  }, [load, receive])

  // Claim the celebration of every reached goal not yet celebrated, one at a time. Only a claim the server grants counts, and one burst
  // plays for the whole visit however many goals were reached.
  useEffect(() => {
    if (state.phase !== 'ready') return
    const waiting = state.page.goals.filter((goal) => goal.reached && !goal.celebrated_at && !claimed.current.has(goal.id))
    if (waiting.length === 0) return
    for (const goal of waiting) claimed.current.add(goal.id)
    void (async () => {
      let played = false
      for (const goal of waiting) {
        try {
          const response = await fetch(`/api/goals/${goal.id}/celebrate`, { method: 'POST' })
          const data = response.ok ? await response.json() as { celebrate?: boolean } : null
          if (data?.celebrate && !played) { played = true; fireConfetti(cards.current.get(goal.id)) }
        } catch { claimed.current.delete(goal.id) /* the next visit asks again */ }
      }
    })()
  }, [state])

  const remove = async () => {
    if (!removing) return
    setRemoveBusy(true); setRemoveError('')
    try {
      const response = await fetch(`/api/goals/${removing.id}`, { method: 'DELETE' })
      if (!response.ok && response.status !== 404) throw new Error('remove')
      setRemoving(null)
      showToast({ title: 'Goal removed', description: goalTitle(removing, removing.artist_name), type: 'success', duration: 3500 })
      await load(true)
    } catch { setRemoveError('Could not remove the goal. Try again.') }
    setRemoveBusy(false)
  }

  if (state.phase === 'loading') return <section className="goals" aria-label="Your goals"><Skeleton className="h-11 w-full" /><Skeleton className="h-40 w-full" /><Skeleton className="h-40 w-full" /></section>
  if (state.phase === 'error') return <section className="goals" aria-label="Your goals"><ErrorState title="Could not load your goals" description="Check your connection and try again." onRetry={() => { setState({ phase: 'loading' }); void load() }} /></section>

  const { page: { goals, starts, shows, artists }, max, now } = state
  const pictures: GoalPictures = { shows, artists, now }
  const year = showYear(now)
  const full = goals.length >= max
  const just = goals.filter((goal) => goal.reached && won.has(goal.id))
  const running = goals.filter((goal) => !goal.reached && goal.state === 'active').sort(nearest)
  const later = goals.filter((goal) => !goal.reached && goal.state === 'upcoming').sort((a, b) => (a.period_start ?? '').localeCompare(b.period_start ?? ''))
  const reached = goals.filter((goal) => goal.reached && !won.has(goal.id)).sort((a, b) => shows[b.finish!.show].date_time.localeCompare(shows[a.finish!.show].date_time))
  const ended = goals.filter((goal) => !goal.reached && goal.state === 'ended').sort((a, b) => (b.period_end ?? '').localeCompare(a.period_end ?? ''))
  const next = againYear(now)
  const title = (goal: GoalPageGoal) => goalTitle(goal, goal.artist_name)
  const edit = (goal: GoalPageGoal) => { edited.current = goal.id; setEditing(goal) }
  const askRemove = (goal: GoalPageGoal) => { setRemoveError(''); setRemoving(goal) }

  const menu = (goal: GoalPageGoal) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><IconButton label={`More options for ${title(goal)}`} size="icon" variant="ghost" className="goal-menu" data-goal-menu={goal.id}><MoreHorizontal aria-hidden="true" /></IconButton></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => setOpened(goal.id)}><Images />See what counted</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => edit(goal)}><Pencil />Edit goal</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => askRemove(goal)}><Trash2 />Remove goal</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  /** An artist goal shows the artist, any other the poster of the night that reached it. */
  const winner = (goal: GoalPageGoal, sizes: string) => (goal.kind === 'artist'
    ? <ArtistPicture id={goal.artist_id} name={goal.artist_name ?? 'Artist'} src={goal.artist_image} className="goal-winner" />
    : <ProfilePoster show={shows[goal.finish!.show]} sizes={sizes} />)

  const item = (goal: GoalPageGoal) => {
    const ahead = aheadSentence(goal, shows, now)
    return (
      <li key={goal.id} className="goal-item">
        <div className="goal-item-head">
          <h3>{title(goal)}</h3>
          <p className="goal-note">{periodNote(goal, now)}</p>
        </div>
        <p className="goal-count"><b>{goal.current.toLocaleString('en-US')}</b> of {goal.target.toLocaleString('en-US')}</p>
        {menu(goal)}
        <div className="goal-item-proof"><GoalProof goal={goal} pictures={pictures} onOpen={() => setOpened(goal.id)} /></div>
        <p className="goal-ahead">
          {ahead.before}{ahead.show && <Link href={showPath(ahead.show)}>{ahead.show.name}</Link>}{ahead.after}
          {listing && goal.kind === 'bucket_list' && <> <Link href={BUCKET_LIST}>Open bucket list</Link></>}
          {listing && goal.listed && <> They’re on your <Link href={BUCKET_LIST}>bucket list</Link>.</>}
        </p>
      </li>
    )
  }

  return (
    <section ref={section} className="goals" aria-label="Your goals">
      {goals.length === 0 && starts ? <GoalStarts starts={starts} pictures={pictures} onStart={(template) => setAdding({ template })} /> : (
        <div className="goals-top">
          <p className="goal-note">Only you see your goals.</p>
          <Button type="button" variant="outline" disabled={full} data-goal-add="" onClick={() => setAdding({})}><Plus aria-hidden="true" />Add goal</Button>
        </div>
      )}
      {full && <p className="goal-note">You have {max} goals, the most you can keep. Remove one to add another.</p>}

      {just.map((goal) => {
        const show = shows[goal.finish!.show]
        return (
          <section key={goal.id} className="goal-won motion-arrive" aria-label="Goal reached" ref={(node) => { if (node) cards.current.set(goal.id, node); else cards.current.delete(goal.id) }}>
            {winner(goal, '(min-width: 760px) 190px, 116px')}
            <div>
              <p className="goal-won-label">Goal reached</p>
              <h2>{title(goal)}</h2>
              <p><Link href={showPath(show)}>{shortTitle(show.title)}</Link>{show.venue && ` at ${show.venue}`} made it {goal.target.toLocaleString('en-US')} of {goal.target.toLocaleString('en-US')}.</p>
            </div>
            {menu(goal)}
          </section>
        )
      })}

      {running.length > 0 && <><h2 className="sr-only">Under way</h2><ul className="goal-items motion-arrive">{running.map(item)}</ul></>}
      {later.length > 0 && <><h2 className="goals-heading">Starting later</h2><ul className="goal-items motion-arrive">{later.map(item)}</ul></>}

      {reached.length > 0 && <>
        <h2 className="goals-heading">Reached <span>{reached.length}</span></h2>
        <ul className="goals-reached motion-arrive">
          {reached.map((goal) => {
            const show = shows[goal.finish!.show]
            return (
              <li key={goal.id}>
                <button type="button" className="goal-proof" aria-label={`${title(goal)}: see what counted`} onClick={() => setOpened(goal.id)}>{winner(goal, '80px')}</button>
                <div>
                  <h3>{title(goal)}</h3>
                  <p className="goal-note"><Check aria-hidden="true" />{periodLabel(goal, year)}, reached {nearDay(show, now)}</p>
                  <p className="goal-note"><Link href={showPath(show)}>{nightLine(show)}</Link></p>
                </div>
                {menu(goal)}
              </li>
            )
          })}
        </ul>
      </>}

      {ended.length > 0 && <>
        <h2 className="goals-heading">Ended</h2>
        <ul className="goals-ended motion-arrive">
          {ended.map((goal) => {
            const taken = goals.some((other) => other.kind === goal.kind && other.artist_id === goal.artist_id && other.period_kind === 'year' && other.period_start === yearPeriod(next).period_start)
            return (
              <li key={goal.id}>
                <div><h3>{title(goal)}</h3><p className="goal-note">{periodLabel(goal, year)}, {goal.current.toLocaleString('en-US')} of {goal.target.toLocaleString('en-US')}</p></div>
                {!taken && !full && <Button type="button" variant="outline" onClick={() => setAdding({ again: goal, year: next })}>Set it for {next}<span className="sr-only">: {title(goal)}</span></Button>}
                {menu(goal)}
              </li>
            )
          })}
        </ul>
      </>}

      <GoalSheet goal={goals.find((goal) => goal.id === opened) ?? null} pictures={pictures} onClose={() => setOpened(null)}
        onEdit={(goal) => { setOpened(null); edit(goal) }} onRemove={(goal) => { setOpened(null); askRemove(goal) }} />
      <GoalDialog open={adding !== null} onOpenChange={(open) => { if (!open) setAdding(null) }} year={year} seed={adding}
        onCreated={(name) => { showToast({ title: 'Goal added', description: name, type: 'success', duration: 3500 }); void load(true) }} />
      <GoalDialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null) }} year={year} goal={editing}
        onCreated={(name) => { showToast({ title: 'Goal saved', description: name, type: 'success', duration: 3500 }); void load(true) }}
        onCloseAutoFocus={(event) => { event.preventDefault(); section.current?.querySelector<HTMLElement>(`[data-goal-menu="${edited.current}"]`)?.focus({ preventScroll: true }) }} />
      <ConfirmDialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null) }} title="Remove this goal?"
        description={removing ? <><strong>{title(removing)}</strong> ({periodLabel(removing, year)}) will be removed. Your shows and history are not affected.</> : ''}
        confirmLabel="Remove goal" loadingLabel="Removing…" loading={removeBusy} error={removeError} onConfirm={() => void remove()}
        onCloseAutoFocus={(event) => { event.preventDefault(); section.current?.querySelector<HTMLElement>('[data-goal-add]:not(:disabled), .goal-first button')?.focus({ preventScroll: true }) }} />
    </section>
  )
}
