'use client'

import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

/**
 * Shown where text that was typed but never saved has been put back (lib/settings-drafts.ts). It is a polite status, never an alert,
 * and carries the one way out: Discard returns the editor to what is saved. `subject` makes the button names unique on a page that has
 * several editors ("Discard restored username changes"). `onContinue` is for a notice that sits outside its editor (a dialog that is closed).
 */
export function RestoredDraftNotice({ subject, onDiscard, onContinue }: {
  subject: string
  onDiscard: () => void
  onContinue?: () => void
}) {
  return (
    <Alert tone="info" className="settings-draft-notice">
      <div className="settings-draft-notice-body">
        <p>Restored your unsaved changes.</p>
        <div className="settings-draft-notice-actions">
          {onContinue && <Button type="button" variant="outline" size="sm" aria-label={`Continue editing ${subject}`} onClick={onContinue}>Continue editing</Button>}
          <Button type="button" variant="outline" size="sm" aria-label={`Discard restored ${subject} changes`} onClick={onDiscard}>Discard</Button>
        </div>
      </div>
    </Alert>
  )
}
