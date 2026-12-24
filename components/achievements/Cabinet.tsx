'use client'

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { AchievementProgress } from '@/components/achievements/AchievementProgress'
import { AwardMedal } from '@/components/achievements/AwardMedal'
import { MedalPlace, ProgressRing } from '@/components/achievements/MedalPlace'
import { formatAchievedOn, formatRecorded } from '@/components/achievements/format'
import {
  cabinetDrawers, drawerLabel, drawerTones, placeOf, secretGroups, yearDrawers, yearKind, type DrawerKind, type StatusFilter, type TrackRow,
} from '@/lib/achievements/cabinet'
import { accomplishment, artworkKeyOf, type Award, type ConceptView } from '@/lib/achievements/present'
import { MOTION, prefersReducedMotion, whenReadyToMove } from '@/lib/motion'

/** Sealed places drawn for secrets still hidden; the count in words is always exact. */
const SEALED_SHOWN = 9
const FRONT_MEDALS = 6
/** How long a medal takes to appear above its place and fall into it (cabinet.css "cab-fade", then "cab-drop"). */
const DROP_MS = 120 + 650
/** The page is drawn anew when the medal lies still, not in its last frames. */
const LANDED_MS = DROP_MS + 80
/** The longest the reveal stays over a drawer that is being made ready. */
const COVERED_LIMIT_MS = 500

export interface CabinetProps {
  by: 'kind' | 'year'
  query: string
  status: StatusFilter
  concepts: readonly ConceptView[]
  secrets: { earned: readonly Award[]; hidden: number }
  awards: readonly Award[]
  newIds: ReadonlySet<string>
  /** The open drawer; a search opens every drawer it finds something in. */
  open: string | null
  onOpen: (drawer: string | null) => void
  onConcept: (concept: ConceptView, tier?: string) => void
  onAward: (award: Award) => void
  /** An award whose medal falls into its place now, and the end of that. */
  arriving: Award | null
  /** Its drawer stands open and drawn: what covers the page may go. The medal falls when it has. */
  onReady?: () => Promise<void>
  onArrived: (place: HTMLElement | null) => void
}

/**
 * The cabinet (FT-0186): a drawer for each category, lined in its medals' colour, with a place cut for every achievement; or a
 * drawer for each year with the medals earned in it. One drawer is open at a time, and what lies in a drawer is not drawn before it
 * is first opened.
 */
export function Cabinet({ by, query, status, concepts, secrets, awards, newIds, open, onOpen, onConcept, onAward, arriving, onReady, onArrived }: CabinetProps) {
  const chest = useRef<HTMLDivElement>(null)
  const done = useRef(onArrived)
  const uncover = useRef(onReady)
  useLayoutEffect(() => { done.current = onArrived; uncover.current = onReady })

  // The medal that arrives. Its drawer is opened, brought into view and drawn while the reveal still covers it. Then the reveal fades,
  // and after it the medal falls: one thing at a time. The page is told when it has landed.
  const arrivingPlace = arriving && placeOf(arriving)
  useLayoutEffect(() => {
    if (!arrivingPlace) return
    const place = chest.current?.querySelector<HTMLElement>(`[data-place="${CSS.escape(arrivingPlace)}"]`) ?? null
    place?.scrollIntoView({ block: 'center' })
    let landed = 0
    const land = (after: number) => { landed = window.setTimeout(() => done.current(place), after) }
    if (!place || prefersReducedMotion()) {
      void uncover.current?.()
      land(MOTION.slow)
      return () => window.clearTimeout(landed)
    }
    let callOff = whenReadyToMove(place.closest<HTMLElement>('.cab-drawer') ?? place, 0, () => {
      let over = false
      callOff = () => { over = true }
      void Promise.resolve(uncover.current?.()).then(() => {
        if (!over) callOff = whenReadyToMove(place, MOTION.fast, () => { place.dataset.drop = ''; land(LANDED_MS) })
      })
    }, COVERED_LIMIT_MS)
    return () => { callOff(); window.clearTimeout(landed); delete place.dataset.drop }
  }, [arrivingPlace])

  const searching = query.trim() !== ''
  const toggle = (id: string) => {
    onOpen(open === id ? null : id)
    if (open === id) return
    // The drawer above it may have closed meanwhile: keep the one just opened in view.
    window.setTimeout(() => {
      const drawer = chest.current?.querySelector<HTMLElement>(`[data-drawer="${id}"]`)
      const top = drawer?.getBoundingClientRect().top ?? 0
      if (drawer && (top < 64 || top > window.innerHeight - 260)) drawer.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    }, prefersReducedMotion() ? 0 : MOTION.slow + 20)
  }
  const drawer = (id: string, kind: DrawerKind, title: string, tally: string, front: ReactNode[], tray: () => ReactNode) => (
    <Drawer key={id} id={id} kind={kind} title={title} tally={tally} front={front.slice(0, FRONT_MEDALS)} open={searching || open === id}
      onToggle={searching ? undefined : () => toggle(id)}>{tray}</Drawer>
  )
  const isNew = (held: readonly Award[]) => held.some((award) => newIds.has(award.id))
  const well = { onConcept, isNew, arriving: arrivingPlace }

  const drawers: ReactNode[] = by === 'year'
    ? yearDrawers(awards, query).map(({ year, awards: earned }) => drawer(
      `year-${year ?? 'unknown'}`, yearKind(year), year === null ? 'Date not known' : String(year),
      `${earned.length} ${earned.length === 1 ? 'medal' : 'medals'}`,
      earned.slice(0, FRONT_MEDALS).map((award) => <AwardMedal key={award.id} award={award} size={40} />),
      () => (
        <ul className="cab-wells">
          {earned.map((award) => (
            <li key={award.id}>
              <Well label={`${award.name}, ${accomplishment(award)}`} onOpen={() => onAward(award)}><AwardMedal award={award} size={96} /></Well>
              <b>{award.name}</b>
              {newIds.has(award.id) && <New />}
              {award.tier && <span className="cab-sub">{accomplishment(award)}</span>}
              <span className="cab-sub">{award.achievedOn ? formatAchievedOn(award.achievedOn) : `Recorded ${formatRecorded(award.recordedAt)}`}</span>
            </li>
          ))}
        </ul>
      ),
    ))
    : cabinetDrawers(concepts, query, status).map(({ kind, tracks, singles, filled, places, front }) => drawer(
      kind, kind, drawerLabel(kind), `${filled} of ${places}`,
      front.slice(0, FRONT_MEDALS).map((concept) => <AchievementMedal key={concept.id} artKey={concept.artworkKey} size={40} />),
      () => (
        <>
          {tracks.map((row) => <Track key={row.concept.id} row={row} {...well} />)}
          {singles.length > 0 && (
            <ul className="cab-wells" data-count={singles.length}>{singles.map((concept) => <Single key={concept.id} concept={concept} {...well} />)}</ul>
          )}
        </>
      ),
    ))

  // The secrets come last: the ones found by name, and the rest as a count of identical sealed places.
  const found = by === 'kind' && status !== 'locked' ? secretGroups(secrets.earned, query) : []
  const sealed = by === 'kind' && status !== 'earned' && !searching ? secrets.hidden : 0
  if (found.length || sealed) {
    drawers.push(drawer('secret', 'secret', drawerLabel('secret'), secrets.hidden ? `${secretGroups(secrets.earned).length} found` : 'All found',
      found.map(([first]) => <AwardMedal key={first.key} award={first} size={40} />),
      () => (
        <>
          <ul className="cab-wells">
            {found.map((editions) => (
              <li key={editions[0].key}>
                <Well label={`${editions[0].name}, earned`} place={editions[0].key} arriving={arrivingPlace === editions[0].key} onOpen={() => onAward(editions[0])}>
                  <AwardMedal award={editions[0]} size={96} />
                </Well>
                <Years editions={editions} />
                <b>{editions[0].name}</b>
                {isNew(editions) && <New />}
              </li>
            ))}
            {Array.from({ length: Math.min(sealed, SEALED_SHOWN) }, (_, index) => (
              <li key={index} aria-hidden="true"><span className="cab-well" data-empty=""><AchievementMedal secret="locked" size={96} /></span></li>
            ))}
          </ul>
          {sealed > 0 && <p className="cab-hint">{sealed} still hidden. Each one stays unnamed until you earn it.</p>}
        </>
      )))
  }

  if (!drawers.length) return <p className="ach-empty" role="status">No achievements match. Clear the search or choose another filter.</p>
  return <div ref={chest} className="cab-chest" data-receiving={arriving ? '' : undefined}>{drawers}</div>
}

/** One drawer: a front that says what is in it, and a tray that slides open. */
function Drawer({ id, kind, title, tally, front, open, onToggle, children }: {
  id: string; kind: DrawerKind; title: string; tally: string; front: ReactNode[]; open: boolean
  /** Absent while a search holds the drawer open. */
  onToggle?: () => void
  children: () => ReactNode
}) {
  const [opened, setOpened] = useState(open)
  if (open && !opened) setOpened(true)
  return (
    <section className="cab-drawer" data-drawer={id} data-open={open ? '' : undefined} style={drawerTones(kind) as CSSProperties}>
      <h3>
        <button type="button" className="cab-front" aria-expanded={open} aria-controls={`cab-tray-${id}`} aria-disabled={onToggle ? undefined : true} onClick={onToggle}>
          <span className="cab-title">{title}</span>
          <span className="cab-peek" aria-hidden="true">{front}</span>
          <span className="cab-tally">{tally}</span>
          <ChevronDown aria-hidden="true" />
        </button>
      </h3>
      <div id={`cab-tray-${id}`} className="cab-tray" inert={!open}>
        <div><div className="cab-felt">{(open || opened) && children()}</div></div>
      </div>
    </section>
  )
}

interface WellContext {
  onConcept: (concept: ConceptView, tier?: string) => void
  isNew: (held: readonly Award[]) => boolean
  arriving: string | null
}

/** The place of one medal. The name and what is missing are its accessible name. */
function Well({ label, place, empty = false, top = false, arriving = false, onOpen, children }: {
  label: string; place?: string; empty?: boolean; top?: boolean; arriving?: boolean; onOpen: () => void; children: ReactNode
}) {
  return (
    <button type="button" className="cab-well" data-place={place} data-empty={empty ? '' : undefined} data-top={top ? '' : undefined}
      data-arriving={arriving ? '' : undefined} aria-haspopup="dialog" aria-label={label} onClick={onOpen}>
      {children}
    </button>
  )
}

const New = () => <span className="ach-new">New</span>

/** A tier named by its own number ("10 Venues") adds nothing to the count beside it. */
const saysCount = (name: string) => /^\d/.test(name)

/** A milestone track as one row: its tiers in order, the highest earned one largest, a ring around the next. */
function Track({ row: { concept, tiers }, onConcept, isNew, arriving }: WellContext & { row: TrackRow }) {
  const all = concept.tiers!
  const top = all.findLast((tier) => tier.award)
  const next = all.find((tier) => !tier.award)
  return (
    <div className="cab-track" data-count={all.length}>
      <div className="cab-groove">
        {tiers.map((tier) => {
          const place = `${concept.id}:${tier.key}`
          return (
            <Well key={tier.key} place={place} empty={!tier.award} top={tier === top} arriving={arriving === place} onOpen={() => onConcept(concept, tier.key)}
              label={`${tier.name}, ${tier.award ? 'earned' : `not earned${tier.progress ? `, ${tier.progress.text}` : ''}`}`}>
              {tier.award
                ? <AchievementMedal artKey={artworkKeyOf(tier.award)} size={tier === top ? 96 : 56} />
                : <><MedalPlace artKey={tier.key} />{tier === next && tier.progress && tier.progress.current > 0 && <ProgressRing progress={tier.progress} />}</>}
            </Well>
          )
        })}
      </div>
      <p>
        <b>{concept.name}</b>
        {isNew(concept.editions) && <New />}
        <span className="cab-sub">{!next ? 'Every tier earned' : !next.progress ? next.requirement : saysCount(next.name) || next.name === concept.name ? next.progress.text : `${next.progress.text} to ${next.name}`}</span>
      </p>
    </div>
  )
}

/** Any other achievement: its medal or its empty place, the years a yearly one was earned, and what is left to do. */
function Single({ concept, onConcept, isNew, arriving }: WellContext & { concept: ConceptView }) {
  const { progress, earned } = concept
  const started = progress && progress.current > 0
  return (
    <li>
      <Well place={concept.id} empty={!earned} arriving={arriving === concept.id} onOpen={() => onConcept(concept)}
        label={`${concept.name}, ${earned ? 'earned' : 'not earned'}`}>
        {earned ? <AchievementMedal artKey={concept.artworkKey} size={96} /> : <MedalPlace artKey={concept.artworkKey} />}
        {started && <ProgressRing progress={progress} />}
      </Well>
      <Years editions={concept.editions} />
      <b>{concept.name}</b>
      {isNew(concept.editions) && <New />}
      {started ? <AchievementProgress progress={progress} surface="place" /> : !earned && <span className="cab-sub">{concept.requirement}</span>}
    </li>
  )
}

/** The bar on a yearly medal: the year, or how many years. Years not earned are never listed (MAINT-12 §6.3). */
function Years({ editions }: { editions: readonly Award[] }) {
  const years = new Set(editions.flatMap((award) => award.scopeYear ?? []))
  if (!years.size) return null
  return <span className="cab-bar">{years.size === 1 ? [...years][0] : `${years.size} years`}</span>
}
