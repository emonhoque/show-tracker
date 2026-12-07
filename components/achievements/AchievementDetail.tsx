'use client'

import Link from 'next/link'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { formatAchievedOn, formatRecorded } from '@/components/achievements/format'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ProgressBar } from '@/components/ui/progress'
import { CATEGORY_LABELS, DEFINITIONS, TRACKS } from '@/lib/achievements/catalogue'
import type { Award, ConceptView } from '@/lib/achievements/present'
import type { EvidenceLabels } from '@/lib/achievements/evidence'

export type DetailSubject =
  | { kind: 'concept'; concept: ConceptView }
  /** Every earned edition of one secret achievement. */
  | { kind: 'secret'; awards: Award[] }

/**
 * The one achievement detail (MAINT-12 §8): a dialog on wide screens and a bottom sheet on phones. Artwork, description,
 * requirement, status, progress where measurable, tiers or editions, and for each held edition its achievement date
 * ("Achieved"), recorded date ("Recorded") and the records that demonstrate it. A historical award says its
 * achievement date was not recorded; nothing is invented.
 */
export function AchievementDetail({ subject, evidence, onClose }: {
  subject: DetailSubject | null
  evidence: EvidenceLabels
  onClose: () => void
}) {
  return (
    <Dialog open={!!subject} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        className="flex max-h-[min(90dvh,48rem)] flex-col gap-0 sm:max-w-lg max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none max-sm:pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]"
      >
        {subject?.kind === 'concept' && <ConceptBody concept={subject.concept} evidence={evidence} />}
        {subject?.kind === 'secret' && subject.awards.length > 0 && <SecretBody awards={subject.awards} evidence={evidence} />}
      </DialogContent>
    </Dialog>
  )
}

function ConceptBody({ concept, evidence }: { concept: ConceptView; evidence: EvidenceLabels }) {
  const track = concept.kind === 'track' ? TRACKS.find((t) => t.id === concept.id) : null
  return (
    <>
      <DialogHeader className="ach-detail-hero pe-0 sm:text-center">
        <AchievementMedal artKey={concept.artworkKey} state={concept.earned ? 'earned' : 'locked'} size={160} loading="eager" />
        <DialogTitle>{concept.name}</DialogTitle>
        <p className="ach-state" data-earned={concept.earned ? '' : undefined}>
          {CATEGORY_LABELS[concept.category]} · {concept.earned ? 'Earned' : 'Locked'}
        </p>
        <DialogDescription>{concept.description}</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid content-start gap-4">
        <section className="ach-detail-section">
          <h3>{track ? 'Next' : 'Requirement'}</h3>
          <p className="ach-meta">
            {track && concept.tiers?.every((tier) => tier.award) ? 'Every tier earned.' : concept.requirement}
          </p>
          {concept.kind === 'standalone' && <p className="ach-meta">{concept.status}</p>}
          {concept.progress && (
            <div className="ach-progress">
              <ProgressBar value={concept.progress.current} max={concept.progress.threshold} size="sm" label={concept.progress.text} />
              <span className="ach-progress-text">{concept.progress.text}</span>
            </div>
          )}
        </section>
        {track && concept.tiers && (
          <section className="ach-detail-section">
            <h3>Tiers</h3>
            <ol className="ach-detail-list">
              {concept.tiers.map((tier) => (
                <li key={tier.key} className="ach-detail-row">
                  <AchievementMedal artKey={tier.key} state={tier.award ? 'earned' : 'locked'} size={48} />
                  <div className="ach-text">
                    <span className="ach-name">{tier.name}</span>
                    <span className="ach-meta">
                      {tier.threshold.toLocaleString('en-US')} {tier.threshold === 1 ? track.unitOne : track.unit}
                      {tier.award ? '' : ' · Locked'}
                    </span>
                    {tier.award && <EditionFacts award={tier.award} evidence={evidence} />}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}
        {!track && concept.editions.length > 0 && (
          <section className="ach-detail-section">
            <h3>{concept.scope === 'year' ? 'Earned years' : 'Earned'}</h3>
            <ol className="ach-detail-list">
              {concept.editions.map((award) => (
                <li key={award.id} className="ach-text">
                  {award.scopeYear !== null && <span className="ach-name">{award.scopeYear}</span>}
                  <EditionFacts award={award} evidence={evidence} />
                </li>
              ))}
            </ol>
          </section>
        )}
      </DialogBody>
    </>
  )
}

function SecretBody({ awards, evidence }: { awards: Award[]; evidence: EvidenceLabels }) {
  const first = awards[0]
  const editions = [...awards].sort((a, b) => (b.scopeYear ?? 0) - (a.scopeYear ?? 0))
  return (
    <>
      <DialogHeader className="ach-detail-hero pe-0 sm:text-center">
        <AchievementMedal secret="earned" imageUrl={first.secret?.imageUrl} size={160} loading="eager" />
        <DialogTitle>{first.name}</DialogTitle>
        <p className="ach-state" data-earned="">Secret · Earned</p>
        <DialogDescription>{first.description}</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid content-start gap-4">
        <section className="ach-detail-section">
          <h3>{first.scope === 'year' ? 'Earned years' : 'Earned'}</h3>
          <ol className="ach-detail-list">
            {editions.map((award) => (
              <li key={award.id} className="ach-text">
                {award.scopeYear !== null && <span className="ach-name">{award.scopeYear}</span>}
                <EditionFacts award={award} evidence={evidence} />
              </li>
            ))}
          </ol>
        </section>
      </DialogBody>
    </>
  )
}

/** Achieved, Recorded and the evidence of one held edition. */
function EditionFacts({ award, evidence }: { award: Award; evidence: EvidenceLabels }) {
  const shows = (award.evidence?.shows ?? []).map((id) => evidence[id]).filter(Boolean)
  const merch = (award.evidence?.merch ?? []).map((id) => evidence[id]).filter(Boolean)
  const single = (['artist', 'venue', 'group'] as const)
    .map((kind) => ({ kind, label: award.evidence?.[kind] ? evidence[award.evidence[kind]!] : undefined }))
    .filter((entry) => entry.label)
  const original = award.superseded ? DEFINITIONS[award.key]?.requirement : null
  return (
    <dl className="ach-facts">
      <dt>Achieved</dt>
      <dd>{award.achievedOn ? formatAchievedOn(award.achievedOn) : 'Achievement date not recorded'}</dd>
      <dt>Recorded</dt>
      <dd>{formatRecorded(award.recordedAt)}</dd>
      {original && (<><dt>Version</dt><dd>Earned under the original requirement: {original}</dd></>)}
      {single.map(({ kind, label }) => (
        <FactLink key={kind} term={kind === 'artist' ? 'Artist' : kind === 'venue' ? 'Venue' : 'Group'} label={label!} />
      ))}
      {shows.length > 0 && (
        <>
          <dt>{shows.length === 1 ? 'Show' : 'Shows'}</dt>
          <dd>
            {shows.map((show, index) => (
              <span key={show.href}>
                {index > 0 && ', '}
                <Link href={show.href}>{show.label}</Link>{show.detail ? ` (${formatAchievedOn(show.detail)})` : ''}
              </span>
            ))}
          </dd>
        </>
      )}
      {merch.length > 0 && (
        <>
          <dt>Merch</dt>
          <dd>{merch.map((item) => item.label).join(', ')}</dd>
        </>
      )}
    </dl>
  )
}

function FactLink({ term, label }: { term: string; label: { label: string; href: string } }) {
  return (
    <>
      <dt>{term}</dt>
      <dd><Link href={label.href}>{label.label}</Link></dd>
    </>
  )
}
