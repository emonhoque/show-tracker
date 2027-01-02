'use client'

import { useIsClient } from '@/lib/hooks/browser-state'
import { useState, type ReactNode } from 'react'
import { Bus, ChevronRight, Clock, ExternalLink, Map, Megaphone, Plus, ShieldCheck, Tent, TriangleAlert, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog, DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input, Textarea } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import {
  FESTIVAL_INFO_KINDS, INFO_BODY_MAX, INFO_TITLE_MAX, isInfoUrl, itemsOfKind,
  type FestivalInfoItem, type FestivalInfoKind,
} from '@/lib/companion/festival-info-items'
import { failureText } from '@/lib/failure-text'
import { savedAtText } from '@/lib/offline/snapshot'
import { fetchNew } from '@/lib/create-once'

/*
 * Festival information (FT-0174, D-06): the administrator's reference entries for the festival, readable by every member and by the
 * device's saved copy offline. Plain text and https links only; nothing here is a chat. Announcements lead the page, because a change
 * matters more than anything under it; the rest is one card, written out like the page's other cards. Administrators edit it all
 * behind one Edit button, as they do the times and the day-of information.
 */

const KIND_ICON: Record<FestivalInfoKind, LucideIcon> = { announcement: Megaphone, map: Map, transport: Bus, facility: Tent, policy: ShieldCheck }
const OPEN_LABEL: Record<FestivalInfoKind, string> = { map: 'Open the map', announcement: 'Open the link', transport: 'Open the link', facility: 'Open the link', policy: 'Read the full policy' }
const GUIDE_KINDS = FESTIVAL_INFO_KINDS.filter((kind) => kind.id !== 'announcement')
const LONG_TEXT = 280

/** In the member's own time zone, which only the browser knows. */
function Posted({ at }: { at: string }) {
  return useIsClient() ? `Posted ${new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : 'Posted'
}

/** Whether the information card has anything to show a member. */
export const hasFestivalGuide = (info: readonly FestivalInfoItem[]) => info.some((item) => item.kind !== 'announcement')

/** The entry's text as written; a long one is cut to a few lines with a button for the rest. */
function EntryText({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > LONG_TEXT
  return (
    <>
      <p className="companion-info-text" data-clamped={long && !open ? '' : undefined}>{text}</p>
      {long && <button type="button" className="companion-info-more" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{open ? 'Show less' : 'Read more'}</button>}
    </>
  )
}

function Entry({ item }: { item: FestivalInfoItem }) {
  return (
    <>
      <p className="companion-info-title">{item.title}</p>
      {item.body && <EntryText text={item.body} />}
      {item.url && isInfoUrl(item.url) && (
        <a className="companion-info-link" href={item.url} target="_blank" rel="noopener noreferrer">
          {OPEN_LABEL[item.kind]}<ExternalLink aria-hidden="true" /><span className="sr-only"> ({item.title}, opens in a new tab)</span>
        </a>
      )}
    </>
  )
}

/** What the device's saved copy says about its age; a warning once it is old during the festival. */
export function FestivalSavedNote({ savedAt, stale }: { savedAt: string; stale: boolean }) {
  const Icon = stale ? TriangleAlert : Clock
  return (
    <p className="companion-info-saved" role="status" data-stale={stale ? 'true' : undefined}>
      <Icon aria-hidden="true" />
      <span>
        {stale
          ? `Saved ${savedAtText(savedAt)}. This may be out of date: maps, policies and announcements change. Check again when you have signal.`
          : `Saved ${savedAtText(savedAt)}. It is the copy on this device, so it works without signal.`}
      </span>
    </p>
  )
}

/** The announcements, newest first, in the festival's own color. Nothing at all when there are none. */
export function FestivalAnnouncements({ info, now, action }: { info: readonly FestivalInfoItem[]; now: Date; action?: ReactNode }) {
  const items = itemsOfKind(info, 'announcement')
  if (items.length === 0) return null
  return (
    <section className="show-detail-section companion-news" aria-labelledby="festival-news-title">
      <div className="show-detail-section-head">
        <h2 id="festival-news-title" className="companion-news-heading"><Megaphone aria-hidden="true" />{items.length === 1 ? 'Announcement' : 'Announcements'}</h2>
        {action}
      </div>
      <ul className="companion-info-list">
        {items.map((item) => (
          <li key={item.id}>
            <Entry item={item} />
            {item.created_at && Date.parse(item.created_at) <= now.getTime() && <p className="companion-info-date"><Posted at={item.created_at} /></p>}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Maps, getting around, facilities and policies, side by side where there is room. */
export function FestivalGuide({ info }: { info: readonly FestivalInfoItem[] }) {
  const kinds = GUIDE_KINDS.filter((kind) => itemsOfKind(info, kind.id).length > 0)
  if (kinds.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing here yet. Add the map, the shuttles, water and first aid, and the rules at the gate. Members can read it offline too.</p>
  }
  return (
    <div className="companion-guide">
      {kinds.map((kind) => {
        const Icon = KIND_ICON[kind.id]
        return (
          <section key={kind.id} className="companion-guide-kind" aria-labelledby={`festival-guide-${kind.id}`}>
            <h3 id={`festival-guide-${kind.id}`} className="companion-guide-heading"><Icon aria-hidden="true" />{kind.label}</h3>
            <ul className="companion-info-list">
              {itemsOfKind(info, kind.id).map((item) => <li key={item.id}><Entry item={item} /></li>)}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

/** Every entry of the festival in one dialog: pick one to edit it, or add one. */
export function FestivalInfoDialog({ festivalId, info, onClose, onChanged }: {
  festivalId: string
  info: readonly FestivalInfoItem[]
  onClose: () => void
  onChanged: () => void
}) {
  const [editing, setEditing] = useState<{ item: FestivalInfoItem | null; kind: FestivalInfoKind } | null>(null)
  const [busy, setBusy] = useState(false)
  // A typed entry is not dropped without a question; what follows the answer is where the member was going: the list, or out.
  const [dirty, setDirty] = useState(false)
  const [asking, setAsking] = useState<'list' | 'page' | null>(null)
  const leave = (to: 'list' | 'page') => { setDirty(false); setEditing(null); if (to === 'page') onClose() }
  const tryLeave = (to: 'list' | 'page') => { if (dirty) setAsking(to); else leave(to) }
  // One dialog that shows the list or one entry, so closing it always returns to the button that opened it.
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) tryLeave('page') }}>
      <DialogContent size="form" busy={busy}>
        {editing
          ? <EntryForm festivalId={festivalId} item={editing.item} kind={editing.kind} onBusy={setBusy} onDirty={setDirty} onBack={() => tryLeave('list')} onSaved={() => { leave('list'); onChanged() }} />
          : <EntryList info={info} onEdit={setEditing} onClose={onClose} />}
        <DiscardConfirmDialog open={asking !== null} unsaved={dirty} onOpenChange={(open) => { if (!open) setAsking(null) }} subject="entry" onDiscard={() => { if (asking) leave(asking) }} />
      </DialogContent>
    </Dialog>
  )
}

function EntryList({ info, onEdit: setEditing, onClose }: {
  info: readonly FestivalInfoItem[]
  onEdit: (entry: { item: FestivalInfoItem | null; kind: FestivalInfoKind }) => void
  onClose: () => void
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Festival information</DialogTitle>
        <DialogDescription>Every member can read it, also offline.</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div className="companion-info-editor">
          {FESTIVAL_INFO_KINDS.map((kind) => {
            const Icon = KIND_ICON[kind.id]
            const items = itemsOfKind(info, kind.id)
            return (
              <section key={kind.id} aria-labelledby={`festival-edit-${kind.id}`}>
                <div className="companion-info-editor-head">
                  <h3 id={`festival-edit-${kind.id}`} className="companion-guide-heading"><Icon aria-hidden="true" />{kind.label}</h3>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setEditing({ item: null, kind: kind.id })}><Plus aria-hidden="true" />Add<span className="sr-only"> {kind.one.toLowerCase()}</span></Button>
                </div>
                {items.length === 0
                  ? <p className="companion-info-hint">{kind.hint}</p>
                  : (
                    <ul>
                      {items.map((item) => (
                        <li key={item.id}>
                          <button type="button" className="companion-info-row" onClick={() => setEditing({ item, kind: item.kind })}>
                            <span><span className="sr-only">Edit </span>{item.title}</span><ChevronRight aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
              </section>
            )
          })}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Done</Button>
      </DialogFooter>
    </>
  )
}

function EntryForm({ festivalId, item, kind, onBusy, onDirty, onBack, onSaved }: {
  festivalId: string
  item: FestivalInfoItem | null
  kind: FestivalInfoKind
  onBusy: (busy: boolean) => void
  onDirty: (dirty: boolean) => void
  onBack: () => void
  onSaved: () => void
}) {
  const [initial] = useState({ kind: item?.kind ?? kind, title: item?.title ?? '', body: item?.body ?? '', url: item?.url ?? '' })
  const [form, setFields] = useState(initial)
  const changesOf = (next: typeof form) => (['kind', 'title', 'body', 'url'] as const).filter((key) => next[key] !== initial[key])
  const changed = changesOf(form)
  const setForm = (next: typeof form) => {
    setFields(next)
    onDirty(changesOf(next).length > 0)
  }
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const base = `/api/series/${festivalId}/festival/info`

  const call = async (url: string, init: { method: string; body?: string }) => {
    const response = await (init.method === 'POST' ? fetchNew : fetch)(url, { ...init, headers: { 'Content-Type': 'application/json' } })
    const body = await response.json().catch(() => ({})) as { error?: string }
    if (!response.ok) throw new Error(body.error || 'Could not save this entry.')
  }
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setError('')
    if (!form.title.trim()) return setError('Give the entry a title.')
    if (form.url.trim() && !isInfoUrl(form.url.trim())) return setError('Use a link that starts with https://.')
    if (item && changed.length === 0) return onBack()
    setSaving(true)
    onBusy(true)
    try {
      const entry = { kind: form.kind, title: form.title.trim(), body: form.body.trim() || null, url: form.url.trim() || null }
      // An edit names only what was changed here, so it never puts back what somebody else changed meanwhile.
      const payload = item ? Object.fromEntries(changed.map((key) => [key, entry[key]])) : entry
      await call(item ? `${base}/${item.id}` : base, { method: item ? 'PATCH' : 'POST', body: JSON.stringify(payload) })
      onSaved()
    } catch (caught) {
      setError(failureText(caught, 'Could not save this entry.'))
    } finally {
      setSaving(false)
      onBusy(false)
    }
  }
  const remove = async () => {
    if (!item) return
    setRemoving(true)
    onBusy(true)
    setError('')
    try {
      await call(`${base}/${item.id}`, { method: 'DELETE' })
      onSaved()
    } catch (caught) {
      setConfirming(false)
      setError(failureText(caught, 'Could not remove this entry.'))
    } finally {
      setRemoving(false)
      onBusy(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{item ? 'Edit entry' : `Add ${FESTIVAL_INFO_KINDS.find((option) => option.id === form.kind)?.one.toLowerCase()}`}</DialogTitle>
        <DialogDescription>Plain text and https links only.</DialogDescription>
      </DialogHeader>
      <form onSubmit={save} className="contents" noValidate>
        <DialogBody>
          <div className="grid gap-4">
            <Field label="Kind">
              <NativeSelect value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as FestivalInfoKind })}>
                {FESTIVAL_INFO_KINDS.map((option) => <option key={option.id} value={option.id}>{option.one}</option>)}
              </NativeSelect>
            </Field>
            <Field label="Title">
              <Input value={form.title} maxLength={INFO_TITLE_MAX} onChange={(event) => setForm({ ...form, title: event.target.value })} />
            </Field>
            <Field label="Details (optional)" description={`${form.body.trim().length.toLocaleString('en-US')} of ${INFO_BODY_MAX.toLocaleString('en-US')} characters`}>
              <Textarea rows={5} value={form.body} maxLength={INFO_BODY_MAX} onChange={(event) => setForm({ ...form, body: event.target.value })} />
            </Field>
            <Field label="Link (optional)" description="Starts with https://. A map, a schedule page or the official policy.">
              <Input type="url" inputMode="url" value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} />
            </Field>
          </div>
        </DialogBody>
        <DialogFooter error={error}>
          {item && <Button type="button" variant="destructive" className="sm:mr-auto" onClick={() => setConfirming(true)} disabled={saving}>Remove</Button>}
          <Button type="button" variant="outline" onClick={onBack} disabled={saving}>Back</Button>
          <Button type="submit" loading={saving}>Save</Button>
        </DialogFooter>
      </form>
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} title="Remove this entry?" description="Members will no longer see it, and it is removed from saved copies the next time they update."
        confirmLabel="Remove" loadingLabel="Removing…" loading={removing} onConfirm={() => void remove()} />
    </>
  )
}
