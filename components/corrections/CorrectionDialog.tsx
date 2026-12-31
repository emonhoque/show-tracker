'use client'

import { useCallback, useEffect, useId, useState, type FormEvent } from 'react'
import { EntitySearchFilter, type EntityOption } from '@/components/admin/EntitySearchFilter'
import { FESTIVAL_COLORS } from '@/components/companion/FestivalColorDialog'
import { readOwnCorrections, withdrawCorrection } from '@/components/corrections/own'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, focusDialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription } from '@/components/ui/form'
import { Input, Textarea } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { formatAdminDate } from '@/lib/admin-time'
import { GUIDE_TOPICS, readCorrectionLink, topicLabel, topicOf, valueText, type CorrectionForm, type CorrectionKind, type CorrectionValue, type GuideTopic, type OwnCorrection } from '@/lib/corrections'
import { failureText } from '@/lib/failure-text'
import { useUnsavedWork } from '@/lib/hooks/use-unsaved-work'
import type { SearchGroup } from '@/lib/global-search'
import { COUNTRIES, countryInputProblem, countryName, normalizeCountryInput } from '@/lib/venue-region'
import { knownTimeZones, normalizeTimeZoneInput } from '@/lib/venue-time-zone'
import './corrections.css'

const TRY_AGAIN = 'Could not send this. Try again.'
const SEARCH_GROUP: Partial<Record<CorrectionKind, SearchGroup['type']>> = { show: 'shows', artist: 'artists', venue: 'venues', group: 'series' }
const PLACEHOLDER: Partial<Record<CorrectionKind, string>> = { show: 'Search shows', artist: 'Search artists', venue: 'Search venues', group: 'Search groups' }
/** The choice that leads to one of an artist's releases. */
const RELEASE = 'release'

interface About { kind: CorrectionKind; id: string; name: string }
interface Read { of: string; form: CorrectionForm; pending: OwnCorrection[] }

/** What can be corrected about a record, and the member's own pending corrections of it. */
function useCorrectionForm(about: About | null) {
  const [read, setRead] = useState<Read | { of: string; form: null } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const kind = about?.kind, id = about?.id
  useEffect(() => {
    if (!kind || !id) return
    const request = new AbortController()
    const load = async () => {
      const response = await fetch(`/api/corrections?${new URLSearchParams({ kind, id })}`, { cache: 'no-store', signal: request.signal })
      if (!response.ok) throw new Error('load')
      const form = await response.json() as CorrectionForm
      const own = form.topics.some(({ mine }) => mine) ? await readOwnCorrections(request.signal) : []
      return { of: id, form, pending: own.filter((one) => one.state === 'open' && one.kind === kind && one.record?.id === id) }
    }
    load().then((now) => { if (!request.signal.aborted) setRead(now) }).catch(() => { if (!request.signal.aborted) setRead({ of: id, form: null }) })
    return () => request.abort()
  }, [kind, id, attempt])
  const now = read?.of === id ? read : null
  return {
    ready: now?.form ? now as Read : null, failed: now?.form === null,
    again: () => { setRead(null); setAttempt((n) => n + 1) },
    withdrawn: (gone: OwnCorrection) => setRead((current) => (current?.form && current.of === id
      ? { ...current, form: { ...current.form, topics: current.form.topics.map((one) => (one.topic === gone.topic ? { ...one, mine: false } : one)) }, pending: current.pending.filter((one) => one.id !== gone.id) } : current)),
  }
}

/**
 * "Suggest a correction" for a show, an artist, a venue or a group (V2.3.6, FT-0408): one form. What members can change themselves leads to its editor;
 * asking an administrator stays possible. A pending correction of the same record can be withdrawn here. Sending changes no record.
 */
export function CorrectionDialog({ kind, id, name, onEdit, releases = [], onClose }: About & {
  /** Opens the editor of what the member can change themselves. */
  onEdit?: () => void
  /** An artist's releases: the Apple Music link of one is corrected from the artist's page. */
  releases?: readonly { id: string; name: string }[]
  onClose: () => void
}) {
  const { showToast } = useToast()
  const formId = useId()
  const [choice, setChoice] = useState('')
  const [releaseId, setReleaseId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const release = choice === RELEASE ? releases.find((one) => one.id === releaseId) : undefined
  const main = useCorrectionForm({ kind, id, name })
  const about: About = release ? { kind: 'release', id: release.id, name: release.name } : { kind, id, name }
  const ofRelease = useCorrectionForm(release ? about : null)
  const part = release ? ofRelease : main
  const topic = choice === RELEASE ? (release ? 'apple_music' : '') : choice
  const entry = topic ? part.ready?.form.topics.find((one) => one.topic === topic) : undefined
  const pending = [...main.ready?.pending ?? [], ...(release ? ofRelease.ready?.pending ?? [] : [])]

  const withdraw = async (one: OwnCorrection) => {
    setBusy(true)
    setError('')
    const problem = await withdrawCorrection(one.id)
    setBusy(false)
    if (problem) return setError(problem)
    ;(one.kind === 'release' ? ofRelease : main).withdrawn(one)
    showToast({ title: 'Correction withdrawn', type: 'success', duration: 4000, about: one.id })
  }
  const sent = ({ id: sentId, already }: { id: string | undefined; already: boolean }) => {
    onClose()
    showToast({
      title: 'Correction sent', description: already ? 'Another member suggested the same.' : 'An administrator will review it.', type: 'success', duration: 8000, about: sentId,
      action: sentId ? {
        label: 'Withdraw', onPress: () => void withdrawCorrection(sentId).then((problem) => showToast(problem
          ? { title: 'Could not withdraw the correction', description: problem, type: 'error', duration: 8000 }
          : { title: 'Correction withdrawn', type: 'success', duration: 4000, about: sentId })),
      } : undefined,
    })
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy} onOpenAutoFocus={focusDialogTitle}>
        <DialogHeader>
          <DialogTitle tabIndex={-1}>Suggest a correction</DialogTitle>
          <DialogDescription>{name}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {main.failed ? <ErrorState title="Could not load this" description="Check your connection and try again." onRetry={main.again} />
            : !main.ready ? <div role="status" aria-label="Loading" className="grid gap-3"><Skeleton className="h-11 rounded-control" /><Skeleton className="h-24 rounded-control" /></div>
              : <>
                {onEdit && (
                  <div className="correction-info">
                    <p>You can edit the title, date, venue, lineup and set times yourself.</p>
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { onClose(); onEdit() }}>Edit show</Button>
                  </div>
                )}
                {pending.map((one) => (
                  <div key={one.id} className="correction-info">
                    <p><strong>Pending: {topicLabel(one.kind, one.topic)}</strong><small>{one.kind === 'release' ? `${one.record_label}, sent` : 'Sent'} {formatAdminDate(one.created_at)}</small></p>
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void withdraw(one)}>Withdraw<span className="sr-only">: {topicLabel(one.kind, one.topic)}</span></Button>
                  </div>
                ))}
                <Field label="What needs correcting?">
                  <NativeSelect value={choice} disabled={busy} onChange={(event) => { setChoice(event.target.value); setError('') }}>
                    <option value="">Choose…</option>
                    {main.ready.form.topics.map((one) => <option key={one.topic} value={one.topic}>{topicLabel(kind, one.topic)}</option>)}
                    {kind === 'artist' && releases.length > 0 && <option value={RELEASE}>Apple Music link of a release</option>}
                  </NativeSelect>
                </Field>
                {choice === RELEASE && (
                  <Field label="Release">
                    <NativeSelect value={releaseId} disabled={busy} onChange={(event) => { setReleaseId(event.target.value); setError('') }}>
                      <option value="">Choose…</option>
                      {releases.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
                    </NativeSelect>
                  </Field>
                )}
                {release && ofRelease.failed ? <ErrorState title="Could not load this release" description="Check your connection and try again." onRetry={ofRelease.again} />
                  : release && !ofRelease.ready ? <div role="status" aria-label="Loading"><Skeleton className="h-24 rounded-control" /></div>
                    : entry?.mine ? <p className="correction-note">You already have a pending correction for this. Withdraw it to send a new one.</p>
                      : entry && <CorrectionFields key={`${about.id}${topic}`} formId={formId} about={about} topic={topic} current={entry.current} onBusy={setBusy} onError={setError} onSent={sent} />}
              </>}
        </DialogBody>
        <DialogFooter error={error || undefined}>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" form={formId} loading={busy} disabled={!entry || entry.mine}>Send</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The suggested value, a note and a source. */
function CorrectionFields({ formId, about, topic, current, onBusy, onError, onSent }: {
  formId: string; about: About; topic: string; current: CorrectionForm['topics'][number]['current']
  onBusy: (busy: boolean) => void; onError: (text: string) => void; onSent: (answer: { id: string | undefined; already: boolean }) => void
}) {
  const { ask, input, placeholder } = topicOf(about.kind, topic)!
  const lists = useId()
  const [value, setValue] = useState(input === 'color' ? valueText(current) ?? '' : '')
  const [region, setRegion] = useState('')
  const [country, setCountry] = useState(countryName(current?.country) ?? current?.country ?? '')
  const [guide, setGuide] = useState<GuideTopic>('transit_note')
  const [other, setOther] = useState<EntityOption | null>(null)
  const [note, setNote] = useState('')
  const [source, setSource] = useState('')
  const [wrong, setWrong] = useState<{ field: 'value' | 'country' | 'note' | 'source'; text: string } | null>(null)
  useUnsavedWork(note.trim() !== '' || (input !== 'color' && value.trim() !== ''))
  const words = input === 'words' || input === 'own'
  const today = input === 'guide' ? (typeof current?.[guide] === 'string' ? current[guide] as string : null) : valueText(current)
  const isLink = guide === 'website_url' || guide === 'directions_url'

  const search = useCallback(async (text: string, signal: AbortSignal): Promise<EntityOption[]> => {
    const response = await fetch(`/api/search?${new URLSearchParams({ q: text.slice(0, 60) })}`, { cache: 'no-store', signal })
    if (!response.ok) throw new Error('search')
    const { groups } = await response.json() as { groups: SearchGroup[] }
    return (groups.find((group) => group.type === SEARCH_GROUP[about.kind])?.results ?? []).filter((result) => result.id !== about.id)
      .map((result) => ({ id: result.id, label: result.name, detail: result.context }))
  }, [about.kind, about.id])

  /** What is suggested, null when only the note says it, or what is missing. */
  const proposal = (): CorrectionValue | null | { problem: string; field: 'value' | 'country' } => {
    if (words) return null
    if (input === 'record') return other ? { id: other.id } : null
    if (input === 'region') {
      if (!country.trim() && !region.trim()) return null
      const code = normalizeCountryInput(country)
      return code ? { country: code, region: region.trim() || null } : { problem: countryInputProblem(country) ?? 'Select a country.', field: 'country' }
    }
    if (!value.trim()) return null
    if (input === 'link') { const link = readCorrectionLink(about.kind, topic, value); return 'error' in link ? { problem: link.error, field: 'value' } : link }
    if (input === 'zone') { const zone = normalizeTimeZoneInput(value); return zone ? { value: zone } : { problem: 'Select a time zone from the list.', field: 'value' } }
    if (input === 'color') return /^#[0-9a-f]{6}$/i.test(value.trim()) ? { value: value.trim().toLowerCase() } : { problem: 'Enter a color such as #1d4ed8.', field: 'value' }
    if (input === 'guide') return isLink && !/^https:\/\/\S+$/.test(value.trim()) ? { problem: 'Enter a full link that starts with https://', field: 'value' } : { field: guide, value: value.trim() }
    return { value: value.trim() }
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const proposed = proposal()
    if (proposed && 'problem' in proposed) return setWrong({ field: proposed.field, text: proposed.problem })
    if (!proposed && !note.trim()) return setWrong({ field: 'note', text: words ? 'This field is required.' : input === 'record' ? `Select a ${about.kind} or add a note.` : 'Enter a value or add a note.' })
    if (source.trim() && !/^https:\/\/\S+$/.test(source.trim())) return setWrong({ field: 'source', text: 'Enter a full link that starts with https://' })
    onBusy(true)
    onError('')
    setWrong(null)
    try {
      const response = await fetch('/api/corrections', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: about.kind, id: about.id, topic, proposed, note: note.trim() || null, source_url: source.trim() || null }),
      })
      const answer = await response.json().catch(() => ({})) as { error?: string; id?: string; already_reported?: boolean }
      if (!response.ok) throw new Error(answer.error || TRY_AGAIN)
      onBusy(false)
      onSent({ id: answer.id, already: answer.already_reported === true })
    } catch (caught) { onBusy(false); onError(failureText(caught, TRY_AGAIN)) }
  }
  const change = (set: (value: string) => void) => (event: { target: { value: string } }) => { set(event.target.value); setWrong(null) }
  const at = (field: 'value' | 'country' | 'note' | 'source') => (wrong?.field === field ? wrong.text : undefined)

  return (
    <form id={formId} onSubmit={submit} noValidate className="contents">
      {input === 'guide' && (
        <Field label={ask}>
          <NativeSelect value={guide} onChange={(event) => { setGuide(event.target.value as GuideTopic); setValue(''); setWrong(null) }}>
            {GUIDE_TOPICS.map(({ field, label }) => <option key={field} value={field}>{label}</option>)}
          </NativeSelect>
        </Field>
      )}
      {!words && input !== 'record' && <dl className="correction-values"><div><dt>Current</dt><dd>{today ?? 'Not set'}</dd></div></dl>}
      {input === 'link' && <Field label={ask} error={at('value')}><Input type="url" inputMode="url" value={value} maxLength={500} placeholder={placeholder} autoComplete="off" onChange={change(setValue)} /></Field>}
      {input === 'name' && <Field label={ask} error={at('value')}><Input value={value} maxLength={200} autoComplete="off" onChange={change(setValue)} /></Field>}
      {input === 'guide' && (isLink
        ? <Field label="Link" error={at('value')}><Input type="url" inputMode="url" value={value} maxLength={500} placeholder="https://" onChange={change(setValue)} /></Field>
        : <Field label="What should it say?" error={at('value')}><Textarea rows={3} value={value} maxLength={600} onChange={change(setValue)} /></Field>)}
      {input === 'zone' && (
        <>
          <Field label={ask} error={at('value')}><Input list={`${lists}-zones`} value={value} maxLength={64} placeholder={placeholder} autoComplete="off" onChange={change(setValue)} /></Field>
          <datalist id={`${lists}-zones`}>{knownTimeZones().map((zone) => <option key={zone} value={zone} />)}</datalist>
        </>
      )}
      {input === 'region' && (
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Field label="Region" description="State, province or similar"><Input value={region} maxLength={60} autoComplete="off" onChange={change(setRegion)} /></Field>
          <Field label="Country" error={at('country')}><Input list={`${lists}-countries`} value={country} maxLength={64} autoComplete="off" onChange={change(setCountry)} /></Field>
          <datalist id={`${lists}-countries`}>{COUNTRIES.map(({ code, name }) => <option key={code} value={name} />)}</datalist>
        </div>
      )}
      {input === 'color' && (
        <div className="grid gap-2">
          <Field label={ask} error={at('value')}><Input value={value} maxLength={7} placeholder="#1d4ed8" autoComplete="off" spellCheck={false} onChange={change(setValue)} /></Field>
          <div className="correction-colors" role="group" aria-label="Suggested colors">
            {FESTIVAL_COLORS.map((color) => <button key={color.value} type="button" aria-label={color.name} aria-pressed={value.toLowerCase() === color.value.toLowerCase()} style={{ background: color.value }} onClick={() => { setValue(color.value); setWrong(null) }} />)}
            <input type="color" aria-label="Custom color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#1d4ed8'} onChange={change(setValue)} />
          </div>
        </div>
      )}
      {input === 'record' && (
        <div className="grid gap-1.5">
          {other ? (
            <>
              <p className="text-sm font-medium">{ask}</p>
              <div className="correction-info"><p><strong>{other.label}</strong>{other.detail && <small>{other.detail}</small>}</p><Button type="button" variant="outline" size="sm" onClick={() => setOther(null)}>Change</Button></div>
            </>
          ) : <EntitySearchFilter label={ask} visibleLabel={ask} placeholder={PLACEHOLDER[about.kind] ?? 'Search'} search={search} onChoose={(option) => { setOther(option); setWrong(null) }} />}
        </div>
      )}
      <Field label={words ? ask : 'Note (optional)'} required={words} error={at('note')}><Textarea rows={3} value={note} maxLength={500} onChange={change(setNote)} /></Field>
      <Field label="Source link (optional)" error={at('source')}><Input type="url" inputMode="url" value={source} maxLength={500} placeholder="https://" onChange={change(setSource)} /></Field>
      <FieldDescription>Administrators can see your name.</FieldDescription>
    </form>
  )
}
