'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { FileUp } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { CheckboxField, Field } from '@/components/ui/form'
import { NativeSelect } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { ErrorState } from '@/components/ui/state-panel'
import { checkLinks, findImport, loadRecords, resolveSlugs, saveImport, type ImportOutcome } from '@/lib/data-transfer/client'
import { isApproved, linksToCheck, planTransfer, requestChanges, startApprovals, type Ask, type Change, type LinkCheck, type NewRecord } from '@/lib/data-transfer/compare'
import { TRANSFER_LIMITS, isRecordId, readTransferFile, type TransferFile } from '@/lib/data-transfer/file'
import { KINDS, TRANSFER_KINDS, asText, type TransferKind, type TransferRecord, type TransferRecords, type Value } from '@/lib/data-transfer/kinds'
import { indexRecords, type RowChoice } from '@/lib/data-transfer/match'
import { failureText } from '@/lib/failure-text'
import type { ImportExportView } from '@/lib/settings-sections'

type Phase =
  | { name: 'start'; error?: string; file?: string; text?: string; problem?: string }
  | { name: 'reading' }
  | { name: 'failed'; error: string }
  | { name: 'review'; error?: string }
  | { name: 'saving' }
  | { name: 'unknown' }
  | { name: 'done'; result: ImportOutcome; approved: number; left: number }

const LINKS_AT_ONCE = 20
const SHOWN = 50
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
/** Links without what every one of them starts with; an empty value says so. */
const written = (value: Value) => asText(value).replace(/^https:\/\/(www\.)?/, '') || 'empty'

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
  const picker = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const operation = useRef({ id: '', of: '' })

  const saving = phase.name === 'saving' || phase.name === 'unknown'
  const reviewing = phase.name === 'review'
  useEffect(() => { onOpenChange(saving ? 'import' : reviewing ? 'review' : false) }, [onOpenChange, saving, reviewing])
  useEffect(() => { if (phase.name === 'review' || phase.name === 'done') heading.current?.focus({ preventScroll: true }) }, [phase.name])

  const index = useMemo(() => current && indexRecords(current.data.kind, current.data.records, current.slugs), [current])
  const plan = useMemo(() => index && file && planTransfer(index, file, { choices, create, groups: current?.data.groups, links }), [index, file, choices, create, current, links])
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

  const reset = () => { setPhase({ name: 'start' }); setFile(null); setCurrent(null); setChoices(new Map()); setAnswers(new Map()); setCreate(false); setLinks(new Map()) }

  const compare = async (next: TransferFile) => {
    setPhase({ name: 'reading' })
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
  const open = (label: string, text: string, hint: TransferKind | null = null) => {
    const read = readTransferFile(text, hint)
    setName(label)
    if (!read.ok) { setPhase({ name: 'start', error: read.error, problem: read.problem, file: label, text }); return }
    setFile(read.file); setChoices(new Map()); setAnswers(new Map()); setCreate(false); setLinks(new Map())
    void compare(read.file)
  }
  const choose = async (chosen: File | undefined) => {
    if (!chosen) return
    if (/\.zip$/i.test(chosen.name)) return setPhase({ name: 'start', file: chosen.name, error: 'A ZIP file is a show package. Open it in the AI Importer.', problem: 'package' })
    if (/\.(xlsx?|numbers|ods)$/i.test(chosen.name)) return setPhase({ name: 'start', file: chosen.name, error: 'This is a spreadsheet file. Save it as CSV and choose that file.' })
    if (chosen.size > TRANSFER_LIMITS.bytes) return setPhase({ name: 'start', file: chosen.name, error: 'The file is larger than 4 MB. Split it into smaller files.' })
    open(chosen.name, await chosen.text())
  }

  if (phase.name === 'start') {
    return (
      <div className="transfer-form">
        <input ref={picker} type="file" accept=".csv,.json,.txt,text/csv,application/json" hidden onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = '' }} />
        <section className="transfer-start">
          <h2 className="transfer-title">Import a CSV or JSON file</h2>
          <p className="transfer-muted">Artists, venues, groups, shows or releases exported from Show Tracker</p>
          <Button onClick={() => picker.current?.click()}><FileUp aria-hidden="true" />Choose file</Button>
        </section>
        {phase.error && (
          <Alert tone="danger">
            <p className="transfer-strong">{phase.file} cannot be imported.</p>
            <p>{phase.error}</p>
            {phase.problem === 'package' && <Button variant="outline" size="sm" className="mt-2" onClick={() => onView('ai')}>Open the AI Importer</Button>}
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
      </div>
    )
  }
  if (phase.name === 'reading') return <p className="transfer-wait" role="status"><Spinner />Comparing {name} with Show Tracker…</p>
  if (phase.name === 'failed') return <ErrorState title="The file could not be compared" description={phase.error} onRetry={() => file && void compare(file)} />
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
    settle(await saveImport({ operation: operation.current.id, kind, format: file.format, file_name: name.slice(0, 200), rows: file.rows.length, changes }))
  }
  const settle = (outcome: Awaited<ReturnType<typeof saveImport>>) => {
    if (outcome.state === 'saved') setPhase({ name: 'done', result: outcome.result, approved: total, left: plan.changes.length + plan.creates.length - total })
    else if (outcome.state === 'refused') setPhase({ name: 'review', error: outcome.error })
    else setPhase({ name: 'unknown' })
  }

  const by = (...kinds: Change['kind'][]) => plan.changes.filter((change) => kinds.includes(change.kind))
  const conflicts = by('conflict'), replaced = by('replace'), added = by('add'), cleared = by('clear'), filled = by('fill')
  const doubtful = filled.filter((change) => change.alone), plainFills = filled.filter((change) => !change.alone)
  const tick = (change: Change) => <Tick key={change.key} change={change} checked={isApproved(change, approved)} disabled={Boolean(change.needs && !approved.has(change.needs))} onChange={(yes) => answer([change.key], yes)} />

  return (
    <div className="transfer-review" aria-busy={saving}>
      <header className="transfer-head">
        <div>
          <h2 ref={heading} tabIndex={-1} className="transfer-title">{name}</h2>
          <p className="transfer-muted">{KINDS[kind].label}, {plural(file.rows.length, 'row')}{file.ignored.length > 0 && `. Columns ignored: ${file.ignored.join(', ')}`}</p>
        </div>
        <Button variant="ghost" size="sm" disabled={saving} onClick={reset}>Start over</Button>
      </header>
      {phase.name === 'review' && phase.error && <Alert tone="danger"><p>{phase.error}</p><Button variant="outline" size="sm" className="mt-2" onClick={() => void compare(file)}>Compare again</Button></Alert>}
      {phase.name === 'unknown' && (
        <Alert tone="warning"><p>The connection failed while saving, so the result is not known yet.</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => void findImport(operation.current.id).then(settle)}>Check</Button></Alert>
      )}

      <fieldset className="transfer-sections" disabled={saving}>
        <Section title="Needs you" count={plan.asks.length + conflicts.length}>
          <Rows items={plan.asks} row={(ask) => <WhichRecord key={ask.line} ask={ask} one={one} choice={choices.get(ask.line)} onChoose={(choice) => setChoices((known) => new Map(known).set(ask.line, choice))} />} />
          <Rows items={conflicts} row={(change) => <Conflict key={change.key} change={change} use={approved.has(change.key)} onUse={(use) => answer([change.key], use)} />} />
        </Section>
        <Section title="Replaces a value" count={replaced.length + doubtful.length} approve={{ keys: replaced.filter((change) => !change.alone).map(({ key }) => key), approved, onApprove: answer }}>
          <Rows items={[...replaced, ...doubtful]} row={tick} />
        </Section>
        <Section title="Adds to a lineup" count={added.length} approve={{ keys: added.map(({ key }) => key), approved, onApprove: answer }}><Rows items={added} row={tick} /></Section>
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
            <Rows items={plan.left} row={(entry, at) => <li key={at} className="transfer-row"><p className="transfer-name">{entry.name}{entry.label && <span>{entry.label}</span>}</p><p className="transfer-muted">{entry.reason}</p></li>} />
          </Disclosure>
        )}
      </fieldset>
      <p className="transfer-muted">
        {plan.unchanged > 0 && `${plural(plan.unchanged, 'row')} ${plan.unchanged === 1 ? 'is' : 'are'} already the same. `}
        {plan.newer > 0 && `${plural(plan.newer, 'value')} changed in Show Tracker after the export and ${plan.newer === 1 ? 'stays' : 'stay'} as ${plan.newer === 1 ? 'it is' : 'they are'}.`}
      </p>
      <div className="transfer-bar" data-sticky="">
        <p className="transfer-muted" role="status">{waiting.length > 0 ? `Checking ${plural(waiting.length, 'Spotify profile')}…` : records > TRANSFER_LIMITS.changes ? `At most ${TRANSFER_LIMITS.changes} ${kind} at once. Approve fewer.` : 'Saved together, or not at all'}</p>
        <Button onClick={() => void save()} loading={phase.name === 'saving'} disabled={phase.name === 'unknown' || plan.undecided > 0 || total === 0 || waiting.length > 0 || records > TRANSFER_LIMITS.changes}>
          {plan.undecided > 0 ? `${plural(plan.undecided, 'row')} to decide` : total === 0 ? 'Nothing to save' : `Save ${plural(total, 'change')}`}
        </Button>
      </div>
    </div>
  )
}

function Section({ title, count, approve, children }: { title: string; count: number; approve?: { keys: string[]; approved: ReadonlySet<string>; onApprove: (keys: string[], yes: boolean) => void }; children: ReactNode }) {
  if (count === 0) return null
  const every = approve?.keys.every((key) => approve.approved.has(key))
  return (
    <section className="transfer-section">
      <div className="transfer-section-head">
        <h3>{title} ({count})</h3>
        {approve && approve.keys.length > 1 && (
          <Button variant="ghost" size="sm" onClick={() => approve.onApprove(approve.keys, !every)}>{every ? 'Approve none' : approve.keys.length === count ? 'Approve all' : `Approve ${approve.keys.length}, not the links`}</Button>
        )}
      </div>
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

function Tick({ change, checked, disabled, onChange }: { change: Change; checked: boolean; disabled: boolean; onChange: (yes: boolean) => void }) {
  return (
    <li className="transfer-row">
      <CheckboxField checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)}
        label={<>{change.name} <span className="transfer-field">{change.label}</span></>}
        description={<>
          {change.from !== null && <><s className="wrap-anywhere">{written(change.from)}</s>{' '}</>}
          <span className="transfer-new wrap-anywhere">{written(change.to)}</span>
          {change.note && <span className="transfer-note">{change.note}</span>}
        </>} />
    </li>
  )
}

function NewOne({ entry, checked, onChange }: { entry: NewRecord; checked: boolean; onChange: (yes: boolean) => void }) {
  const more = Object.entries(entry.values).filter(([key]) => key !== 'name').map(([, value]) => written(value))
  return <li className="transfer-row"><CheckboxField checked={checked} onChange={(event) => onChange(event.target.checked)} label={entry.name}
    description={(more.length > 0 || entry.notes.length > 0) && <><span className="wrap-anywhere">{more.join(', ')}</span>{entry.notes.length > 0 && <span className="transfer-note">{entry.notes.join('. ')}</span>}</>} /></li>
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
  return (
    <li className="transfer-row">
      <p className="transfer-name">{change.name} <span>{change.label}</span></p>
      <p className="transfer-muted">{change.note}</p>
      <div className="transfer-options" data-pair="" role="radiogroup" aria-label={`${change.name}: ${change.label}`}>
        <Option name={change.key} checked={!use} onChoose={() => onUse(false)}>Keep {written(change.from)}</Option>
        <Option name={change.key} checked={use} onChoose={() => onUse(true)}>Use {written(change.to)}</Option>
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
