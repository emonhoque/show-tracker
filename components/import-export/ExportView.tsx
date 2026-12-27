'use client'

import { useCallback, useState } from 'react'
import { Check, Download } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { Button } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { NativeSelect } from '@/components/ui/select'
import { ErrorState } from '@/components/ui/state-panel'
import { loadPackage, loadRecords, noteExport } from '@/lib/data-transfer/client'
import { transferFileName, writeTransferCsv, writeTransferJson } from '@/lib/data-transfer/file'
import { FILTERS, choicesOf, startFields } from '@/lib/data-transfer/filters'
import { KINDS, TRANSFER_KINDS, type TransferKind } from '@/lib/data-transfer/kinds'
import { downloadFile } from '@/lib/download'
import { looseKey } from '@/lib/loose-key'
import { useLoad } from '@/lib/hooks/use-load'
import { failureText } from '@/lib/failure-text'
import { IMPORT_LIMITS } from '@/lib/show-import/limits'
import { showDay } from '@/lib/show-calendar'

type Format = 'csv' | 'json' | 'package'
const PACKAGE_SHOWS = IMPORT_LIMITS.shows
const counted = (count: number, kind: TransferKind) => `${count} ${count === 1 ? KINDS[kind].one : kind}`

export function ExportView() {
  const [kind, setKind] = useState<TransferKind>('artists')
  return (
    <div className="transfer-form transfer-export">
      <Field label="What">
        <NativeSelect value={kind} onChange={(event) => setKind(event.target.value as TransferKind)}>
          {TRANSFER_KINDS.map((key) => <option key={key} value={key}>{KINDS[key].label}</option>)}
        </NativeSelect>
      </Field>
      <ExportChoices key={kind} kind={kind} />
    </div>
  )
}

function ExportChoices({ kind }: { kind: TransferKind }) {
  const [filter, setFilter] = useState('all')
  const [group, setGroup] = useState('')
  const [venue, setVenue] = useState('')
  const [title, setTitle] = useState('')
  const [fields, setFields] = useState(() => startFields(kind))
  const [format, setFormat] = useState<Format>(kind === 'shows' ? 'json' : 'csv')
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  const { load, reload } = useLoad(useCallback((signal: AbortSignal) => loadRecords(kind, signal), [kind]))
  if (load.phase === 'error') return <ErrorState title="The records could not be read" description="Check your connection and try again." onRetry={reload} />
  if (load.phase === 'loading') return <AdminRecordsLoading label={`Loading ${kind}`} />

  const { records } = load.data
  const wanted = looseKey(title)
  const chosen = records.filter((record) => FILTERS[kind].find(({ key }) => key === filter)!.keep(record)
    && (!group || record.values.group === group) && (!venue || record.values.venue === venue) && (!wanted || looseKey(record.name).includes(wanted)))
  const options = [...KINDS[kind].fields.map(({ key, label, column }) => ({ key, label, open: Boolean(column) })), ...(kind === 'shows' ? [{ key: 'lineup', label: 'Lineup and set times', open: true }] : [])]
  const possible = (key: string) => key !== 'lineup' || format === 'json'
  const used = new Set([...fields].filter(possible))
  const reading = options.filter((field) => !field.open && used.has(field.key))
  const toggle = (key: string) => setFields((current) => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next })

  const many = format === 'package' && chosen.length > PACKAGE_SHOWS
  const downloadPackage = async () => {
    setBusy(true)
    setSaved('')
    try {
      const { name, text } = await loadPackage(chosen.map(({ id }) => id), showDay(new Date()))
      downloadFile(new Blob([text], { type: 'application/json' }), name)
      setSaved(`Downloaded ${name}`)
      void noteExport(kind, 'json', name, chosen.length)
    } catch (error) { setSaved(failureText(error, 'The package could not be written. Try again.')) } finally { setBusy(false) }
  }
  const download = () => {
    if (format === 'package') return void downloadPackage()
    const now = new Date()
    const narrowed = filter === 'all' && (group || venue || wanted) ? 'selected' : filter
    const name = transferFileName(kind, narrowed, format, showDay(now))
    const text = format === 'csv' ? writeTransferCsv(kind, chosen, used) : writeTransferJson(kind, chosen, used, now)
    downloadFile(new Blob([text], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json' }), name)
    setSaved(`Downloaded ${name}`)
    void noteExport(kind, format, name, chosen.length)
  }

  return (
    <>
      <Field label="Which">
        <NativeSelect value={filter} onChange={(event) => setFilter(event.target.value)}>
          {FILTERS[kind].map(({ key, label, keep }) => <option key={key} value={key}>{label} ({records.filter(keep).length})</option>)}
        </NativeSelect>
      </Field>
      {kind === 'shows' && (
        <div className="transfer-narrow">
          <Field label="Group"><NativeSelect value={group} onChange={(event) => setGroup(event.target.value)}><option value="">Any</option>{choicesOf(records, 'group').map((name) => <option key={name}>{name}</option>)}</NativeSelect></Field>
          <Field label="Venue"><NativeSelect value={venue} onChange={(event) => setVenue(event.target.value)}><option value="">Any</option>{choicesOf(records, 'venue').map((name) => <option key={name}>{name}</option>)}</NativeSelect></Field>
          <Field label="Title contains"><Input value={title} maxLength={100} onChange={(event) => setTitle(event.target.value)} /></Field>
        </div>
      )}
      {format !== 'package' && <fieldset className="transfer-group">
        <legend>Fields</legend>
        <ChipGroup label="Fields">
          {options.map(({ key, label }) => (
            <FilterChip key={key} selected={used.has(key)} disabled={!possible(key)} icon={used.has(key) && <Check aria-hidden="true" />} onClick={() => toggle(key)}>{label}</FilterChip>
          ))}
        </ChipGroup>
        {kind === 'shows' && format === 'csv' && <p className="transfer-muted">Lineups and set times need JSON.</p>}
        {reading.length > 0 && <p className="transfer-muted">{reading.map(({ label }) => label).join(', ')}: for reading, an import ignores {reading.length === 1 ? 'it' : 'them'}.</p>}
      </fieldset>}
      <fieldset className="transfer-group">
        <legend>Format</legend>
        <SegmentedControl label="Format" value={format} onValueChange={setFormat} options={[{ value: 'csv', label: 'CSV' }, { value: 'json', label: 'JSON' }, ...(kind === 'shows' ? [{ value: 'package' as const, label: 'Package' }] : [])]} />
        {format === 'package' && <p className="transfer-muted">For the AI Importer of another Show Tracker: lineups, set times, venues and groups, without posters and presales.</p>}
      </fieldset>
      <div className="transfer-bar">
        <p className="transfer-muted" role="status">{many ? `A package holds ${PACKAGE_SHOWS} shows. Choose fewer.` : saved}</p>
        <Button onClick={download} loading={busy} disabled={chosen.length === 0 || many || (format !== 'package' && used.size === 0)}><Download aria-hidden="true" />Download {counted(chosen.length, kind)}</Button>
      </div>
    </>
  )
}

