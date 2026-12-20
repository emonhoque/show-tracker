'use client'

import Link from 'next/link'
import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { formatAchievedOn, formatRecorded } from '@/components/achievements/format'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AchievementProgress } from '@/components/achievements/AchievementProgress'
import { CATEGORY_LABELS, TRACKS } from '@/lib/achievements/catalogue'
import type { Award, ConceptView } from '@/lib/achievements/present'
import type { EvidenceLabels } from '@/lib/achievements/evidence'
import { editionCount, evidenceRecords, recordKey, recordedEvidence, type QualifyingRecord, type QualifyingRecords } from '@/lib/achievements/qualifying'
import './achievements.css'

export type DetailSubject =
  | { kind: 'concept'; concept: ConceptView }
  /** Every earned edition of one secret achievement. */
  | { kind: 'secret'; awards: Award[] }

interface DetailRecords {
  evidence: EvidenceLabels
  qualifying: QualifyingRecords
}

/** A dialog on wide screens and a bottom sheet on phones. Each earned award keeps its own facts and records. */
export function AchievementDetail({ subject, evidence, qualifying, onClose }: DetailRecords & {
  subject: DetailSubject | null
  onClose: () => void
}) {
  return (
    <Dialog open={!!subject} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        className="flex max-h-[min(90dvh,48rem)] flex-col gap-0 sm:max-w-lg max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none max-sm:pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]"
      >
        {subject?.kind === 'concept' && <ConceptBody key={subject.concept.id} concept={subject.concept} evidence={evidence} qualifying={qualifying} />}
        {subject?.kind === 'secret' && subject.awards.length > 0 && (
          <SecretBody key={subject.awards[0].key} awards={subject.awards} evidence={evidence} qualifying={qualifying} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ConceptBody({ concept, ...details }: DetailRecords & { concept: ConceptView }) {
  const track = concept.kind === 'track' ? TRACKS.find((t) => t.id === concept.id) : null
  const next = concept.tiers?.find((tier) => !tier.award)
  return (
    <>
      <DialogHeader className="ach-detail-hero pe-0 sm:text-center">
        <AchievementMedal artKey={concept.artworkKey} state={concept.earned ? 'earned' : 'locked'} size={160} loading="eager" />
        <DialogTitle>{concept.name}</DialogTitle>
        <p className="ach-state" data-earned={concept.earned ? '' : undefined}>
          {CATEGORY_LABELS[concept.category]} · {concept.earned ? 'Earned' : 'Locked'}
        </p>
        <DialogDescription>
          {track ? (next ? `Next tier: ${next.name}` : 'Every tier earned.') : concept.requirement}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="grid content-start gap-4">
        {concept.progress && (
          <div className="ach-detail-section">
            <AchievementProgress progress={concept.progress} surface="detail" prefix={track ? 'Next tier: ' : ''} />
            {concept.scope === 'year' && <p className="ach-meta">Counts this year only. It starts again on January 1.</p>}
          </div>
        )}
        {track && concept.tiers ? (
          <section className="ach-detail-section">
            <h3>Tiers</h3>
            <MissingDates awards={concept.editions} />
            <ol className="ach-detail-list ach-tier-list">
              {concept.tiers.map((tier) => (
                <li key={tier.key} className="ach-detail-row">
                  <AchievementMedal artKey={tier.key} state={tier.award ? 'earned' : 'locked'} size={48} />
                  <div className="ach-tier-details">
                    <span className="ach-name">{tier.name}</span>
                    <span className="ach-meta">
                      {tier.award || !tier.progress
                        ? `${tier.threshold.toLocaleString('en-US')} ${tier.threshold === 1 ? track.unitOne : track.unit}`
                        : tier.progress.text}
                      {tier.award ? '' : ' · Locked'}
                    </span>
                    {tier.award && <AwardDetails award={tier.award} {...details} />}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        ) : (
          <AchievementHistory awards={concept.editions} scope={concept.scope} {...details} />
        )}
      </DialogBody>
    </>
  )
}

function SecretBody({ awards, ...details }: DetailRecords & { awards: Award[] }) {
  const first = awards[0]
  return (
    <>
      <DialogHeader className="ach-detail-hero pe-0 sm:text-center">
        <AchievementMedal secret="earned" secretArtwork={first.secret ?? undefined} size={160} loading="eager" />
        <DialogTitle>{first.name}</DialogTitle>
        <p className="ach-state" data-earned="">Secret · Earned</p>
        <DialogDescription>
          {first.description || (first.secret?.kind === 'merch' ? 'Own merch from the featured artist.' : 'See the featured artist live.')}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="grid content-start gap-4">
        <AchievementHistory awards={awards} scope={first.scope} {...details} />
      </DialogBody>
    </>
  )
}

function AchievementHistory({ awards, scope, ...details }: DetailRecords & { awards: readonly Award[]; scope: Award['scope'] }) {
  if (!awards.length) return null
  const yearly = scope === 'year'
  const editions = yearly ? [...awards].sort((a, b) => (b.scopeYear ?? 0) - (a.scopeYear ?? 0)) : awards
  return (
    <section className="ach-detail-section">
      <h3>{yearly ? 'Earned Editions' : 'Achievement information'}</h3>
      <MissingDates awards={editions} />
      {yearly ? (
        <ol className="ach-detail-list ach-editions">
          {editions.map((award) => <YearEdition key={award.id} award={award} {...details} />)}
        </ol>
      ) : <AwardDetails award={editions[0]} {...details} />}
    </section>
  )
}

function awardRecords(award: Award, { evidence, qualifying }: DetailRecords) {
  const readable = (records: QualifyingRecord[]) => records.filter((record) => !('id' in record) || evidence[record.id])
  return { recorded: readable(evidenceRecords(award.evidence)), current: readable(qualifying[award.id] ?? []) }
}

function YearEdition({ award, ...details }: DetailRecords & { award: Award }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const records = awardRecords(award, details)
  // Attendances, not references: a show and its artist are one record (FC-048, QA-006).
  const { count: total, unit } = editionCount(records.recorded, records.current)
  return (
    <li className="ach-edition">
      <Button variant="ghost" className="ach-edition-toggle w-full justify-between" aria-expanded={open}
        aria-controls={panelId} onClick={() => setOpen((value) => !value)}>
        <span className="ach-name">{award.scopeYear}</span>
        <span className="ach-edition-summary">
          {total > 0 && <span className="ach-meta">{total.toLocaleString('en-US')} {total === 1 ? unit : `${unit}s`}</span>}
          <ChevronDown aria-hidden="true" className="ach-edition-chevron" />
        </span>
      </Button>
      <div id={panelId} className="ach-edition-body" hidden={!open}>
        {open && <AwardDetails award={award} {...details} records={records} />}
      </div>
    </li>
  )
}

function MissingDates({ awards }: { awards: readonly Award[] }) {
  const missing = awards.filter((award) => !award.achievedOn).length
  if (!missing) return null
  const message = awards.length === 1 ? 'The achievement date was not recorded.'
    : missing === awards.length ? 'Only the recorded dates are available for these awards.'
      : 'Some awards have a recorded date only.'
  return <p className="ach-meta">{message}</p>
}

function AwardDetails({ award, records, ...details }: DetailRecords & { award: Award; records?: ReturnType<typeof awardRecords> }) {
  const { recorded, current } = records ?? awardRecords(award, details)
  return (
    <div className="ach-award-details">
      {recorded.length > 0 && <QualifyingList title="Recorded award evidence" {...recordedEvidence(recorded)} evidence={details.evidence} />}
      {current.length > 0 && <QualifyingList title="Current qualifying records" records={current} evidence={details.evidence} />}
      <EditionFacts award={award} />
    </div>
  )
}

const SUBJECT_LABELS: Partial<Record<string, string>> = { artist: 'Artist', venue: 'Venue', group: 'Event' }

function QualifyingList({ title, records, items, subject = [], evidence }: {
  title: string
  records?: QualifyingRecord[]
  /** Recorded evidence: what its shows have in common, named once above them (FC-048, QA-006). */
  subject?: QualifyingRecord[]
  items?: QualifyingRecord[]
  evidence: EvidenceLabels
}) {
  const list = items ?? records ?? []
  return (
    <div className="ach-qualifying-group">
      <p className="ach-meta">{title}</p>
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
      <ul className="ach-qualifying-list">
        {list.map((record, index) => {
          const known = 'id' in record ? evidence[record.id] : null
          const label = known?.label ?? ('label' in record ? record.label : '')
          return (
            <li key={`${recordKey(record)}:${index}`}>
              <span>
                {known ? <Button asChild variant="link" className="inline h-auto min-w-0 p-0 text-start whitespace-normal">
                  <Link href={known.href} prefetch={false}>{label}</Link>
                </Button> : label}
                {known?.detail && <span className="ach-meta ach-record-date"> · {formatAchievedOn(known.detail)}</span>}
              </span>
              {record.count !== undefined && <span className="ach-meta ach-show-count">{record.count} {record.count === 1 ? 'show' : 'shows'}</span>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Dates of one held edition. */
function EditionFacts({ award }: { award: Award }) {
  return (
    <dl className="ach-facts">
      {award.achievedOn && <><dt>Achieved</dt><dd>{formatAchievedOn(award.achievedOn)}</dd></>}
      <dt>Recorded</dt>
      <dd>{formatRecorded(award.recordedAt)}</dd>
    </dl>
  )
}
