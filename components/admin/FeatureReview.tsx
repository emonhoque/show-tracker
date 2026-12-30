'use client'

import { useRef } from 'react'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { effects, type Draft, type FeaturesNow } from '@/lib/feature-admin'

/**
 * What the collected changes mean, before any of them is saved: every feature with its setting before and after, who gets or loses it, its parts, and what
 * stops or begins again behind it. Closing it in any other way than by its button changes nothing.
 */
export function FeatureReview({ status, draft, busy, onCancel, onConfirm }: { status: FeaturesNow; draft: Draft; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  const cancel = useRef<HTMLButtonElement>(null)
  const changes = effects(status, draft), many = changes.length !== 1
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onCancel() }}>
      <DialogContent size="form" busy={busy} onOpenAutoFocus={(event) => { event.preventDefault(); cancel.current?.focus() }}>
        <DialogHeader>
          <DialogTitle>{many ? `Save these ${changes.length} changes?` : 'Save this change?'}</DialogTitle>
          <DialogDescription>{many ? 'They take effect together, at once. ' : 'It takes effect at once. '}Nothing has changed yet.{changes.some(({ loses }) => loses) && ' Whoever loses a feature can no longer open its pages or save anything in it, also not by a saved address.'}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="access-review">
            {changes.map((change) => (
              <li key={change.feature} data-loses={change.loses ? '' : undefined}>
                <h3>{change.label}</h3>
                <p className="access-review-states">
                  {change.from === change.to ? change.to : <><span><span className="sr-only">From </span>{change.from}</span><ArrowRight aria-hidden="true" /><span className="sr-only"> to </span><strong>{change.to}</strong></>}
                </p>
                {[...change.who, ...change.list].map((line) => <p key={line}>{line}</p>)}
                {change.parts.length > 0 && <dl>{change.parts.map((part) => <div key={part.label}><dt>{part.label}</dt><dd>{part.text}</dd></div>)}</dl>}
                {change.means.length > 0 && <ul>{change.means.map((line) => <li key={line}>{line}</li>)}</ul>}
                {change.keeps && <p className="access-review-keeps">{change.keeps}</p>}
              </li>
            ))}
          </ul>
        </DialogBody>
        <DialogFooter>
          <Button ref={cancel} type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
          <Button type="button" variant={changes.some(({ loses }) => loses) ? 'destructive' : 'default'} loading={busy} onClick={onConfirm}>{busy ? 'Saving…' : many ? 'Confirm all changes' : 'Confirm change'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
