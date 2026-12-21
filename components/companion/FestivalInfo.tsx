'use client'

import { useState } from 'react'
import { ExternalLink, Palette, Pencil, Plus, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Disclosure } from '@/components/ui/disclosure'
import { Field } from '@/components/ui/form'
import { Input, Textarea } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import {
  FESTIVAL_INFO_KINDS, INFO_BODY_MAX, INFO_TITLE_MAX, isInfoUrl, itemsOfKind,
  type FestivalBranding, type FestivalInfoItem, type FestivalInfoKind,
} from '@/lib/companion/festival-info'
import { savedAtText } from '@/lib/offline/snapshot'

/*
 * Festival information (FT-0174, D-06): the administrator's reference entries for the festival, grouped by kind, readable by every
 * member and by the device's saved copy offline. Plain text and https links only. Administrators add, edit and remove entries
 * and set the festival's accent colour while online; nothing here is a chat. Every action is a visible button.
 */

const OPEN_LABEL: Record<FestivalInfoKind, string> = { map: 'Open the map', announcement: 'Open the link', transport: 'Open the link', facility: 'Open the link', policy: 'Read the full policy' }

export function FestivalInfo({ festivalId, info, branding, admin, savedAt, stale, onChanged }: {
  festivalId: string
  info: readonly FestivalInfoItem[]
  branding: FestivalBranding | null
  /** An administrator who is online: may add, edit and remove. */
  admin: boolean
  /** Set when drawn from the device's saved copy. */
  savedAt: string | null
  stale: boolean
  onChanged: () => void
}) {
  const [editing, setEditing] = useState<{ item: FestivalInfoItem | null; kind: FestivalInfoKind } | null>(null)
  const [look, setLook] = useState(false)
  const shown = FESTIVAL_INFO_KINDS.filter((kind) => admin || itemsOfKind(info, kind.id).length > 0)
  if (shown.length === 0 && !admin) return null

  return (
    <section className="show-detail-section companion-area-info" aria-labelledby="festival-info-title">
      <div className="show-detail-section-head">
        <h2 id="festival-info-title" className="text-base font-bold">Festival information</h2>
        {admin && <Button type="button" variant="outline" size="sm" onClick={() => setLook(true)}><Palette aria-hidden="true" />Festival colour</Button>}
      </div>
      {savedAt && (
        <p className="companion-note" role="status" data-stale={stale ? 'true' : undefined}>
          {stale && <TriangleAlert aria-hidden="true" className="mr-1 inline size-4 align-text-bottom" />}
          {stale
            ? `Saved ${savedAtText(savedAt)}. This may be out of date: maps, policies and announcements change. Check again when you have signal.`
            : `Saved ${savedAtText(savedAt)}. It is the copy on this device, so it works without signal.`}
        </p>
      )}
      <div className="companion-secondary">
        {shown.map((kind) => {
          const items = itemsOfKind(info, kind.id)
          return (
            <Disclosure key={kind.id} as="h3" title={`${kind.label}${items.length ? ` (${items.length})` : ''}`} className="companion-disclosure" defaultOpen={kind.id === 'announcement' && items.length > 0}>
              {items.length === 0 && <p className="text-sm text-muted-foreground">Nothing here yet. {kind.hint}</p>}
              <ul className="companion-info-list">
                {items.map((item) => (
                  <li key={item.id} className="companion-info-item">
                    <p className="font-semibold">{item.title}</p>
                    {item.body && <p className="companion-note">{item.body}</p>}
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {item.url && isInfoUrl(item.url) && (
                        <Button asChild variant="outline" size="sm">
                          <a href={item.url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />{OPEN_LABEL[item.kind]}</a>
                        </Button>
                      )}
                      {admin && <Button type="button" variant="outline" size="sm" onClick={() => setEditing({ item, kind: item.kind })}><Pencil aria-hidden="true" />Edit<span className="sr-only"> {item.title}</span></Button>}
                    </div>
                  </li>
                ))}
              </ul>
              {admin && <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setEditing({ item: null, kind: kind.id })}><Plus aria-hidden="true" />Add {kind.one.toLowerCase()}</Button>}
            </Disclosure>
          )
        })}
      </div>
      {admin && editing && (
        <InfoDialog festivalId={festivalId} item={editing.item} kind={editing.kind} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged() }} />
      )}
      {admin && look && <BrandingDialog festivalId={festivalId} accent={branding?.accent ?? null} onClose={() => setLook(false)} onSaved={() => { setLook(false); onChanged() }} />}
    </section>
  )
}

function InfoDialog({ festivalId, item, kind, onClose, onSaved }: { festivalId: string; item: FestivalInfoItem | null; kind: FestivalInfoKind; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ kind: item?.kind ?? kind, title: item?.title ?? '', body: item?.body ?? '', url: item?.url ?? '' })
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const base = `/api/series/${festivalId}/festival/info`

  const call = async (url: string, init: RequestInit) => {
    const response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } })
    const body = await response.json().catch(() => ({})) as { error?: string }
    if (!response.ok) throw new Error(body.error || 'Could not save this entry.')
  }
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setError('')
    if (!form.title.trim()) return setError('Give the entry a title.')
    if (form.url.trim() && !isInfoUrl(form.url.trim())) return setError('Use a link that starts with https://.')
    setSaving(true)
    try {
      const payload = { kind: form.kind, title: form.title.trim(), body: form.body.trim() || null, url: form.url.trim() || null }
      await call(item ? `${base}/${item.id}` : base, { method: item ? 'PATCH' : 'POST', body: JSON.stringify(payload) })
      onSaved()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save this entry.')
    } finally {
      setSaving(false)
    }
  }
  const remove = async () => {
    if (!item) return
    setRemoving(true)
    setError('')
    try {
      await call(`${base}/${item.id}`, { method: 'DELETE' })
      onSaved()
    } catch (caught) {
      setConfirming(false)
      setError(caught instanceof Error ? caught.message : 'Could not remove this entry.')
    } finally {
      setRemoving(false)
    }
  }

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open && !saving && !removing) onClose() }}>
        <DialogContent size="form" busy={saving}>
          <DialogHeader>
            <DialogTitle>{item ? 'Edit entry' : 'Add entry'}</DialogTitle>
            <DialogDescription>Reference information every member can read, also offline. Plain text and https links only.</DialogDescription>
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
              <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
              <Button type="submit" loading={saving}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} title="Remove this entry?" description="Members will no longer see it, and it is removed from saved copies the next time they update."
        confirmLabel="Remove" loadingLabel="Removing…" loading={removing} onConfirm={() => void remove()} />
    </>
  )
}

function BrandingDialog({ festivalId, accent, onClose, onSaved }: { festivalId: string; accent: string | null; onClose: () => void; onSaved: () => void }) {
  const [value, setValue] = useState(accent ?? '#2f9e6f')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const send = async (next: string | null) => {
    setSaving(true)
    setError('')
    try {
      const response = await fetch(`/api/series/${festivalId}/festival/branding`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accent: next }) })
      const body = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(body.error || 'Could not save the colour.')
      onSaved()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save the colour.')
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent size="form" busy={saving}>
        <DialogHeader>
          <DialogTitle>Festival colour</DialogTitle>
          <DialogDescription>Used only inside this festival. Each member sees it adjusted to their own theme, so text stays readable.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Field label="Accent colour">
            <div className="flex items-center gap-3">
              <input type="color" aria-label="Pick a colour" value={value} onChange={(event) => setValue(event.target.value)} className="h-10 w-14 cursor-pointer rounded-md border bg-transparent p-1" />
              <Input value={value} onChange={(event) => setValue(event.target.value)} className="max-w-32" aria-label="Colour code" />
            </div>
          </Field>
        </DialogBody>
        <DialogFooter error={error}>
          {accent && <Button type="button" variant="outline" className="sm:mr-auto" onClick={() => void send(null)} disabled={saving}>Remove colour</Button>}
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="button" loading={saving} onClick={() => { if (/^#[0-9a-fA-F]{6}$/.test(value.trim())) void send(value.trim()); else setError('Use a colour like #2f9e6f.') }}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
