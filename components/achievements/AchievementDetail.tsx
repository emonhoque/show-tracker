'use client'

import Link from '@/components/PressLink'
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type Ref } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { AchievementProgress } from '@/components/achievements/AchievementProgress'
import { AwardMedal } from '@/components/achievements/AwardMedal'
import { MedalPlace, ProgressRing } from '@/components/achievements/MedalPlace'
import { TurningMedal } from '@/components/achievements/TurningMedal'
import { formatAchievedOn, formatRecorded } from '@/components/achievements/format'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { drawerLabel, drawerTones, type DrawerKind } from '@/lib/achievements/cabinet'
import { artworkKeyOf, type Award, type ConceptView, type ProgressView } from '@/lib/achievements/present'
import type { EvidenceLabels } from '@/lib/achievements/evidence'
import { editionCount, evidenceRecords, recordKey, recordedEvidence, type QualifyingRecord, type QualifyingRecords } from '@/lib/achievements/qualifying'
import './achievements.css'
import './cabinet.css'

/** What the detail opens on. `select` is a tier's key or an award's id; without it the highest tier or the latest year. */
export type DetailSubject = (
  | { kind: 'concept'; concept: ConceptView }
  /** Every earned edition of one secret achievement. */
  | { kind: 'secret'; awards: Award[] }
) & { select?: string; back?: boolean }

interface DetailRecords {
  evidence: EvidenceLabels
  qualifying: QualifyingRecords
}

/** One medal of the detail: a tier, a year, or the achievement itself. */
interface Face {
  id: string
  artKey: string | null
  award: Award | null
  name: string
  description: string
  requirement: string | null
  progress: ProgressView | null
}

function facesOf(subject: DetailSubject): { title: string; drawer: DrawerKind; choose: 'tier' | 'year' | null; faces: Face[] } {
  if (subject.kind === 'secret') {
    const [first] = subject.awards
    return {
      title: first.name, drawer: 'secret', choose: first.scope === 'year' ? 'year' : null,
      faces: subject.awards.map((award) => ({
        id: award.id, artKey: null, award, name: award.name, requirement: null, progress: null,
        description: award.description || (award.secret?.kind === 'merch' ? 'Own merch from the featured artist.' : 'See the featured artist live.'),
      })),
    }
  }
  const { concept } = subject
  if (concept.tiers) {
    return {
      title: concept.name, drawer: concept.category, choose: 'tier',
      faces: concept.tiers.map((tier) => ({
        id: tier.key, artKey: tier.key, award: tier.award, name: tier.name, requirement: tier.requirement, progress: tier.progress,
        description: tier.award?.description ?? '',
      })),
    }
  }
  const face = { artKey: concept.artworkKey, name: concept.name, description: concept.description, requirement: concept.requirement, progress: concept.progress }
  const editions = concept.scope === 'year' ? [...concept.editions].sort((a, b) => (b.scopeYear ?? 0) - (a.scopeYear ?? 0)) : concept.editions
  return {
    title: concept.name, drawer: concept.category, choose: concept.scope === 'year' && editions.length ? 'year' : null,
    faces: editions.length ? editions.map((award) => ({ ...face, id: award.id, artKey: artworkKeyOf(award), award })) : [{ ...face, id: concept.id, award: null }],
  }
}

/**
 * One achievement (FT-0186): the medal, which turns over to its engraving, its tiers or years to choose from, and below it everything
 * known about the chosen one. A dialog on wide screens and a sheet from the bottom on phones. `onStep` moves to the achievement
 * beside it in the cabinet.
 */
export function AchievementDetail({ subject, evidence, qualifying, onClose, onStep }: DetailRecords & {
  subject: DetailSubject | null
  onClose: () => void
  onStep?: (by: 1 | -1) => void
}) {
  // Kept while the dialog leaves, so it does not empty on its way out.
  const [last, setLast] = useState(subject)
  if (subject && subject !== last) setLast(subject)
  const shown = subject ?? last
  const shownKey = !shown ? null : shown.kind === 'concept' ? shown.concept.id : shown.awards[0].key
  // The body is drawn anew for each achievement: the button that was pressed gives way to its successor, which takes the keyboard over.
  const content = useRef<HTMLDivElement>(null)
  const pressed = useRef<1 | -1 | null>(null)
  useEffect(() => {
    if (pressed.current === null) return
    content.current?.querySelector<HTMLElement>(`[data-step="${pressed.current}"]`)?.focus({ preventScroll: true })
    pressed.current = null
  }, [shownKey])
  const step = onStep && ((by: 1 | -1) => { pressed.current = by; onStep(by) })
  const keys = (event: KeyboardEvent) => {
    if (!onStep || event.altKey || event.metaKey || event.ctrlKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
    event.preventDefault()
    onStep(event.key === 'ArrowLeft' ? -1 : 1)
  }
  return (
    <Dialog open={!!subject} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="cab-detail" onKeyDown={keys} onOpenAutoFocus={(event) => {
        const medal = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('.cab-coin')
        if (medal) { event.preventDefault(); medal.focus({ preventScroll: true }) }
      }}>
        {shown && <DetailBody key={shownKey} ref={content} subject={shown} evidence={evidence} qualifying={qualifying} onStep={step} />}
      </DialogContent>
    </Dialog>
  )
}

function DetailBody({ subject, onStep, ref, ...details }: DetailRecords & { subject: DetailSubject; ref: Ref<HTMLDivElement>; onStep?: (by: 1 | -1) => void }) {
  const { title, drawer, choose, faces } = facesOf(subject)
  const [chosen, setChosen] = useState(() => {
    const asked = subject.select ? faces.findIndex((face) => face.id === subject.select || face.award?.id === subject.select) : -1
    return Math.max(0, asked >= 0 ? asked : choose === 'tier' ? faces.findLastIndex((face) => face.award) : 0)
  })
  const [over, setOver] = useState(!!subject.back)
  const face = faces[chosen]
  const { award, progress } = face
  const choice = (index: number) => ({ 'aria-pressed': index === chosen, onClick: () => { setChosen(index); setOver(false) } })
  return (
    <div ref={ref} className="cab-detail-scroll">
      <div className="cab-stage" style={drawerTones(drawer) as CSSProperties}>
        <div className="cab-stage-bar">
          {onStep && <button type="button" aria-label="Previous achievement" data-step="-1" onClick={() => onStep(-1)}><ChevronLeft aria-hidden="true" /></button>}
          <span>{drawerLabel(drawer)}{choose === 'tier' ? ` · ${title}` : ''}</span>
          {onStep && <button type="button" aria-label="Next achievement" data-step="1" onClick={() => onStep(1)}><ChevronRight aria-hidden="true" /></button>}
        </div>
        {award ? (
          <TurningMedal key={face.id} artKey={award.secret ? null : artworkKeyOf(award)} over={over} onTurn={setOver} front={<AwardMedal award={award} size={160} loading="eager" />}>
            <Engraving award={award} {...details} />
          </TurningMedal>
        ) : (
          <div className="cab-coin">
            <span className="cab-well" data-empty="">
              <MedalPlace artKey={face.artKey!} />
              {progress && progress.current > 0 && <ProgressRing progress={progress} />}
            </span>
            <span className="cab-cue">Not earned yet</span>
          </div>
        )}
        {choose === 'tier' && (
          <div className="cab-choose-tier" role="group" aria-label="Tiers">
            {faces.map((tier, index) => (
              <button key={tier.id} type="button" className="cab-well" data-empty={tier.award ? undefined : ''} {...choice(index)}
                aria-label={`${tier.name}, ${tier.award ? 'earned' : 'not earned'}${tier.progress ? `, ${tier.progress.text}` : ''}`}>
                {tier.award ? <AchievementMedal artKey={artworkKeyOf(tier.award)} size={48} /> : <MedalPlace artKey={tier.artKey!} />}
              </button>
            ))}
          </div>
        )}
        {choose === 'year' && faces.length > 1 && (
          <div className="cab-choose-year" role="group" aria-label="Years earned">
            {faces.map((edition, index) => <button key={edition.id} type="button" className="cab-bar" {...choice(index)}>{edition.award!.scopeYear}</button>)}
          </div>
        )}
      </div>
      <div className="cab-facts">
        <div>
          <DialogTitle>{face.name}</DialogTitle>
          <DialogDescription>{award ? face.description : face.requirement}</DialogDescription>
          {award && face.requirement && <p className="ach-meta">{face.requirement}</p>}
        </div>
        {progress && (
          <div className="cab-progress">
            <AchievementProgress progress={progress} surface="detail" />
            {subject.kind === 'concept' && subject.concept.scope === 'year' && <p className="ach-meta">Counts this year only. It starts again on January 1.</p>}
          </div>
        )}
        {award && <AwardDetails key={award.id} award={award} {...details} />}
      </div>
    </div>
  )
}

/**
 * What the back of the medal says. Only what the award's own record establishes: a show or item is named when the evidence holds
 * exactly one, or one on the very day it was achieved; a missing date is never replaced by another.
 */
function Engraving({ award, evidence }: { award: Award; evidence: EvidenceLabels }) {
  const { items } = recordedEvidence(evidenceRecords(award.evidence))
  const known = items.flatMap((record) => ('id' in record && evidence[record.id] ? [evidence[record.id]] : []))
  const onDay = known.filter((record) => record.detail && record.detail === award.achievedOn)
  const named = items.length === 1 ? known[0] : onDay.length === 1 ? onDay[0] : null
  return (
    <>
      <b>{award.name}</b>
      {named && <span>{named.label}</span>}
      <em>{award.achievedOn ? formatAchievedOn(award.achievedOn) : award.scopeYear ?? `Recorded ${formatRecorded(award.recordedAt)}`}</em>
    </>
  )
}

function awardRecords(award: Award, { evidence, qualifying }: DetailRecords) {
  const readable = (records: QualifyingRecord[]) => records.filter((record) => !('id' in record) || evidence[record.id])
  return { recorded: readable(evidenceRecords(award.evidence)), current: readable(qualifying[award.id] ?? []) }
}

const LISTED = 5

/** The records behind one award, and its dates. */
function AwardDetails({ award, ...details }: DetailRecords & { award: Award }) {
  const { recorded, current } = awardRecords(award, details)
  const { subject, items } = recordedEvidence(recorded)
  // Attendances, not references: a show and its artist are one record (FC-048, QA-006).
  const { count, unit } = editionCount(recorded, current)
  const shows = items.some((record) => 'id' in record && record.kind === 'shows')
  return (
    <div className="ach-award-details">
      {recorded.length > 0 && (
        <QualifyingList title={!shows ? 'The record behind it' : items.length === 1 ? 'The show behind it' : 'The shows behind it'}
          subject={subject} records={items} evidence={details.evidence} />
      )}
      {current.length > 0 && <QualifyingList title="Counting toward it now" records={current} evidence={details.evidence} />}
      {award.scopeYear !== null && count > 1 && <p className="ach-meta">{count.toLocaleString('en-US')} {unit}s in {award.scopeYear}</p>}
      <dl className="ach-facts">
        <div><dt>Achieved</dt><dd>{award.achievedOn ? formatAchievedOn(award.achievedOn) : 'Date not recorded'}</dd></div>
        <div><dt>Recorded</dt><dd>{formatRecorded(award.recordedAt)}</dd></div>
      </dl>
    </div>
  )
}

const SUBJECT_LABELS: Partial<Record<string, string>> = { artist: 'Artist', venue: 'Venue', group: 'Event' }

function QualifyingList({ title, records, subject = [], evidence }: {
  title: string
  records: readonly QualifyingRecord[]
  /** Recorded evidence: what its shows have in common, named once above them (FC-048, QA-006). */
  subject?: readonly QualifyingRecord[]
  evidence: EvidenceLabels
}) {
  const [all, setAll] = useState(false)
  const listId = useId()
  return (
    <section className="ach-qualifying-group">
      <h3>{title}</h3>
      {subject.map((record) => {
        const known = 'id' in record ? evidence[record.id] : null
        if (!known || !('id' in record)) return null
        return (
          <p key={recordKey(record)} className="ach-record-subject">
            <span className="ach-meta">{SUBJECT_LABELS[record.kind] ?? 'Record'}: </span>
            <Button asChild variant="link" className="inline h-auto min-w-0 p-0 text-start whitespace-normal">
              <Link href={known.href} prefetch={false}>{known.label}</Link>
            </Button>
          </p>
        )
      })}
      <ul id={listId} className="ach-qualifying-list">
        {records.slice(0, all ? undefined : LISTED).map((record, index) => {
          const known = 'id' in record ? evidence[record.id] : null
          const label = known?.label ?? ('label' in record ? record.label : '')
          return (
            <li key={`${recordKey(record)}:${index}`}>
              <span>
                {known ? <Button asChild variant="link" className="inline h-auto min-w-0 p-0 text-start whitespace-normal">
                  <Link href={known.href} prefetch={false}>{label}</Link>
                </Button> : label}
              </span>
              {known?.detail && <span className="ach-meta">{formatAchievedOn(known.detail)}</span>}
              {record.count !== undefined && <span className="ach-meta">{record.count} {record.count === 1 ? 'show' : 'shows'}</span>}
            </li>
          )
        })}
      </ul>
      {records.length > LISTED && !all && (
        <Button variant="ghost" className="w-full justify-between" aria-controls={listId} onClick={() => setAll(true)}>
          {records.length - LISTED} more<ChevronDown aria-hidden="true" />
        </Button>
      )}
    </section>
  )
}
