'use client'

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import { EntitySearchFilter, type EntityOption } from '@/components/admin/EntitySearchFilter'
import { FESTIVAL_COLORS } from '@/components/companion/FestivalColorDialog'
import Link from '@/components/PressLink'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription } from '@/components/ui/form'
import { Input, Textarea } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/ui/state-panel'
import { GUIDE_TOPICS, readCorrectionLink, topicOf, valueText, type CorrectionForm, type CorrectionKind, type CorrectionValue, type GuideTopic } from '@/lib/corrections'
import { failureText } from '@/lib/failure-text'
import type { SearchGroup } from '@/lib/global-search'
import { settingsHref } from '@/lib/settings-sections'
import { COUNTRIES, countryInputProblem, countryName, normalizeCountryInput } from '@/lib/venue-region'
import { knownTimeZones, normalizeTimeZoneInput } from '@/lib/venue-time-zone'
import './corrections.css'

const TRY_AGAIN = 'Something went wrong. Try again.'
const SEARCH_GROUP: Partial<Record<CorrectionKind, SearchGroup['type']>> = { show: 'shows', artist: 'artists', venue: 'venues', group: 'series' }
const OTHER: Partial<Record<CorrectionKind, string>> = { show: 'show', artist: 'artist', venue: 'venue', group: 'group' }

interface About { kind: CorrectionKind; id: string; name: string }

/**
 * "Something wrong?" on the page of a show, an artist, a venue or a group (V2.3.6, FT-0408). First what is wrong, then the right value in the field that
 * fits. What members can change themselves leads to its editor; asking an administrator instead is the quiet choice. Sending changes nothing by itself.
 */
export function CorrectionDialog({ kind, id, name, onEdit, releases = [], onClose }: About & {
  /** Opens the editor of what the member can change themselves. */
  onEdit?: () => void
  /** An artist's releases: a wrong Apple Music link of one is reported from the artist's page. */
  releases?: readonly { id: string; name: string }[]
  onClose: () => void
}) {
  const [about, setAbout] = useState<About>({ kind, id, name })
  const [form, setForm] = useState<{ of: string; form: CorrectionForm } | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [picking, setPicking] = useState(false)
  const [topic, setTopic] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [sent, setSent] = useState<{ already: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const request = new AbortController()
    fetch(`/api/corrections?${new URLSearchParams({ kind: about.kind, id: about.id })}`, { cache: 'no-store', signal: request.signal })
      .then((response) => (response.ok ? response.json() as Promise<CorrectionForm> : null))
      .then((read) => { if (!request.signal.aborted) setForm(read ? { of: about.id, form: read } : 'failed') })
      .catch(() => { if (!request.signal.aborted) setForm('failed') })
    return () => request.abort()
  }, [about, attempt])
  const read = form && form !== 'failed' && form.of === about.id ? form.form : null
  const chosen = topic ? topicOf(about.kind, topic) : null
  const entry = read?.topics.find((one) => one.topic === topic)
  // Every step begins at the title, for the keyboard and a screen reader.
  const step = sent ? 'sent' : picking ? 'release' : chosen ? `${topic}${asking}` : 'topics'
  const first = useRef(step)
  useEffect(() => { if (first.current !== step) { first.current = step; heading.current?.focus() } }, [step])
  const back = () => {
    if (asking) return setAsking(false)
    if (topic && about.kind !== 'release') return setTopic(null)
    setTopic(null)
    if (about.kind === 'release') { setAbout({ kind, id, name }); setPicking(true) } else setPicking(false)
  }
  const own = chosen?.input === 'own' && !asking

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy}>
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>{sent ? 'Sent' : picking ? 'Which release?' : chosen && read ? chosen.label : 'What is wrong?'}</DialogTitle>
          <DialogDescription>{about.name}</DialogDescription>
        </DialogHeader>
        {sent ? (
          <>
            <DialogBody>
              <p>{sent.already ? 'Somebody already reported this. Yours is added.' : 'An administrator looks at it. You are told what became of it.'}</p>
              <p>You find it in <Link href={settingsHref('your-corrections')} className="correction-link">Settings, Your corrections</Link>.</p>
            </DialogBody>
            <DialogFooter><Button type="button" onClick={onClose}>Done</Button></DialogFooter>
          </>
        ) : picking ? (
          <>
            <DialogBody>
              <ul className="correction-topics">
                {releases.map((release) => (
                  <li key={release.id}><Button type="button" variant="ghost" onClick={() => { setForm(null); setPicking(false); setAbout({ kind: 'release', ...release }); setTopic('apple_music') }}><span>{release.name}</span><ChevronRight aria-hidden="true" /></Button></li>
                ))}
              </ul>
            </DialogBody>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setPicking(false)}><ArrowLeft aria-hidden="true" />Back</Button></DialogFooter>
          </>
        ) : !read ? (
          <>
            <DialogBody>
              {form === 'failed' ? <ErrorState title="Could not be read" description="Check your connection and try again." onRetry={() => { setForm(null); setAttempt((n) => n + 1) }} />
                : <div role="status" aria-label="Loading" className="grid gap-2">{[0, 1, 2].map((n) => <Skeleton key={n} className="h-11 rounded-control" />)}</div>}
            </DialogBody>
            <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button></DialogFooter>
          </>
        ) : !chosen ? (
          <>
            <DialogBody>
              <ul className="correction-topics">
                {read.topics.map((one) => (
                  <li key={one.topic}>
                    <Button type="button" variant="ghost" onClick={() => setTopic(one.topic)}>
                      <span>{topicOf(about.kind, one.topic)?.label ?? one.topic}{one.mine && <small>You reported this</small>}</span><ChevronRight aria-hidden="true" />
                    </Button>
                  </li>
                ))}
                {about.kind === 'artist' && releases.length > 0 && <li><Button type="button" variant="ghost" onClick={() => setPicking(true)}><span>Apple Music link of a release</span><ChevronRight aria-hidden="true" /></Button></li>}
              </ul>
            </DialogBody>
            <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button></DialogFooter>
          </>
        ) : entry?.mine ? (
          <>
            <DialogBody><p>You already reported this, and it is not answered yet. You can take it back in <Link href={settingsHref('your-corrections')} className="correction-link">Settings, Your corrections</Link>.</p></DialogBody>
            <DialogFooter><Button type="button" variant="outline" onClick={back}><ArrowLeft aria-hidden="true" />Back</Button></DialogFooter>
          </>
        ) : own && onEdit ? (
          <>
            <DialogBody><p>You can change this yourself. It is saved for everybody at once.</p></DialogBody>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setAsking(true)}>Ask an administrator instead</Button>
              <Button type="button" onClick={() => { onClose(); onEdit() }}>Open the editor</Button>
            </DialogFooter>
          </>
        ) : (
          <CorrectionFields key={`${about.id}${topic}`} about={about} topic={topic!} current={entry?.current ?? null} busy={busy} onBusy={setBusy} onBack={back} onSent={(already) => setSent({ already })} />
        )}
      </DialogContent>
    </Dialog>
  )
}

/** The right value, a note and a source. */
function CorrectionFields({ about, topic, current, busy, onBusy, onBack, onSent }: {
  about: About; topic: string; current: CorrectionForm['topics'][number]['current']; busy: boolean
  onBusy: (busy: boolean) => void; onBack: () => void; onSent: (already: boolean) => void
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
  const [error, setError] = useState<{ field?: 'value' | 'country' | 'note'; text: string } | null>(null)
  const words = input === 'words' || input === 'own'
  const today = input === 'guide' ? (typeof current?.[guide] === 'string' ? current[guide] as string : null) : valueText(current)
  const isLink = guide === 'website_url' || guide === 'directions_url'

  const search = useCallback(async (text: string, signal: AbortSignal): Promise<EntityOption[]> => {
    const response = await fetch(`/api/search?${new URLSearchParams({ q: text.slice(0, 60) })}`, { cache: 'no-store', signal })
    if (!response.ok) throw new Error('search')
    const { groups } = await response.json() as { groups: SearchGroup[] }
    return (groups.find((group) => group.type === SEARCH_GROUP[about.kind])?.results ?? []).filter((result) => result.id !== about.id)
      .map((result) => ({ id: result.id, label: result.name, detail: result.context }))
  }, [about])

  /** What is proposed, null when only the note says it, or what is missing. */
  const proposal = (): CorrectionValue | null | { problem: string; field: 'value' | 'country' } => {
    if (words) return null
    if (input === 'record') return other ? { id: other.id } : null
    if (input === 'region') {
      if (!country.trim() && !region.trim()) return null
      const code = normalizeCountryInput(country)
      return code ? { country: code, region: region.trim() || null } : { problem: countryInputProblem(country) ?? 'Choose a country as well.', field: 'country' }
    }
    if (!value.trim()) return null
    if (input === 'link') { const link = readCorrectionLink(about.kind, topic, value); return 'error' in link ? { problem: link.error, field: 'value' } : link }
    if (input === 'zone') { const zone = normalizeTimeZoneInput(value); return zone ? { value: zone } : { problem: 'Choose a time zone from the list.', field: 'value' } }
    if (input === 'color') return /^#[0-9a-f]{6}$/i.test(value.trim()) ? { value: value.trim().toLowerCase() } : { problem: 'A color looks like #1d4ed8.', field: 'value' }
    if (input === 'guide') return { field: guide, value: value.trim() }
    return { value: value.trim() }
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const proposed = proposal()
    if (proposed && 'problem' in proposed) return setError({ field: proposed.field, text: proposed.problem })
    if (!proposed && !note.trim()) return setError({ field: 'note', text: words ? 'Say what is wrong.' : 'Fill in the right value, or say in a note what is wrong.' })
    onBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/corrections', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: about.kind, id: about.id, topic, proposed, note: note.trim() || null, source_url: source.trim() || null }),
      })
      const answer = await response.json().catch(() => ({})) as { error?: string; already_reported?: boolean }
      if (!response.ok) throw new Error(answer.error || TRY_AGAIN)
      onSent(answer.already_reported === true)
    } catch (caught) { setError({ text: failureText(caught, TRY_AGAIN) }) } finally { onBusy(false) }
  }
  const change = (set: (value: string) => void) => (event: { target: { value: string } }) => { set(event.target.value); setError(null) }
  const wrong = (field: 'value' | 'country' | 'note') => (error?.field === field ? error.text : undefined)

  return (
    <form onSubmit={submit} noValidate className="contents">
      <DialogBody>
        {input === 'guide' && (
          <Field label={ask}>
            <NativeSelect value={guide} onChange={(event) => { setGuide(event.target.value as GuideTopic); setValue(''); setError(null) }}>
              {GUIDE_TOPICS.map(({ field, label }) => <option key={field} value={field}>{label}</option>)}
            </NativeSelect>
          </Field>
        )}
        {!words && input !== 'record' && <p className="correction-today"><span>Today</span> {today ?? 'Nothing'}</p>}
        {input === 'link' && <Field label={ask} error={wrong('value')}><Input type="url" inputMode="url" value={value} maxLength={500} placeholder={placeholder} autoComplete="off" onChange={change(setValue)} /></Field>}
        {input === 'name' && <Field label={ask} error={wrong('value')}><Input value={value} maxLength={200} onChange={change(setValue)} /></Field>}
        {input === 'guide' && (isLink
          ? <Field label="The right link" error={wrong('value')}><Input type="url" inputMode="url" value={value} maxLength={500} placeholder="https://" onChange={change(setValue)} /></Field>
          : <Field label="What it should say" error={wrong('value')}><Textarea rows={3} value={value} maxLength={600} onChange={change(setValue)} /></Field>)}
        {input === 'zone' && (
          <Field label={ask} error={wrong('value')}><Input list={`${lists}-zones`} value={value} maxLength={64} placeholder={placeholder} autoComplete="off" onChange={change(setValue)} /></Field>
        )}
        {input === 'zone' && <datalist id={`${lists}-zones`}>{knownTimeZones().map((zone) => <option key={zone} value={zone} />)}</datalist>}
        {input === 'region' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Region" description="State, province or similar"><Input value={region} maxLength={60} autoComplete="off" onChange={change(setRegion)} /></Field>
            <Field label="Country" error={wrong('country')}><Input list={`${lists}-countries`} value={country} maxLength={64} autoComplete="off" onChange={change(setCountry)} /></Field>
            <datalist id={`${lists}-countries`}>{COUNTRIES.map(({ code, name }) => <option key={code} value={name} />)}</datalist>
          </div>
        )}
        {input === 'color' && (
          <div className="grid gap-2">
            <Field label={ask} error={wrong('value')}><Input value={value} maxLength={7} placeholder="#1d4ed8" autoComplete="off" spellCheck={false} onChange={change(setValue)} /></Field>
            <div className="correction-colors" role="group" aria-label="Colors to choose from">
              {FESTIVAL_COLORS.map((color) => <button key={color.value} type="button" aria-label={color.name} aria-pressed={value.toLowerCase() === color.value.toLowerCase()} style={{ background: color.value }} onClick={() => { setValue(color.value); setError(null) }} />)}
              <input type="color" aria-label="Another color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#1d4ed8'} onChange={change(setValue)} />
            </div>
          </div>
        )}
        {input === 'record' && (
          <div className="grid gap-1.5">
            {other ? (
              <>
                <p className="text-sm font-medium">{ask}</p>
                <p className="correction-other"><span><b>{other.label}</b>{other.detail && <small>{other.detail}</small>}</span><Button type="button" variant="outline" onClick={() => setOther(null)}>Change</Button></p>
              </>
            ) : <EntitySearchFilter label={ask} visibleLabel={ask} placeholder={`Search for the other ${OTHER[about.kind] ?? 'one'}`} search={search} onChoose={(option) => { setOther(option); setError(null) }} />}
          </div>
        )}
        <Field label={words ? ask : 'Note'} required={words} description={words ? undefined : 'Optional. If you only know that it is wrong, say so here.'} error={wrong('note')}>
          <Textarea rows={3} value={note} maxLength={500} onChange={change(setNote)} />
        </Field>
        <Field label="Where it says so" description="Optional. A link the administrator can check."><Input type="url" inputMode="url" value={source} maxLength={500} placeholder="https://" onChange={change(setSource)} /></Field>
        <FieldDescription>Your name and this text are seen by the administrators who answer.</FieldDescription>
      </DialogBody>
      <DialogFooter error={error && !error.field ? error.text : undefined}>
        <Button type="button" variant="outline" disabled={busy} onClick={onBack}><ArrowLeft aria-hidden="true" />Back</Button>
        <Button type="submit" loading={busy}>{busy ? 'Sending…' : 'Send'}</Button>
      </DialogFooter>
    </form>
  )
}
