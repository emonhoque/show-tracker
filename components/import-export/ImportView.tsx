'use client'

import dynamic from 'next/dynamic'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { FileUp, TriangleAlert } from 'lucide-react'
import { CorrectionEffect } from '@/components/admin/MemberEffect'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { FileDrop } from '@/components/ui/file-drop'
import { CheckboxField, Field } from '@/components/ui/form'
import { NativeSelect } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { ErrorState } from '@/components/ui/state-panel'
import { checkLinks, findImport, loadRecords, resolveSlugs, saveImport, type ImportOutcome } from '@/lib/data-transfer/client'
import { isApproved, linksToCheck, planTransfer, requestChanges, startApprovals, type Ask, type Change, type Left, type LinkCheck, type NewRecord } from '@/lib/data-transfer/compare'
import type { ImportEffect } from '@/lib/data-transfer/effects.server'
import { TRANSFER_LIMITS, isRecordId, readTransferFile, type TransferFile } from '@/lib/data-transfer/file'
import { KINDS, TRANSFER_KINDS, type TransferKind, type TransferRecord, type TransferRecords } from '@/lib/data-transfer/kinds'
import { indexRecords, type RowChoice } from '@/lib/data-transfer/match'
import { readPackageAsCorrections } from '@/lib/data-transfer/package'
import { venueNameFile } from '@/lib/data-transfer/venue-names'
import { failureText } from '@/lib/failure-text'
import type { ImportExportView } from '@/lib/settings-sections'
import { formatImportDate } from '@/components/show-import/words'
import { ValueChange } from './ValueChange'
import { changeWords, readable, written } from './words'

const VenueDatesDialog = dynamic(() => import('@/components/admin/VenueDatesDialog').then((module) => module.VenueDatesDialog), { ssr: false })

type Phase =
  | { name: 'start'; error?: string; file?: string; text?: string; problem?: string; fine?: string }
  | { name: 'reading' }
  | { name: 'failed'; error: string }
  | { name: 'review'; error?: string }
  | { name: 'saving' }
  | { name: 'unknown' }
  | { name: 'done'; result: ImportOutcome; approved: number; left: number }

const LINKS_AT_ONCE = 20
const SHOWN = 50
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
const NAMES = 'Venue names on shows'
/** Has a consequence of its own, so it is ticked by itself and its note is a warning. */
const weighty = (change: Change) => change.alone || change.kind === 'conflict'

export function ImportView({ onOpenChange, onView }: { onOpenChange: (open: false | 'review' | 'import') => void; onView: (view: ImportExportView) => void }) {
  const [phase, setPhase] = useState<Phase>({ name: 'start' })
  const [name, setName] = useState('')
  const [file, setFile] = useState<TransferFile | null>(null)
  const [current, setCurrent] = useState<{ data: TransferRecords; slugs: Map<string, string> } | null>(null)
  const [links, setLinks] = useState<ReadonlyMap<string, LinkCheck>>(new Map())
  const [choices, setChoices] = useState<ReadonlyMap<number, RowChoice>>(new Map())
  const [create, setCreate] = useState(false)
  /** What was ticked or unticked by hand; everything else follows the rules. */
  const [answers, setAnswers] = useState<ReadonlyMap<string, boolean>>(new Map())
  /** The present names of the venues instead of a file. */
  const [names, setNames] = useState(false)
  /** What the approved changes mean for members: shown before they are saved. */
  const [effect, setEffect] = useState<{ value: ImportEffect; again?: string } | null>(null)
  const [clock, setClock] = useState<NonNullable<Left['clock']> | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const operation = useRef({ id: '', of: '' })

  const saving = phase.name === 'saving' || phase.name === 'unknown'
  const reviewing = phase.name === 'review'
  useEffect(() => { onOpenChange(saving ? 'import' : reviewing ? 'review' : false) }, [onOpenChange, saving, reviewing])
  const shown = effect?.value.print
  useEffect(() => { if (phase.name === 'review' || phase.name === 'done') heading.current?.focus({ preventScroll: true }) }, [phase.name, shown])

  const index = useMemo(() => current && indexRecords(current.data.kind, current.data.records, current.slugs), [current])
  const plan = useMemo(() => index && file && planTransfer(index, file, { choices, create, groups: current?.data.groups, venues: current?.data.venues, artists: current?.data.artists, links }), [index, file, choices, create, current, links])
  const approved = useMemo(() => {
    const keys = plan ? startApprovals(plan) : new Set<string>()
    for (const [key, yes] of answers) if (yes) keys.add(key); else keys.delete(key)
    return keys
  }, [plan, answers])

  // New Spotify profiles are looked up a few at a time while the review is already readable; saving waits for them.
  const waiting = useMemo(() => (reviewing && plan ? linksToCheck(plan, links) : []), [reviewing, plan, links])
  const asking = waiting.slice(0, LINKS_AT_ONCE).join()
  useEffect(() => {
    if (!asking) return
    let dropped = false
    void checkLinks(asking.split(',')).then((found) => { if (!dropped) setLinks((known) => new Map([...known, ...found])) })
    return () => { dropped = true }
  }, [asking])

  const reset = () => { setPhase({ name: 'start' }); setFile(null); setCurrent(null); setChoices(new Map()); setAnswers(new Map()); setCreate(false); setLinks(new Map()); setEffect(null); setNames(false) }

  const compare = async (next: TransferFile) => {
    if (names) return checkNames()
    setPhase({ name: 'reading' }); setEffect(null)
    try {
      const data = await loadRecords(next.kind)
      const known = new Set(data.records.flatMap((record) => [record.id, record.slug]))
      const old = [...new Set(next.rows.flatMap((row) => (row.slug && !known.has(row.slug) && (!isRecordId(row.id) || !known.has(row.id.toLowerCase())) ? [row.slug] : [])))]
      setCurrent({ data, slugs: await resolveSlugs(next.kind, old) })
      setPhase({ name: 'review' })
    } catch (error) {
      setPhase({ name: 'failed', error: failureText(error, 'The file could not be compared with Show Tracker. Try again.') })
    }
  }
  const checkNames = async () => {
    setName(NAMES); setNames(true); setEffect(null); setPhase({ name: 'reading' })
    try {
      const data = await loadRecords('shows'), found = venueNameFile(data)
      if (!found.rows.length) { reset(); setPhase({ name: 'start', fine: 'Every show carries the present name of its venue.' }); return }
      setFile(found); setCurrent({ data, slugs: new Map() }); setPhase({ name: 'review' })
    } catch (error) {
      setPhase({ name: 'failed', error: failureText(error, 'The shows could not be read. Try again.') })
    }
  }
  const start = (next: TransferFile) => {
    setFile(next); setChoices(new Map()); setAnswers(new Map()); setCreate(false); setLinks(new Map()); setEffect(null)
    void compare(next)
  }
  const open = (label: string, text: string, hint: TransferKind | null = null) => {
    const read = readTransferFile(text, hint)
    setName(label)
    if (!read.ok) { setPhase({ name: 'start', error: read.error, problem: read.problem, file: label, text }); return }
    start(read.file)
  }
  const openPackage = (label: string, text: string) => {
    const read = readPackageAsCorrections(text)
    if (read.ok) start(read.file)
    else setPhase({ name: 'start', error: read.error, problem: 'package', file: label })
  }
  const choose = async (chosen: File | undefined) => {
    if (!chosen) return
    if (/\.zip$/i.test(chosen.name)) return setPhase({ name: 'start', file: chosen.name, error: 'A ZIP file is a show package. Open it in the AI Importer.', problem: 'package' })
    if (/\.(xlsx?|numbers|ods)$/i.test(chosen.name)) return setPhase({ name: 'start', file: chosen.name, error: 'This is a spreadsheet file. Save it as CSV and choose that file.' })
    if (chosen.size > TRANSFER_LIMITS.bytes) return setPhase({ name: 'start', file: chosen.name, error: 'The file is larger than 4 MB. Split it into smaller files.' })
    let text: string
    try { text = await chosen.text() } catch { return setPhase({ name: 'start', file: chosen.name, error: 'It cannot be read. Choose a CSV or JSON file, not a folder.' }) }
    open(chosen.name, text)
  }
  const dropped = (files: File[]) => (files.length > 1 ? setPhase({ name: 'start', file: `${files.length} files`, error: 'Drop one file at a time: each one is reviewed and saved by itself.' }) : void choose(files[0]))

  if (phase.name === 'start') {
    return (
      <div className="transfer-form">
        <input ref={picker} type="file" accept=".csv,.json,.txt,text/csv,application/json" hidden onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = '' }} />
        <FileDrop onFiles={dropped}>
          <h2 className="transfer-title">Import a CSV or JSON file</h2>
          <p className="transfer-muted">Drop it here: artists, venues, groups, shows or releases exported from Show Tracker</p>
          <Button onClick={() => picker.current?.click()}><FileUp aria-hidden="true" />Choose file</Button>
        </FileDrop>
        {phase.fine && <Alert tone="success"><p>{phase.fine}</p></Alert>}
        {phase.error && (
          <Alert tone={phase.problem === 'package' && phase.text ? 'info' : 'danger'}>
            <p className="transfer-strong">{phase.problem === 'package' && phase.text ? `${phase.file} is a show package.` : `${phase.file} cannot be imported.`}</p>
            <p>{phase.error}</p>
            {phase.problem === 'package' && phase.text && <p>To correct shows that are in Show Tracker already, past ones included, compare it with them here.</p>}
            {phase.problem === 'package' && (
              <div className="transfer-actions mt-2">
                <Button variant="outline" size="sm" onClick={() => onView('ai')}>Open the AI Importer</Button>
                {phase.text && <Button variant="outline" size="sm" onClick={() => openPackage(phase.file!, phase.text!)}>Compare with existing shows</Button>}
              </div>
            )}
          </Alert>
        )}
        {phase.problem === 'kind' && (
          <Field label="What does it list?">
            <NativeSelect value="" onChange={(event) => open(phase.file!, phase.text!, event.target.value as TransferKind)}>
              <option value="" disabled>Choose</option>
              {TRANSFER_KINDS.map((key) => <option key={key} value={key}>{KINDS[key].label}</option>)}
            </NativeSelect>
          </Field>
        )}
        <p className="transfer-muted transfer-measure">Empty cells and missing rows change nothing. Write [clear] in a cell to empty a field. New shows come through the AI Importer.</p>
        <section className="transfer-group">
          <h3 className="transfer-strong">Venue names on shows</h3>
          <p className="transfer-muted transfer-measure">A show keeps the venue name it was saved with, also after the venue was renamed. Look at every show with another name than its venue has today.</p>
          <div className="transfer-actions"><Button variant="outline" onClick={() => void checkNames()}>Check venue names</Button></div>
        </section>
      </div>
    )
  }
  if (phase.name === 'reading') return <p className="transfer-wait" role="status"><Spinner />Comparing {name} with Show Tracker…</p>
  if (phase.name === 'failed') return <ErrorState title="The file could not be compared" description={phase.error} onRetry={() => { if (names) void checkNames(); else if (file) void compare(file) }} />
  if (phase.name === 'done') {
    const { changed, created } = phase.result
    const { one } = KINDS[file!.kind]
    return (
      <div className="transfer-form">
        <Alert tone="success">
          <h2 ref={heading} tabIndex={-1} className="transfer-strong">{[changed && `${plural(changed, one, file!.kind)} changed`, created && `${plural(created, one, file!.kind)} added`].filter(Boolean).join(', ')}</h2>
          {phase.left > 0 && <p>{plural(phase.left, 'change')} you did not approve {phase.left === 1 ? 'was' : 'were'} not made.</p>}
        </Alert>
        <div className="transfer-actions"><Button onClick={reset}>Import another file</Button><Button variant="outline" onClick={() => onView('history')}>See it in History</Button></div>
      </div>
    )
  }
  if (!plan || !file || !index) return null

  const { kind } = file
  const { one } = KINDS[kind]
  const chosen = plan.changes.filter((change) => isApproved(change, approved))
  const made = plan.creates.filter((entry) => approved.has(entry.key))
  const records = new Set(chosen.map((change) => change.recordId)).size + made.length
  const total = chosen.length + made.length
  const answer = (keys: readonly string[], yes: boolean) => setAnswers((known) => new Map([...known, ...keys.map((key) => [key, yes] as const)]))

  const save = async () => {
    const changes = requestChanges(plan, approved, index, links)
    const of = JSON.stringify(changes)
    // The same request keeps its number, so that sending it twice saves once.
    if (operation.current.of !== of) operation.current = { id: crypto.randomUUID(), of }
    setPhase({ name: 'saving' })
    settle(await saveImport({ operation: operation.current.id, kind, format: file.format, file_name: name.slice(0, 200), rows: file.rows.length, changes, ...(effect ? { print: effect.value.print } : {}) }))
  }
  const settle = (outcome: Awaited<ReturnType<typeof saveImport>>) => {
    if (outcome.state === 'saved') setPhase({ name: 'done', result: outcome.result, approved: total, left: plan.changes.length + plan.creates.length - total })
    else if (outcome.state === 'effect') { setEffect({ value: outcome.effect, again: outcome.again }); setPhase({ name: 'review' }) }
    else if (outcome.state === 'refused') { setEffect(null); setPhase({ name: 'review', error: outcome.error }) }
    else setPhase({ name: 'unknown' })
  }

  const by = (...kinds: Change['kind'][]) => plan.changes.filter((change) => kinds.includes(change.kind))
  const conflicts = by('conflict'), replaced = by('replace'), added = by('add'), cleared = by('clear'), filled = by('fill')
  const some = (...fields: string[]) => replaced.filter((change) => kind === 'shows' && fields.includes(change.field))
  const titles = some('title'), starts = some('start'), places = some('place'), others = replaced.filter((change) => ![...titles, ...starts, ...places].includes(change))
  const later = added.filter((change) => change.past), planned = added.filter((change) => !change.past)
  const doubtful = filled.filter((change) => change.alone), plainFills = filled.filter((change) => !change.alone)
  const grouped = (list: readonly Change[]) => ({ keys: list.filter((change) => !change.alone).map(({ key }) => key), approved, onApprove: answer })
  // Every change that says nothing special, in one step: none with a note, none that is confirmed by itself, and none to a show that is over.
  const ordinary = [...titles, ...starts, ...places, ...others, ...planned].filter((change) => !weighty(change) && !change.note && !change.past && !change.needs).map(({ key }) => key)
  const missing = ordinary.filter((key) => !approved.has(key))
  const seen = [...new Set(later.flatMap((change) => (isApproved(change, approved) && change.step?.do === 'add' ? [change.step.artist] : [])))]
  const tick = (change: Change) => <Tick key={change.key} change={change} row={!names} checked={isApproved(change, approved)} disabled={Boolean(change.needs && !approved.has(change.needs))} onChange={(yes) => answer([change.key], yes)} />

  return (
    <div className="transfer-review" aria-busy={saving}>
      <header className="transfer-head">
        <div>
          <h2 ref={heading} tabIndex={-1} className="transfer-title">{name}</h2>
          <p className="transfer-muted">{names ? plural(file.rows.length, 'show') : `${KINDS[kind].label}, ${plural(file.rows.length, 'row')}`}{file.ignored.length > 0 && `. Columns ignored: ${file.ignored.join(', ')}`}</p>
        </div>
        <Button variant="ghost" size="sm" disabled={saving} onClick={reset}>Start over</Button>
      </header>
      {phase.name === 'review' && phase.error && <Alert tone="danger"><p>{phase.error}</p><Button variant="outline" size="sm" className="mt-2" onClick={() => void compare(file)}>Compare again</Button></Alert>}
      {phase.name === 'unknown' && (
        <Alert tone="warning"><p>The connection failed while saving, so the result is not known yet.</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => void findImport(operation.current.id).then(settle)}>Check</Button></Alert>
      )}

      {effect && <Effect effect={effect.value} again={effect.again} added={seen} />}
      <fieldset className="transfer-sections" disabled={saving} hidden={effect !== null}>
        <Section title="Needs you" count={plan.asks.length + conflicts.length}>
          <Rows items={plan.asks} row={(ask) => <WhichRecord key={ask.line} ask={ask} one={one} choice={choices.get(ask.line)} onChoose={(choice) => setChoices((known) => new Map(known).set(ask.line, choice))} />} />
          <Rows items={conflicts} row={(change) => <Conflict key={change.key} change={change} use={approved.has(change.key)} onUse={(use) => answer([change.key], use)} />} />
        </Section>
        {ordinary.length > 1 && !names && (
          <div className="transfer-all">
            <p className="transfer-muted transfer-measure">{ordinary.length} of the changes below have no warning and touch no past show’s date, venue or lineup. Everything else is approved one by one, or in its own section.</p>
            <Button variant="outline" size="sm" onClick={() => answer(ordinary, missing.length > 0)}>{missing.length > 0 ? `Approve these ${ordinary.length}` : `Take back these ${ordinary.length}`}</Button>
          </div>
        )}
        <Section title="Titles" count={titles.length} approve={grouped(titles)}><Rows items={titles} row={tick} /></Section>
        <Section title="Dates and start times" count={starts.length} approve={grouped(starts)} hint="Read on the clock of the venue."><Rows items={starts} row={tick} /></Section>
        <Section title="Venues" count={places.length} approve={grouped(places)} hint={names ? 'A show may keep the name its venue had that night. Approve only what was never right.' : undefined}><Rows items={places} row={tick} /></Section>
        <Section title="Replaces a value" count={others.length + doubtful.length} approve={grouped(others)}>
          <Rows items={[...others, ...doubtful]} row={tick} />
        </Section>
        <Section title="Adds to a lineup" count={planned.length} approve={grouped(planned)}><Rows items={planned} row={tick} /></Section>
        <Section title="Adds to a past lineup" count={later.length} approve={grouped(later)} warning="Members who were Going count as having seen an added artist. Whoever did not can deselect it in Artists Seen. Whoever had left that artist out before is not counted."><Rows items={later} row={tick} /></Section>
        <Section title="Empties a field" count={cleared.length}><Rows items={cleared} row={tick} /></Section>
        {plan.unknown > 0 && KINDS[kind].creates && (
          <Section title={`New ${kind}`} count={plan.creates.length || plan.unknown}>
            <CheckboxField label={plan.unknown === 1 ? `Add the ${one} Show Tracker does not have` : `Add the ${plan.unknown} ${kind} Show Tracker does not have`} checked={create} onChange={(event) => setCreate(event.target.checked)} />
            <Rows items={plan.creates} row={(entry) => <NewOne key={entry.key} entry={entry} checked={approved.has(entry.key)} onChange={(yes) => answer([entry.key], yes)} />} />
          </Section>
        )}
        {plan.unknown === 0 && plan.creates.length > 0 && <Section title={`New ${kind}`} count={plan.creates.length}><Rows items={plan.creates} row={(entry) => <NewOne key={entry.key} entry={entry} checked={approved.has(entry.key)} onChange={(yes) => answer([entry.key], yes)} />} /></Section>}
        {plainFills.length > 0 && <Disclosure title={`Fills an empty field (${plainFills.length})`}><Rows items={plainFills} row={tick} /></Disclosure>}
        {plan.left.length > 0 && (
          <Disclosure title={`Left out (${plan.left.length})`}>
            <Rows items={plan.left} row={(entry, at) => <li key={at} className="transfer-row"><p className="transfer-name">{entry.name}{entry.day && <span>{formatImportDate(entry.day)}</span>}{entry.label && <span>{entry.label}</span>}{!names && entry.line > 0 && <span>Row {entry.line}</span>}</p><p className="transfer-muted">{readable(entry.reason)}</p>
              {entry.clock && <Button variant="outline" size="sm" className="mt-2" onClick={() => setClock(entry.clock!)}>Check start times</Button>}</li>} />
          </Disclosure>
        )}
      </fieldset>
      <p className="transfer-muted" hidden={effect !== null}>
        {plan.unchanged > 0 && `${plural(plan.unchanged, 'row')} ${plan.unchanged === 1 ? 'is' : 'are'} already the same. `}
        {plan.newer > 0 && `${plural(plan.newer, 'value')} changed in Show Tracker after the export and ${plan.newer === 1 ? 'stays' : 'stay'} as ${plan.newer === 1 ? 'it is' : 'they are'}.`}
      </p>
      <div className="transfer-bar" data-sticky="">
        <p className="transfer-muted" role="status">{waiting.length > 0 ? `Checking ${plural(waiting.length, 'Spotify profile')}…` : records > TRANSFER_LIMITS.changes ? `At most ${TRANSFER_LIMITS.changes} ${kind} at once. Approve fewer.` : 'Saved together, or not at all'}</p>
        {effect && <Button variant="outline" disabled={saving} onClick={() => setEffect(null)}>Back to the changes</Button>}
        <Button onClick={() => void save()} loading={phase.name === 'saving'} disabled={phase.name === 'unknown' || plan.undecided > 0 || total === 0 || waiting.length > 0 || records > TRANSFER_LIMITS.changes}>
          {plan.undecided > 0 ? `${plural(plan.undecided, 'row')} to decide` : total === 0 ? 'Nothing to save' : `Save ${plural(total, 'change')}`}
        </Button>
      </div>
      {clock && <VenueDatesDialog venue={clock.venue} timeZone={clock.zone} onClose={() => setClock(null)} onSaved={() => { setClock(null); void compare(file) }} />}
    </div>
  )
}

/** The second look at an import that changes what members' statistics count. The approvals stand behind it, one step back. */
function Effect({ effect, again, added }: { effect: ImportEffect; again?: string; added: readonly string[] }) {
  return (
    <section className="transfer-group" aria-labelledby="transfer-effect">
      {again && <Alert tone="warning"><p>{again}</p></Alert>}
      <h3 id="transfer-effect" className="transfer-strong">What changes for members</h3>
      <CorrectionEffect effect={effect} added={added} />
    </section>
  )
}

function Section({ title, count, hint, warning, approve, children }: { title: string; count: number; hint?: string; /** What approving here means for members. */ warning?: string; approve?: { keys: string[]; approved: ReadonlySet<string>; onApprove: (keys: string[], yes: boolean) => void }; children: ReactNode }) {
  if (count === 0) return null
  const every = approve?.keys.every((key) => approve.approved.has(key))
  return (
    <section className="transfer-section">
      <div className="transfer-section-head">
        <h3>{title} ({count})</h3>
        {approve && approve.keys.length > 1 && (
          <Button variant="ghost" size="sm" onClick={() => approve.onApprove(approve.keys, !every)}>{every ? 'Approve none' : approve.keys.length === count ? 'Approve all' : `Approve ${approve.keys.length} of ${count}`}</Button>
        )}
      </div>
      {hint && <p className="transfer-muted transfer-hint">{hint}</p>}
      {warning && <Alert tone="warning" className="my-2"><p>{warning}</p></Alert>}
      {children}
    </section>
  )
}

/** A long list opens in steps, so a file with thousands of rows stays quick. */
function Rows<T>({ items, row }: { items: readonly T[]; row: (item: T, at: number) => ReactNode }) {
  const [shown, setShown] = useState(SHOWN)
  if (items.length === 0) return null
  return (
    <>
      <ul className="transfer-rows">{items.slice(0, shown).map(row)}</ul>
      {items.length > shown && <Button variant="ghost" size="sm" onClick={() => setShown(shown + 200)}>Show {Math.min(200, items.length - shown)} more of {items.length - shown}</Button>}
    </>
  )
}

function Note({ text, warning }: { text: string; warning: boolean }) {
  return <span className="transfer-note" data-tone={warning ? 'warning' : undefined}>{warning && <TriangleAlert aria-hidden="true" />}<span>{readable(text)}.</span></span>
}

function Tick({ change, row, checked, disabled, onChange }: { change: Change; row: boolean; checked: boolean; disabled: boolean; onChange: (yes: boolean) => void }) {
  const { from, to } = changeWords(change)
  return (
    <li className="transfer-row">
      <CheckboxField checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)}
        label={<>{change.name} {change.day && <span className="transfer-field">{formatImportDate(change.day)}</span>}<span className="transfer-field">{change.label}</span>{row && <span className="transfer-field">Row {change.line}</span>}</>}
        description={<>
          <ValueChange from={from} to={to} />
          {change.note && <Note text={change.note} warning={weighty(change) || Boolean(change.start)} />}
        </>} />
    </li>
  )
}

function NewOne({ entry, checked, onChange }: { entry: NewRecord; checked: boolean; onChange: (yes: boolean) => void }) {
  const more = Object.entries(entry.values).filter(([key]) => key !== 'name').map(([, value]) => written(value))
  return <li className="transfer-row"><CheckboxField checked={checked} onChange={(event) => onChange(event.target.checked)} label={entry.name}
    description={(more.length > 0 || entry.notes.length > 0) && <><span className="wrap-anywhere">{more.join(', ')}</span>{entry.notes.length > 0 && <Note text={entry.notes.join('. ')} warning={entry.notes.some((note) => note !== 'without Spotify')} />}</>} /></li>
}

const describe = (record: TransferRecord) => [record.detail, Number(record.values.shows) > 0 && plural(Number(record.values.shows), 'show')].filter(Boolean).join(', ')

function WhichRecord({ ask, one, choice, onChoose }: { ask: Ask; one: string; choice: RowChoice | undefined; onChoose: (choice: RowChoice) => void }) {
  return (
    <li className="transfer-row">
      <p className="transfer-name">{ask.name} <span>Which {one}?</span></p>
      <p className="transfer-muted">{ask.match.reason}</p>
      <div className="transfer-options" role="radiogroup" aria-label={`${ask.name}: which ${one}`}>
        {ask.match.candidates.map((record) => (
          <Option key={record.id} name={`row-${ask.line}`} checked={typeof choice === 'object' && choice.id === record.id} onChoose={() => onChoose({ id: record.id })}>{record.name}{describe(record) && <span>{describe(record)}</span>}</Option>
        ))}
        {ask.match.canCreate && <Option name={`row-${ask.line}`} checked={choice === 'new'} onChoose={() => onChoose('new')}>Add a new {one}</Option>}
        <Option name={`row-${ask.line}`} checked={choice === 'skip'} onChoose={() => onChoose('skip')}>Leave this row out</Option>
      </div>
    </li>
  )
}

function Conflict({ change, use, onUse }: { change: Change; use: boolean; onUse: (use: boolean) => void }) {
  const { from, to } = changeWords(change)
  return (
    <li className="transfer-row">
      <p className="transfer-name">{change.name} {change.day && <span>{formatImportDate(change.day)}</span>}<span>{change.label}</span> <span>Row {change.line}</span></p>
      {change.note && <Note text={change.note} warning />}
      <div className="transfer-options" data-pair="" role="radiogroup" aria-label={`${change.name}: ${change.label}`}>
        <Option name={change.key} checked={!use} onChoose={() => onUse(false)}>{change.step?.do === 'add' ? 'Leave the lineup as it is' : <>Keep {from ?? 'empty'}</>}</Option>
        <Option name={change.key} checked={use} onChoose={() => onUse(true)}>{change.step?.do === 'add' ? to : <>Use {to}</>}</Option>
      </div>
    </li>
  )
}

function Option({ name, checked, onChoose, children }: { name: string; checked: boolean; onChoose: () => void; children: ReactNode }) {
  return (
    <label className="transfer-option" data-focus-proxy="" data-checked={checked || undefined}>
      <input type="radio" name={name} checked={checked} onChange={onChoose} />
      <span className="wrap-anywhere">{children}</span>
    </label>
  )
}
