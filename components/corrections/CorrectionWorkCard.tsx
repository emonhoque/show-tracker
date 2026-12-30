'use client'

import { useState, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import Link from '@/components/PressLink'
import { CorrectionValues, OutsideLink } from '@/components/corrections/CorrectionValues'
import { DeclineDialog } from '@/components/corrections/DeclineDialog'
import type { CorrectionWork } from '@/components/corrections/useCorrectionWork'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/form'
import { topicLabel } from '@/lib/corrections'
import { settingsHref } from '@/lib/settings-sections'
import './corrections.css'

/** Above the editor that a correction opened: what is suggested, and reviewing it. `children`: the page's own action, which opens the right editor. */
export function CorrectionWorkCard({ work: { correction, state, error, finish, declined }, automatic = false, children }: { work: Omit<CorrectionWork, 'saved'>; /** Saving the suggested value resolves it by itself. */ automatic?: boolean; children?: ReactNode }) {
  const [declining, setDeclining] = useState(false)
  if (state === null || state === 'reading') return null
  const back = <Button asChild variant="ghost" className="correction-back"><Link href={settingsHref('corrections')}><ArrowLeft aria-hidden="true" />Corrections</Link></Button>
  if (!correction) {
    return (
      <section className="correction-work" aria-label="Correction">
        <p role="status">{state === 'failed' ? 'Could not load this correction. You can still make the change here.' : 'This correction was already reviewed or withdrawn.'}</p>
        <div className="correction-actions">{back}</div>
      </section>
    )
  }
  const label = correction.record?.label ?? correction.record_label
  const closed = state === 'done' || state === 'declined', people = correction.requests.length
  return (
    <section className="correction-work" aria-labelledby="correction-work">
      <h2 id="correction-work">{label}: {topicLabel(correction.kind, correction.topic)}</h2>
      {closed ? <p role="status">Correction {state === 'done' ? 'resolved' : 'declined'}. {people} {people === 1 ? 'member' : 'members'} notified.</p> : (
        <>
          <CorrectionValues correction={correction}>
            {correction.requests.map(({ id, name, note, source_url }) => (note || source_url) && <div key={id}><dt>{name}</dt><dd>{note && <span className="correction-quote">{note}</span>}{note && source_url && <br />}{source_url && <OutsideLink href={source_url} />}</dd></div>)}
          </CorrectionValues>
          {automatic && <p className="correction-note">Saving the suggested value resolves this correction.</p>}
        </>
      )}
      {error && <FieldError>{error}</FieldError>}
      <div className="correction-actions">
        {back}
        {!closed && (
          <>
            <Button type="button" variant="outline" disabled={state === 'closing'} onClick={() => setDeclining(true)}>Decline</Button>
            {children}
            <Button type="button" variant={automatic ? 'outline' : 'default'} loading={state === 'closing'} onClick={() => void finish()}>Resolve</Button>
          </>
        )}
      </div>
      {declining && <DeclineDialog correction={correction} onClose={() => setDeclining(false)} onDone={() => { setDeclining(false); declined() }} />}
    </section>
  )
}
