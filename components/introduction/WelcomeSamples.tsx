'use client'

import type { CSSProperties, ReactNode } from 'react'
import dynamic from 'next/dynamic'
import {
  Bookmark, Check, CircleCheck, CloudOff, Eye, EyeOff, QrCode, Shirt, Star, Tent, Ticket, TicketCheck,
} from 'lucide-react'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { MedalPlace, ProgressRing } from '@/components/achievements/MedalPlace'
import { GeneratedShowArt } from '@/components/artwork/GeneratedShowArt'
import { ActionButton, Button } from '@/components/ui/button'
import { useFeature } from '@/components/features/FeatureVisibility'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { drawerTones } from '@/lib/achievements/cabinet'
import { medalBack } from '@/lib/achievements/medal-svg'
import { generatedShowArt } from '@/lib/artwork/generated-show-art'
import { stampSpec } from '@/lib/passport-stamps'
import {
  countdownTo, NIGHT_TIMES, PAST, RELEASE, SAMPLE, stillAhead, TIMETABLE, UPCOMING, type WelcomeEvent,
} from '@/lib/welcome/sample'
import '@/components/achievements/cabinet.css'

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

/** The drawing and its lettering load when the stamps are looked at. */
const VenueStampArt = dynamic(() => import('@/components/passport/VenueStampArt').then((module) => module.VenueStampArt), { ssr: false })

/** Drawn like the member's own (VenueStampArt); only the look is chosen here, so that the four differ. */
const stampOf = (event: WelcomeEvent, code: string, design: number) => ({
  event, art: { key: `welcome:${event.venue}`, name: event.venue, city: event.city, code, day: event.first, spec: stampSpec(event.venue, design) },
})
const STAMPS = [
  stampOf(PAST.illeniumClub, 'BOS', 112),
  stampOf(PAST.illeniumHall, 'BOS', 64),
  stampOf(PAST.lostLands, 'THO', 39),
  stampOf(UPCOMING.roadrunner, 'BOS', 83),
]

const MEDALS = [
  { id: 'debut', artKey: 'first_show', name: 'Debut', engraved: ['Big Night Live', 'Mar 1, 2020'], say: 'Your first show, engraved on the back.' },
  { id: 'festival', artKey: 'festival_debut', name: 'Festival Debut', engraved: ['Lost Lands', 'Sep 20, 2024'], say: 'Your first festival: Lost Lands, at Legend Valley.' },
  { id: 'ten', artKey: 'shows_10', name: 'Double Digits', progress: { current: 5, threshold: 10, text: '5 of 10 shows' }, say: 'Five of ten shows: the ring closes as you get nearer.' },
  { id: 'next', artKey: 'shows_25', name: 'Veteran', say: 'Every medal has its place in the drawer before you earn it.' },
] as const

const YEARS: readonly (readonly [string, readonly WelcomeEvent[]])[] = [
  ['20', [PAST.illeniumClub]], ['21', []], ['22', []], ['23', []], ['24', [PAST.lostLands]], ['25', [PAST.illeniumHall]], ['26', [PAST.excision, PAST.edc]],
]

function Passport({ tried, change }: SampleProps) {
  return (
    <>
      <ul className="sample-stamps" aria-label="Venue stamps">
        {STAMPS.map(({ event, art }) => {
          const next = event === UPCOMING.roadrunner, planned = next && !tried.inked
          return (
            <li key={art.key} data-fresh={next && tried.inked ? '' : undefined}>
              <span className="sr-only">{event.venue}, {event.city}, {planned ? 'not yet' : next ? 'first visit' : event.when}</span>
              <VenueStampArt stamp={{ ...art, planned }} onFailed={() => {}} />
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

/** The Badges page's own drawer: medals lie in it, and what is still to earn has its place. */
function Badges({ tried, change }: SampleProps) {
  return (
    <>
      <ul className="cab-drawer cab-felt sample-drawer" aria-label="Badges" style={drawerTones('milestones') as CSSProperties}>
        {MEDALS.map((medal) => {
          const { id, artKey, name } = medal
          const turned = tried.turned === id
          const back = turned && 'engraved' in medal ? medalBack({ artKey, idPrefix: `welcome-${id}` }) : null
          return (
            <li key={id}>
              <button type="button" className="cab-well" aria-pressed={turned} aria-label={name} data-empty={'engraved' in medal ? undefined : ''}
                onClick={() => change({ turned: turned ? null : id })}>
                {!('engraved' in medal) ? <><MedalPlace artKey={artKey} />{'progress' in medal && <ProgressRing progress={medal.progress} />}</>
                  : back ? (
                    <span key="back" className="sample-back sample-turns" style={{ color: back.ink }}>
                      {/* The drawing comes from bundled constants (lib/achievements/medal-svg.ts). */}
                      <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: back.svg }} />
                      <span className="sample-engraving"><b>{medal.engraved[0]}</b>{medal.engraved[1]}</span>
                    </span>
                  ) : <AchievementMedal artKey={artKey} size={96} loading="eager" className={turned ? undefined : 'sample-front'} />}
              </button>
              <b>{name}</b>
              <span className="cab-sub">{'engraved' in medal ? medal.engraved[1] : 'progress' in medal ? medal.progress.text : 'Not earned yet'}</span>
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
  const Icon = tried.revealed ? EyeOff : Eye
  // What the member leaves out below is left out here too; the panel keeps its height, so no switch moves under a finger.
  const spending = useFeature('spending'), merch = useFeature('merch')
  return (
    <Sample>
      {/* As beside every total in the application (PrivacyToggle): the control has a place of its own and the amounts line up. */}
      <div className="sample-head">
        <p className="sample-label">{spending ? 'Example spending' : 'Example'}</p>
        {spending && <ActionButton type="button" aria-label={`${tried.revealed ? 'Hide' : 'Reveal'} amounts`} onClick={() => change({ revealed: !tried.revealed })}>
          <Icon aria-hidden="true" />{tried.revealed ? 'Hide' : 'Reveal'}
        </ActionButton>}
      </div>
      <ul className="sample-spending" aria-label={spending ? 'Spending' : 'With each show'}>
        {SAMPLE.spending.filter(({ id }) => id !== 'merch' || merch).map(({ id, title, note, amount }) => (
          <li key={id} className="sample-row">
            {id === 'ticket' ? <Art title={UPCOMING.roadrunner.title} className="sample-cover" /> : <span className="sample-cover sample-merch" aria-hidden="true"><Shirt /></span>}
            <span className="sample-text"><b>{title}</b><span>{id === 'ticket' && <TicketCheck aria-hidden="true" />}{note}</span></span>
            {spending && <span className="sample-amount">
              {tried.revealed ? amount : <><span aria-hidden="true">$••</span><span className="sr-only">Amount hidden</span></>}
            </span>}
          </li>
        ))}
      </ul>
    </Sample>
  )
}
