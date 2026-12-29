'use client'

import type { ReactNode } from 'react'
import { ArrowLeft, Check } from 'lucide-react'
import Link from '@/components/PressLink'
import { CorrectionValues, OutsideLink } from '@/components/corrections/CorrectionValues'
import type { CorrectionWork } from '@/components/corrections/useCorrectionWork'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/form'
import { topicLabel } from '@/lib/corrections'
import { settingsHref } from '@/lib/settings-sections'
import './corrections.css'

/** Above the editor that a correction opened: what is asked, and closing it. `children`: more buttons of the page. */
export function CorrectionWorkCard({ work: { correction, state, error, finish }, automatic = false, children }: { work: Omit<CorrectionWork, 'saved'>; /** Saving in the window that opened marks it as done by itself. */ automatic?: boolean; children?: ReactNode }) {
  if (state === null || state === 'reading') return null
  const back = <Button asChild variant="outline"><Link href={settingsHref('corrections')}><ArrowLeft aria-hidden="true" />Back to corrections</Link></Button>
  if (!correction) {
    return (
      <section className="correction-work" aria-label="Correction">
        <p role="status">{state === 'failed' ? 'The correction could not be read. You can still edit here, and close it in the list.' : 'This correction was answered or taken back in the meantime.'}</p>
        <div className="correction-actions">{back}</div>
      </section>
    )
  }
  const label = correction.record?.label ?? correction.record_label
  return (
    <section className="correction-work" aria-labelledby="correction-work">
      <h2 id="correction-work">Correction for {label}: {topicLabel(correction.kind, correction.topic)}</h2>
      {state === 'done' ? <p role="status">Done. {correction.requests.length === 1 ? 'The member who reported it is' : 'The members who reported it are'} told.</p> : (
        <>
          <CorrectionValues correction={correction}>
            {correction.requests.map(({ id, name, note, source_url }) => (note || source_url) && <div key={id}><dt>{name}</dt><dd>{note && <span className="correction-quote">{note}</span>}{note && source_url && <br />}{source_url && <OutsideLink href={source_url} />}</dd></div>)}
          </CorrectionValues>
          {automatic && <p className="text-xs text-muted-foreground">Once the proposed value is saved, this is marked as done.</p>}
        </>
      )}
      {error && <FieldError>{error}</FieldError>}
      <div className="correction-actions">
        {back}
        {state !== 'done' && children}
        {state !== 'done' && <Button type="button" variant={automatic ? 'outline' : 'default'} loading={state === 'closing'} onClick={() => void finish()}><Check aria-hidden="true" />Mark as done</Button>}
      </div>
    </section>
  )
}
