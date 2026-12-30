'use client'

import { Button } from '@/components/ui/button'

/** What is not saved yet, always in reach while a page of Access Management has something of it. Save only opens the confirmation. */
export function AccessBar({ text, note, blocked = false, busy, onDiscard, onSave }: {
  text: string; /** Why it cannot be saved, or what happened to the last try. */ note?: string; blocked?: boolean; busy: boolean; onDiscard: () => void; onSave: () => void
}) {
  return (
    <div className="admin-selection access-bar">
      <p role="status">{text}{note && <span>{note}</span>}</p>
      <div className="access-bar-actions">
        <Button type="button" variant="outline" disabled={busy} onClick={onDiscard}>Discard</Button>
        <Button type="button" disabled={busy || blocked} aria-haspopup="dialog" onClick={onSave}>Save changes</Button>
      </div>
    </div>
  )
}
