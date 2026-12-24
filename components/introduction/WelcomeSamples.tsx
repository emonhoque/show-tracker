'use client'

import type { CSSProperties, ReactNode } from 'react'
import {
  Bookmark, Check, CircleCheck, CircleDashed, CloudOff, Eye, EyeOff, Medal, QrCode, Shirt, Star, Tent, Ticket, TicketCheck,
} from 'lucide-react'
import { GeneratedShowArt } from '@/components/artwork/GeneratedShowArt'
import { Button } from '@/components/ui/button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { generatedShowArt } from '@/lib/artwork/generated-show-art'
import {
  countdownTo, NIGHT_TIMES, PAST, RELEASE, SAMPLE, stillAhead, TIMETABLE, UPCOMING, type WelcomeEvent,
} from '@/lib/welcome/sample'

/*
 * Something to try in each step of the welcome (DEC-827, DEC-828). Drawings with sample data (lib/welcome/sample.ts): no
 * request, no storage, and nothing of the member's is read or changed. What was tried is kept only while the welcome is
 * open, so going back finds it as it was, and a plan starred in step 2 can be ticked off in step 3.
 */

export interface Tried {
  plan: string | null
  night: 'day' | 'festival'
  packed: readonly string[]
  starred: readonly string[]
  seen: readonly string[]
  tracking: boolean
  history: 'passport' | 'badges' | 'goals' | 'replay'
  inked: boolean
  turned: string | null
  revealed: boolean
}
export const NOTHING_TRIED: Tried = {
  plan: null, night: 'day', packed: ['ticket'], starred: [], seen: [], tracking: false, history: 'passport', inked: false, turned: null, revealed: false,
}
export interface SampleProps { tried: Tried; change: (patch: Partial<Tried>) => void; today: string }

const flip = (list: readonly string[], id: string) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id])
const gradient = (title: string) => { const { from, to } = generatedShowArt({ title }).gradient; return `linear-gradient(160deg, ${from}, ${to})` }
const tint = (title: string) => ({ '--sample-tint': generatedShowArt({ title }).gradient.to }) as CSSProperties

function Art({ title, className }: { title: string; className: string }) {
  return <span className={className} aria-hidden="true"><GeneratedShowArt title={title} decorative /></span>
}

/** A plain group: no frame and no label to see; its name says what it is to a screen reader. */
function Sample({ children }: { children: ReactNode }) {
  return <div className="sample" role="group" aria-label="Sample to try: nothing you change here is saved">{children}</div>
}

const PLANS = [
  { id: 'roadrunner', kind: 'Show', icon: Ticket, event: UPCOMING.roadrunner, line: SAMPLE.going.roadrunner },
  { id: 'edc', kind: 'Festival', icon: Tent, event: UPCOMING.edc, line: SAMPLE.going.edc },
  { id: 'forest', kind: 'Festival', icon: Tent, event: UPCOMING.forest, line: SAMPLE.going.forest },
] as const

export function PlansSample({ tried, change, today }: SampleProps) {
  const plans = PLANS.filter(({ event }) => stillAhead(event, today))
  const plan = plans.find(({ id }) => id === tried.plan)
  if (plans.length === 0) return null
  return (
    <Sample>
      <div aria-live="polite">
        {plan ? (
          <div key={plan.id} className="sample-hero sample-arrives" style={tint(plan.event.title)}>
            <Art title={plan.event.title} className="sample-poster" />
            <div>
              <p className="sample-soon">{countdownTo(plan.event, today)}</p>
              <p className="sample-name">{plan.event.title}</p>
              <p>{plan.event.when} · {plan.event.venue}</p>
              <p>{plan.line}</p>
              <p className="sample-ticket"><Ticket aria-hidden="true" />Ticket: not yet</p>
            </div>
          </div>
        ) : (
          <div className="sample-hero" data-empty="">
            <p className="sample-name">Your next show leads Home</p>
            <p>Say Going to one below</p>
          </div>
        )}
      </div>
      <ul className="sample-plans" aria-label="The group’s next plans">
        {plans.map(({ id, kind, icon: Icon, event }) => {
          const going = tried.plan === id
          return (
            <li key={id}>
              <span className="sample-kind"><Icon aria-hidden="true" />{kind}</span>
              <span className="sample-text"><b>{event.title}</b><span>{event.when} · {event.detail}</span></span>
              <Button type="button" size="sm" variant={going ? 'default' : 'outline'} className="min-h-11" aria-pressed={going}
                aria-label={`Going: ${event.title}`} onClick={() => change({ plan: going ? null : id })}>
                {going && <Check aria-hidden="true" />}Going
              </Button>
            </li>
          )
        })}
      </ul>
    </Sample>
  )
}

export function NightSample({ tried, change, today }: SampleProps) {
  const show: WelcomeEvent = UPCOMING.roadrunner
  // The day of a show is drawn only for one still to come.
  const hasDay = stillAhead(show, today)
  const night = hasDay ? tried.night : 'festival'
  const planned = tried.starred.length
  return (
    <Sample>
      {hasDay && (
        <SegmentedControl label="Preview" value={night} onValueChange={(value) => change({ night: value })} className="sample-tabs"
          options={[{ value: 'day', label: 'Concert Day' }, { value: 'festival', label: 'Festival Mode' }]} />
      )}
      {night === 'day' ? (
        <>
          <div className="sample-pass">
            <span className="sample-code" aria-hidden="true"><QrCode /></span>
            <span><b>{show.title}</b><span>{show.when} · {show.venue}</span></span>
          </div>
          <ol className="sample-times">{NIGHT_TIMES.map(([time, label]) => <li key={label}><b>{time}</b>{label}</li>)}</ol>
          <ul className="sample-chips" aria-label="Checklist">
            {SAMPLE.checklist.map(([id, label]) => {
              const packed = tried.packed.includes(id)
              return (
                <li key={id}>
                  <button type="button" aria-pressed={packed} className="sample-chip" data-tick="" onClick={() => change({ packed: flip(tried.packed, id) })}>
                    <span aria-hidden="true">{packed && <Check />}</span>{label}
                  </button>
                </li>
              )
            })}
          </ul>
          <p className="sample-aside"><CloudOff aria-hidden="true" />Saved on this device: works without signal</p>
        </>
      ) : (
        <>
          <p className="sample-label">{TIMETABLE.title}</p>
          <ul className="sample-sets">
            {TIMETABLE.sets.map(({ id, artist, time }) => {
              const starred = tried.starred.includes(id)
              return (
                <li key={id}>
                  <button type="button" aria-pressed={starred} onClick={() => change({ starred: flip(tried.starred, id) })}>
                    <b>{artist}</b><span>{time}</span>{starred && <Star aria-hidden="true" />}
                  </button>
                </li>
              )
            })}
          </ul>
          <p className="sample-say" aria-live="polite">
            {planned ? `${planned} ${planned === 1 ? 'set' : 'sets'} in your plan` : 'Tap the sets you want to see'}
          </p>
        </>
      )}
    </Sample>
  )
}

export function MusicSample({ tried, change }: SampleProps) {
  const seen = TIMETABLE.sets.filter(({ id }) => tried.seen.includes(id))
  const { bucket } = SAMPLE
  const found = tried.seen.includes(bucket.set)
  return (
    <Sample>
      <div className="sample-row">
        <Art title={RELEASE.title} className="sample-cover" />
        <span className="sample-text"><b>{RELEASE.title}</b><span>{RELEASE.artist} · {RELEASE.kind} · {RELEASE.date}</span></span>
        <Button type="button" size="sm" variant={tried.tracking ? 'default' : 'outline'} className="min-h-11" aria-pressed={tried.tracking}
          aria-label={`Track ${RELEASE.artist}`} onClick={() => change({ tracking: !tried.tracking })}>
          {tried.tracking ? <><Check aria-hidden="true" />Tracking</> : 'Track'}
        </Button>
      </div>
      <div className="sample-part">
        <p className="sample-label">{TIMETABLE.title} · Artists Seen</p>
        <ul className="sample-chips" aria-label="Artists you saw">
          {TIMETABLE.sets.map(({ id, artist }) => {
            const ticked = tried.seen.includes(id)
            return (
              <li key={id}>
                <button type="button" aria-pressed={ticked} className="sample-chip" onClick={() => change({ seen: flip(tried.seen, id) })}>
                  {ticked && <Check aria-hidden="true" />}{artist}
                </button>
              </li>
            )
          })}
        </ul>
        <p className="sample-say" aria-live="polite">
          {seen.length === 0 ? 'Tap who you saw' : `You saw ${seen.length} of ${TIMETABLE.sets.length}. ${seen.length === 1 ? `That’s your first ${seen[0].artist}.` : 'All of them for the first time.'}`}
        </p>
      </div>
      <div className="sample-part">
        <p className="sample-label">Bucket list</p>
        <div className="sample-bucket" data-done={found ? '' : undefined} aria-live="polite">
          {found ? <CircleCheck aria-hidden="true" /> : <Bookmark aria-hidden="true" />}
          <span className="sample-text"><b>{bucket.name}</b><span>{found ? bucket.seen : bucket.waiting}</span></span>
        </div>
      </div>
    </Sample>
  )
}

const STAMPS = [
  { event: PAST.illeniumClub, shape: 'rect', color: '#d6336c', turn: -4 },
  { event: PAST.illeniumHall, shape: 'oval', color: '#1c7ed6', turn: 3 },
  { event: PAST.lostLands, shape: 'round', color: '#e0612c', turn: -2 },
  { event: UPCOMING.roadrunner, shape: 'rect', color: '#2f8f8b', turn: 5, next: true },
] as const

const MEDALS = [
  { id: 'debut', name: 'Debut', icon: Ticket, state: 'won', color: '#c98a00', engraved: 'Big Night Live, Mar 1, 2020', say: 'Your first show, engraved on the back.' },
  { id: 'festival', name: 'Festival Debut', icon: Tent, state: 'won', color: '#d9561f', engraved: 'Lost Lands, Sep 2024', say: 'Your first festival: Lost Lands, at Legend Valley.' },
  { id: 'ten', name: 'Double Digits', icon: Medal, state: 'near', color: '#77778a', engraved: '5 of 10 shows', say: 'Five of ten shows: the ring closes as you get nearer.' },
  { id: 'next', name: 'Still to earn', icon: CircleDashed, state: 'empty', color: '#77778a', engraved: 'A place for every medal', say: 'Every medal has its place in the drawer before you earn it.' },
] as const

const YEARS: readonly (readonly [string, readonly WelcomeEvent[]])[] = [
  ['20', [PAST.illeniumClub]], ['21', []], ['22', []], ['23', []], ['24', [PAST.lostLands]], ['25', [PAST.illeniumHall]], ['26', [PAST.excision, PAST.edc]],
]

function Passport({ tried, change }: SampleProps) {
  return (
    <>
      <ul className="sample-stamps" aria-label="Venue stamps">
        {STAMPS.map(({ event, shape, color, turn, ...rest }) => {
          const waiting = 'next' in rest && !tried.inked
          return (
            <li key={event.venue} data-shape={shape} data-waiting={waiting ? '' : undefined} data-fresh={'next' in rest && tried.inked ? '' : undefined}
              style={{ '--stamp': color, '--turn': `${turn}deg` } as CSSProperties}>
              <b>{event.venue}</b><span>{event.city}</span><span>{waiting ? 'Not yet' : 'next' in rest ? 'First visit' : event.when}</span>
            </li>
          )
        })}
      </ul>
      <Button type="button" size="sm" variant="outline" className="min-h-11 justify-self-start" aria-pressed={tried.inked} onClick={() => change({ inked: !tried.inked })}>
        {tried.inked ? 'Back to before' : 'After a first show at Roadrunner'}
      </Button>
      <p className="sample-say" aria-live="polite">{tried.inked ? 'Inked: a new venue in your Passport.' : 'Every venue you’ve been to has its stamp.'}</p>
    </>
  )
}

function Badges({ tried, change }: SampleProps) {
  return (
    <>
      <ul className="sample-drawer" aria-label="Badges">
        {MEDALS.map(({ id, name, icon: Icon, state, color, engraved }) => {
          const turned = tried.turned === id
          return (
            <li key={id}>
              <button type="button" aria-pressed={turned} aria-label={name} data-state={state} style={{ '--medal': color } as CSSProperties}
                onClick={() => change({ turned: turned ? null : id })}>
                {turned ? <i key="back" className="sample-turns">{engraved}</i> : <><span className="sample-disc" aria-hidden="true"><Icon /></span>{name}</>}
              </button>
            </li>
          )
        })}
      </ul>
      <p className="sample-say" aria-live="polite">{MEDALS.find(({ id }) => id === tried.turned)?.say ?? 'Tap a medal to turn it over'}</p>
    </>
  )
}

function Goals({ today }: SampleProps) {
  const done = [PAST.lostLands, PAST.edc] as const
  const next: WelcomeEvent | null = stillAhead(UPCOMING.forest, today) ? UPCOMING.forest : null
  const { title, target } = SAMPLE.goal
  return (
    <>
      <p className="sample-label">{title}</p>
      <ol className="sample-goal" aria-hidden="true">
        {Array.from({ length: target }, (_, i) => {
          const event = done[i] ?? (i === done.length ? next : null)
          return <li key={i} data-state={i < done.length ? 'done' : event ? 'planned' : undefined} style={event ? { backgroundImage: gradient(event.title) } : undefined} />
        })}
      </ol>
      <p className="sample-say">
        <b>{done.length} so far:</b> Lost Lands 2024 and EDC Las Vegas 2026.
        {next && ` ${next.title}, ${next.when}, dimmed, would make ${done.length + 1}.`}
      </p>
    </>
  )
}

function Replay({ tried }: SampleProps) {
  const seen = TIMETABLE.sets.filter(({ id }) => tried.seen.includes(id)).map(({ artist }) => artist.toUpperCase())
  const more = SAMPLE.seenBefore.filter(([, times]) => times > 1)
  const once = [...SAMPLE.seenBefore.filter(([, times]) => times === 1).map(([name]) => name as string), ...seen]
  return (
    <>
      <div className="sample-replay" aria-hidden="true">
        <div className="sample-bill">
          <small>My festival lineup · All time</small>
          {more.map(([name, times]) => <b key={name}>{name} <i>×{times}</i></b>)}
          <span>{once.join(' · ')}</span>
        </div>
        <ol className="sample-years">
          {YEARS.map(([year, events]) => <li key={year}>{events.map((event) => <i key={event.first} style={{ backgroundImage: gradient(event.title) }} />)}<span>{year}</span></li>)}
        </ol>
      </div>
      <p className="sample-say">Recap tells your years in posters, and makes images to share.</p>
      <div className="sample-noposter">
        <Art title={PAST.excision.title} className="sample-poster" />
        <p><b>No poster?</b> A show without one gets artwork of its own, everywhere it appears.</p>
      </div>
    </>
  )
}

const HISTORY = { passport: Passport, badges: Badges, goals: Goals, replay: Replay }

export function HistorySample(props: SampleProps) {
  const { tried, change } = props
  const View = HISTORY[tried.history]
  return (
    <Sample>
      <SegmentedControl label="Preview" value={tried.history} onValueChange={(history) => change({ history })} className="sample-tabs"
        options={[{ value: 'passport', label: 'Passport' }, { value: 'badges', label: 'Badges' }, { value: 'goals', label: 'Goals' }, { value: 'replay', label: 'Recap' }]} />
      <View {...props} />
    </Sample>
  )
}

export function YoursSample({ tried, change }: SampleProps) {
  return (
    <Sample>
      <ul className="sample-spending" aria-label="Spending">
        {SAMPLE.spending.map(({ id, title, note, amount }, index) => (
          <li key={id} className="sample-row">
            {id === 'ticket' ? <Art title={UPCOMING.roadrunner.title} className="sample-cover" /> : <span className="sample-cover sample-merch" aria-hidden="true"><Shirt /></span>}
            <span className="sample-text"><b>{title}</b><span>{id === 'ticket' && <TicketCheck aria-hidden="true" />}{note}</span></span>
            <span className="sample-amount">
              {tried.revealed ? amount : <><span aria-hidden="true">$••</span><span className="sr-only">Amount hidden</span></>}
              {index === 0 && (
                <Button type="button" variant="ghost" size="icon" className="size-11" aria-pressed={tried.revealed}
                  aria-label={tried.revealed ? 'Hide amounts' : 'Reveal amounts'} onClick={() => change({ revealed: !tried.revealed })}>
                  {tried.revealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Sample>
  )
}
