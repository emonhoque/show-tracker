'use client'

// The AI Importer view of Import & Export (V2.2.5): a show package from the file to the result. Three steps (artists, shows, summary) on one
// review state (lib/show-import/review-state.ts); nothing is written before the last button, and then everything at once or nothing.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ClipboardPaste, FileUp } from 'lucide-react'
import Link from '@/components/PressLink'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { FileDrop } from '@/components/ui/file-drop'
import { Field } from '@/components/ui/form'
import { Textarea } from '@/components/ui/input'
import { ProgressBar } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { ErrorState } from '@/components/ui/state-panel'
import { failureText } from '@/lib/failure-text'
import {
  closePackage, loadPoster, openPackage, openPastedPackage, preparePosterUpload, readImportStatus, runImport,
  type ImportProgress, type ImportResult, type LoadedPoster, type OpenedPackage, type PosterUpload,
} from '@/lib/show-import/client'
import { IMPORT_LIMITS, type ContractIssue, type ImportManifest } from '@/lib/show-import/contract'
import { buildUpdate } from '@/lib/show-import/enrichment'
import { dropSavedReview, readSavedReview, samePackage, saveReview, type SavedReview } from '@/lib/show-import/recovery'
import { buildBatch, plannedEntities, type ImportBatch, type PosterState, type ResolveResult } from '@/lib/show-import/review'
import { changeShow, chosen, createContext, planShows, reviewContext, startReview, type Plan, type ReviewState } from '@/lib/show-import/review-state'
import { showPath } from '@/lib/show-share'
import { SuggestionQueue } from '@/lib/spotify-suggestions'
import { EditImportedShow } from './EditImportedShow'
import { PackageEntities, openEntities } from './PackageEntities'
import { PackageShowEditor } from './PackageShowEditor'
import { PackageShows } from './PackageShows'
import { PackageIssues, PreparePackage } from './PackageStart'
import { PackageSummary } from './PackageSummary'
import { UpdateShowDialog } from './UpdateShowDialog'
import { plural } from './words'
import './show-import.css'

type Prepared = { batch: ImportBatch; uploads: PosterUpload[] }
type Phase =
  | { name: 'start'; paste?: string; notice?: string; issues?: ContractIssue[]; file?: string }
  | { name: 'reading'; text: string }
  | { name: 'resolve-failed'; error: string; manifest: ImportManifest; before?: ReviewState }
  | { name: 'review'; error?: string }
  | { name: 'working'; progress: ImportProgress }
  | { name: 'unknown'; error: string; checking: boolean; note: string }
  | { name: 'done'; result: ImportResult; previous: boolean; missing: ReadonlyMap<string, string> }

/** An assistant's answer has words around the package; the field takes the package alone. */
const PASTE_HINT = 'Paste only the JSON block of the answer, not the whole answer.'
const STEPS = ['Matches', 'Shows', 'Summary'] as const
const store = () => { try { return window.localStorage } catch { return null } }

export function BulkImport({ onOpenChange }: { onOpenChange: (open: false | 'review' | 'import') => void }) {
  const [phase, setPhase] = useState<Phase>({ name: 'start' })
  const [pkg, setPkg] = useState<Pick<OpenedPackage, 'name' | 'kind' | 'posters' | 'ignored'> | null>(null)
  const [review, setReview] = useState<ReviewState | null>(null)
  const [added, setAdded] = useState<ReadonlyMap<string, LoadedPoster>>(new Map())
  const [step, setStep] = useState(0)
  const [editing, setEditing] = useState<{ id: string; as: 'show' | 'update'; targetId?: string } | null>(null)
  const [startingOver, setStartingOver] = useState(false)
  const [saved, setSaved] = useState<SavedReview | null>(null)
  const [editLive, setEditLive] = useState<string | null>(null)
  const [queue, setQueue] = useState(() => new SuggestionQueue())
  const operation = useRef('')
  const prepared = useRef<Prepared | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const pasteField = useRef<HTMLTextAreaElement>(null)

  // Object URLs of posters live as long as the package.
  const files = useRef<{ pkg: Pick<OpenedPackage, 'posters'> | null; added: ReadonlyMap<string, LoadedPoster> }>({ pkg: null, added: new Map() })
  useEffect(() => { files.current = { pkg, added } }, [pkg, added])
  const release = () => closePackage(files.current.pkg as OpenedPackage | null, files.current.added.values())
  useEffect(() => release, [])
  useEffect(() => () => queue.dispose(), [queue])

  // Read after the first paint: the server cannot know what this browser kept.
  useEffect(() => { queueMicrotask(() => setSaved(readSavedReview(store()))) }, [])
  useEffect(() => {
    if (!review || phase.name !== 'review') return
    const timer = setTimeout(() => saveReview(store(), pkg?.name ?? 'Package', review), 400)
    return () => clearTimeout(timer)
  }, [review, phase.name, pkg?.name])

  const running = phase.name === 'working' || phase.name === 'unknown'
  const reviewing = phase.name === 'review'
  useEffect(() => { onOpenChange(running ? 'import' : reviewing ? 'review' : false) }, [onOpenChange, running, reviewing])
  const place = `${phase.name}:${step}`
  const lastPlace = useRef(place)
  useEffect(() => {
    if (lastPlace.current === place) return
    lastPlace.current = place
    if (phase.name !== 'start') heading.current?.focus({ preventScroll: true })
  }, [place, phase.name])
  const pasting = phase.name === 'start' && phase.paste !== undefined
  useEffect(() => { if (pasting) pasteField.current?.focus() }, [pasting])

  // ---- The review ----------------------------------------------------------------------------------------------------------

  const posters = useMemo(() => new Map<string, LoadedPoster>([...(pkg?.posters ?? []), ...added]), [pkg, added])
  const posterStates = useMemo(() => new Map([...posters].map(([key, { name, problem, width, height, bytes }]): [string, PosterState] => [key, { key, name, problem, width, height, bytes: bytes.length }])), [posters])
  const ctx = useMemo(() => review && reviewContext(review, posterStates), [review, posterStates])
  const plans = useMemo(() => (ctx && review ? planShows(ctx, review.matches) : []), [ctx, review])
  const posterFor = useCallback((key: string | null) => { const poster = key ? posters.get(key) : undefined; return poster && !poster.problem ? poster : null }, [posters])
  const change = (next: (state: ReviewState) => ReviewState) => setReview((now) => now && next(now))

  const clear = () => {
    release()
    setPkg(null); setReview(null); setAdded(new Map()); setStep(0); setEditing(null); setEditLive(null)
    prepared.current = null
    setQueue(new SuggestionQueue())
  }
  const startOver = () => { dropSavedReview(store()); setSaved(null); clear(); setPhase({ name: 'start' }) }

  // ---- Opening ----------------------------------------------------------------------------------------------------------------

  const compare = async (manifest: ImportManifest, before?: ReviewState) => {
    setPhase({ name: 'reading', text: 'Comparing the package with Show Tracker…' })
    try {
      const shows = before?.shows ?? manifest.shows
      const response = await fetch('/api/show-import/admin/resolve', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({
          venues: manifest.venues.map(({ ref, name, city }) => ({ ref, name, city })),
          artists: manifest.artists.map(({ ref, name, spotify_id, apple_music_url, soundcloud_url }) => ({ ref, name, spotify_id: spotify_id ?? null, apple_music_url: apple_music_url ?? null, soundcloud_url: soundcloud_url ?? null })),
          groups: (manifest.groups ?? []).map(({ ref, name }) => ({ ref, name })),
          dates: [...new Set(shows.map(({ date }) => date))], presale_dates: [...new Set(shows.flatMap(({ date, presales }) => (presales?.length ? [date] : [])))],
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Could not check the package against Show Tracker.')
      setReview(startReview(manifest, body as ResolveResult, before))
      setPhase({ name: 'review' })
    } catch (error) {
      setPhase({ name: 'resolve-failed', error: failureText(error, 'Could not check the package against Show Tracker.'), manifest, before })
    }
  }
  const take = (opened: OpenedPackage) => {
    setPkg(opened)
    // The package of the unfinished review: its decisions go on, and its posters are back.
    const before = saved && samePackage(saved.state.manifest, opened.manifest) ? saved.state : undefined
    void compare(before?.manifest ?? opened.manifest, before)
  }
  const choose = async (file: File | undefined) => {
    if (!file) return
    clear()
    setPhase({ name: 'reading', text: `Opening ${file.name}…` })
    const opened = await openPackage(file)
    if (opened.ok) take(opened.pkg)
    else setPhase({ name: 'start', file: file.name, issues: opened.issues })
  }
  const readPasted = (text: string) => {
    const opened = openPastedPackage(text)
    if (opened.ok) take(opened.pkg)
    else setPhase({ name: 'start', paste: text, issues: opened.issues })
  }
  const paste = async () => {
    clear()
    setPhase({ name: 'reading', text: 'Reading the clipboard…' })
    let text: string | undefined
    // Safari requires the read to start in the button's own press; a refused prompt leads to the field.
    try { text = await navigator.clipboard?.readText() } catch { /* the field below */ }
    if (text?.trim()) readPasted(text)
    else setPhase({ name: 'start', paste: '', notice: text === undefined ? `The clipboard cannot be read here. ${PASTE_HINT}` : `The clipboard has no text. ${PASTE_HINT}` })
  }
  const goOn = () => {
    if (!saved) return
    setPkg({ name: saved.name, kind: 'json', posters: new Map(), ignored: [] })
    void compare(saved.state.manifest, saved.state)
  }
  /** The posters of the package again, after a reload. */
  const takePosters = async (file: File | undefined) => {
    if (!file) return
    const opened = await openPackage(file)
    if (!opened.ok) return setPhase({ name: 'review', error: opened.issues[0]?.message ?? 'The package could not be read.' })
    setPkg((now) => now && { ...now, posters: opened.pkg.posters })
    setPhase({ name: 'review' })
  }
  const posterInput = useRef<HTMLInputElement>(null)

  // ---- Changes -----------------------------------------------------------------------------------------------------------------

  const addPoster = async (file: File) => {
    if (file.size > IMPORT_LIMITS.posterBytes) return { error: 'Choose an image of 15 MB or less.' }
    const key = `file:${crypto.randomUUID()}`
    const poster = loadPoster(key, file.name, new Uint8Array(await file.arrayBuffer()))
    if (poster.problem) { if (poster.url) URL.revokeObjectURL(poster.url); return { error: poster.problem } }
    setAdded((now) => new Map(now).set(key, poster))
    return { key, url: poster.url }
  }

  // ---- The import --------------------------------------------------------------------------------------------------------------------

  const execute = async () => {
    if (!ctx) return
    const { creates, updates } = chosen(plans)
    const created = createContext(ctx, plans)
    const approved = updates.map((plan) => ({ plan, proposals: plan.proposals.filter(({ key }) => plan.approved.includes(key)) }))
    const keys = [...new Set([...creates.flatMap(({ show }) => (posterFor(show.poster) ? [show.poster!] : [])), ...approved.flatMap(({ proposals }) => proposals.flatMap((proposal) => (proposal.kind === 'poster' ? [proposal.value] : [])))])]
    const hashes = new Map<string, string>()
    const uploads = new Map<string, PosterUpload>()
    try {
      for (const [index, key] of keys.entries()) {
        setPhase({ name: 'working', progress: { stage: 'preparing', done: index, total: keys.length, label: `Preparing poster ${index + 1} of ${keys.length}` } })
        const upload = await preparePosterUpload(posters.get(key)!)
        hashes.set(key, upload.sha256)
        if (!uploads.has(upload.sha256)) uploads.set(upload.sha256, upload)
      }
    } catch (error) {
      return setPhase({ name: 'review', error: failureText(error, 'A poster could not be prepared.') })
    }
    const batch = buildBatch(created, hashes)
    batch.updates = approved.flatMap(({ plan, proposals }) => buildUpdate(ctx, plan.show, plan.target!, proposals, hashes) ?? [])
    batch.artists = plannedEntities(created, creates.map(({ show }) => show), approved.flatMap(({ proposals }) => proposals.flatMap((proposal) => (proposal.kind === 'artist' ? [proposal.entry] : [])))).artists
    if (!batch.shows.length && !batch.updates.length) return setPhase({ name: 'review', error: 'Show Tracker has all of this already. Nothing was changed.' })
    const needed = new Set([...batch.shows, ...batch.updates].flatMap(({ poster }) => (poster ? [poster] : [])))
    prepared.current = { batch, uploads: [...uploads.values()].filter(({ sha256 }) => needed.has(sha256)) }
    operation.current = crypto.randomUUID()
    await send()
  }
  /** The same operation can be sent again safely: it is saved once. */
  const send = async () => {
    const { batch, uploads } = prepared.current!
    setPhase({ name: 'working', progress: { stage: 'starting', done: 0, total: 1, label: 'Starting the import' } })
    const outcome = await runImport(operation.current, batch, uploads, (progress) => setPhase({ name: 'working', progress }))
    if (outcome.outcome === 'completed') finish(outcome.result, outcome.previous)
    else if (outcome.outcome === 'failed') setPhase({ name: 'review', error: `${outcome.error} Nothing was imported.`.replace(/(Nothing was imported\.) Nothing was imported\.$/, '$1') })
    else setPhase({ name: 'unknown', error: outcome.error, checking: false, note: '' })
  }
  const finish = (result: ImportResult, previous: boolean) => {
    dropSavedReview(store())
    setSaved(null)
    const missing = new Map(prepared.current?.batch.shows.flatMap((show) => {
      const open = [!show.poster && 'poster', !show.ticket_url && 'ticket link', !show.lineup.length && 'lineup'].filter(Boolean).join(', ')
      return open ? [[show.import_id, open] as const] : []
    }))
    setPhase({ name: 'done', result, previous, missing })
  }
  const check = async () => {
    if (phase.name !== 'unknown') return
    setPhase({ ...phase, checking: true, note: '' })
    const status = await readImportStatus(operation.current)
    if (status?.status === 'completed' && status.result) finish(status.result, false)
    else setPhase({ ...phase, checking: false, note: status ? 'It is not finished. Check again in a moment, or send it again: the same import is never saved twice.' : 'The status could not be read. Try again.' })
  }

  // ---- Screens ------------------------------------------------------------------------------------------------------------------------

  if (phase.name === 'start') {
    return (
      <div className="transfer-form">
        <input ref={fileInput} type="file" accept=".zip,.json,application/zip,application/json" hidden onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = '' }} />
        {saved && phase.paste === undefined && (
          <Alert tone="info">
            <p className="transfer-strong">Unfinished review</p>
            <p>{saved.name}, {plural(saved.state.shows.length, 'show')}, {new Date(saved.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>
            <div className="transfer-actions import-alert-actions"><Button size="sm" onClick={goOn}>Continue</Button><Button variant="ghost" size="sm" onClick={startOver}>Discard</Button></div>
          </Alert>
        )}
        <div className="transfer-pair">
          <div className="transfer-form">
            <FileDrop label="Drop the package here" onFiles={(files) => { if (files.length > 1) { clear(); setPhase({ name: 'start', file: `${files.length} files`, issues: [{ path: '', message: 'Drop one package at a time.' }] }) } else void choose(files[0]) }}>
              <h2 ref={heading} tabIndex={-1} className="transfer-title">Import a show package</h2>
              <p className="transfer-muted">Drop a ZIP or JSON file here, up to {IMPORT_LIMITS.shows} shows</p>
              <div className="transfer-actions">
                <Button onClick={() => fileInput.current?.click()}><FileUp aria-hidden="true" />Choose file</Button>
                <Button variant="outline" onClick={() => void paste()}><ClipboardPaste aria-hidden="true" />Paste JSON</Button>
              </div>
            </FileDrop>
            {phase.paste !== undefined ? (
              <form className="import-paste" onSubmit={(event) => { event.preventDefault(); readPasted(phase.paste!) }}>
                <Field label="Package as JSON" description={phase.notice ?? PASTE_HINT}>
                  <Textarea ref={pasteField} value={phase.paste} rows={6} autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false} aria-invalid={phase.issues ? true : undefined}
                    onChange={(event) => setPhase({ ...phase, paste: event.target.value })} />
                </Field>
                {phase.issues && <PackageIssues title="This cannot be imported yet." issues={phase.issues} />}
                <div className="transfer-actions"><Button type="submit" disabled={!phase.paste.trim()}>Review</Button><Button type="button" variant="ghost" onClick={() => setPhase({ name: 'start' })}>Cancel</Button></div>
              </form>
            ) : phase.issues && <PackageIssues title={`${phase.file} cannot be imported.`} issues={phase.issues} />}
          </div>
          <PreparePackage />
        </div>
      </div>
    )
  }
  if (phase.name === 'reading') return <p className="transfer-wait" role="status"><Spinner />{phase.text}</p>
  if (phase.name === 'resolve-failed') return <ErrorState title="The package could not be checked" description={phase.error} onRetry={() => void compare(phase.manifest, phase.before)} />
  if (phase.name === 'working') {
    const { progress } = phase
    return (
      <div className="transfer-form" aria-busy="true">
        <h2 ref={heading} tabIndex={-1} className="transfer-title">Importing</h2>
        <p className="transfer-muted" role="status">{progress.label}…</p>
        <ProgressBar value={progress.stage === 'creating' ? 1 : progress.done} max={progress.stage === 'creating' ? 1 : Math.max(1, progress.total)} label={progress.label} />
        <p className="transfer-muted">Keep this page open.</p>
      </div>
    )
  }
  if (phase.name === 'unknown') {
    return (
      <div className="transfer-form">
        <Alert tone="warning"><h2 ref={heading} tabIndex={-1} className="transfer-strong">The result is not known yet</h2><p>{phase.error}</p>{phase.note && <p role="status">{phase.note}</p>}</Alert>
        <div className="transfer-actions"><Button loading={phase.checking} onClick={() => void check()}>Check</Button><Button variant="outline" disabled={phase.checking} onClick={() => void send()}>Send again</Button></div>
      </div>
    )
  }
  if (phase.name === 'done') {
    const { result, missing } = phase
    const { shows, updated = 0 } = result.counts
    const incomplete = result.shows.filter((show) => !show.updated && missing.has(show.import_id))
    const complete = result.shows.filter((show) => !incomplete.includes(show))
    return (
      <div className="transfer-form">
        <h2 ref={heading} tabIndex={-1} className="transfer-title">{phase.previous ? 'This import was saved before' : [shows > 0 && `${plural(shows, 'show')} added`, updated > 0 && `${plural(updated, 'show')} updated`].filter(Boolean).join(', ')}</h2>
        {incomplete.length > 0 && (
          <div>
            <p className="transfer-muted">Still missing something:</p>
            <ul className="import-rows">
              {incomplete.map((show) => (
                <li key={show.id} className="import-row" data-plain="">
                  <div className="import-row-text"><Link href={showPath(show)}><strong>{show.title}</strong></Link><small>No {missing.get(show.import_id)!.replace(/, ([^,]*)$/, ' or $1')}</small></div>
                  <Button variant="outline" size="sm" aria-label={`Edit ${show.title}`} onClick={() => setEditLive(show.id)}>Edit</Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {complete.length > 0 && (
          <ul className="import-rows">
            {complete.map((show) => <li key={show.id} className="import-row" data-plain=""><div className="import-row-text"><Link href={showPath(show)}><strong>{show.title}</strong></Link><small>{show.updated ? 'Updated' : 'Added'}</small></div></li>)}
          </ul>
        )}
        <div className="transfer-actions"><Button onClick={startOver}>Import another package</Button></div>
        {editLive && <EditImportedShow key={editLive} showId={editLive} onClose={() => setEditLive(null)} />}
      </div>
    )
  }

  if (!ctx || !review) return null
  const { creates, updates, open } = chosen(plans)
  const undecided = openEntities(review).length
  const total = creates.length + updates.length
  const { manifest } = review
  const lostPosters = plans.filter(({ show }) => show.poster && !show.poster.startsWith('file:') && !posters.has(show.poster)).length
  const current = editing ? plans.find(({ show }) => show.import_id === editing.id) : undefined
  const closeEditor = () => setEditing(null)
  const openPlan = (plan: Plan) => setEditing({ id: plan.show.import_id, as: plan.do === 'update' ? 'update' : 'show' })
  return (
    <div className="transfer-review">
      <header className="transfer-head">
        <div>
          <h2 className="transfer-title">{pkg?.name ?? 'Package'}</h2>
          <p className="transfer-muted">{plural(plans.length, 'show')}, {plural(manifest.artists.length, 'artist')}, {plural(manifest.venues.length, 'venue')}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setStartingOver(true)}>Start over</Button>
      </header>
      {phase.error && <Alert tone="danger"><p>{phase.error}</p><Button variant="outline" size="sm" className="mt-2" onClick={() => void compare(manifest, review)}>Compare again</Button></Alert>}
      {lostPosters > 0 && (
        <Alert tone="info">
          <p>{lostPosters === 1 ? 'The poster of one show is' : `The posters of ${lostPosters} shows are`} not here. {pkg?.kind === 'zip' ? 'The package names files it does not hold.' : 'Choose the ZIP file to add them, or go on without.'}</p>
          <input ref={posterInput} type="file" accept=".zip,application/zip" hidden onChange={(event) => { void takePosters(event.target.files?.[0]); event.target.value = '' }} />
          {pkg?.kind !== 'zip' && <Button variant="outline" size="sm" className="mt-2" onClick={() => posterInput.current?.click()}>Choose file</Button>}
        </Alert>
      )}
      <nav className="import-steps" aria-label="Steps">
        {STEPS.map((name, index) => (
          <button key={name} type="button" aria-current={step === index ? 'step' : undefined} onClick={() => setStep(index)}>
            {name}{index === 0 && undecided > 0 ? ` (${undecided})` : index === 1 ? ` (${plans.length})` : ''}
          </button>
        ))}
      </nav>
      <h3 ref={heading} tabIndex={-1} className="sr-only">{STEPS[step]}</h3>
      {step === 0 && <PackageEntities state={review} ctx={ctx} queue={queue} onChange={change} />}
      {step === 1 && <PackageShows ctx={ctx} plans={plans} posterFor={posterFor} onReview={openPlan} onSelect={(ids, selected) => change((now) => ids.reduce((state, id) => changeShow(state, id, { selected }), now))} />}
      {step === 2 && (
        <PackageSummary ctx={ctx} plans={plans} details={review.details} onDetail={(key, yes) => change((now) => ({ ...now, details: new Map(now.details).set(key, yes) }))}
          onPresale={(show, at, patch) => change((now) => changeShow(now, show.import_id, { presales: show.presales.map((presale, index) => (index === at ? { ...presale, ...patch } : presale)) }))} />
      )}
      <div className="transfer-bar" data-sticky="">
        {step === 2 && <p className="transfer-muted">Saved together, or not at all</p>}
        {step === 0 && <Button onClick={() => setStep(1)}>{undecided ? `Continue, ${undecided} still to decide` : 'Continue to the shows'}</Button>}
        {step === 1 && <Button onClick={() => setStep(2)}>{open ? `Continue without ${plural(open, 'unfinished show')}` : 'Continue to the summary'}</Button>}
        {step === 2 && <Button disabled={total === 0} onClick={() => void execute()}>{total ? `Import ${plural(total, 'show')}` : 'No show is ready'}</Button>}
      </div>

      {current && editing?.as === 'show' && (
        <PackageShowEditor key={current.show.import_id} state={review} ctx={ctx} show={current.show} queue={queue} posterFor={posterFor} onAddPoster={addPoster} onClose={closeEditor}
          onSave={(next) => { setReview({ ...next, matches: new Map([...next.matches].filter(([id, answer]) => id !== current.show.import_id || answer === null)) }); closeEditor() }}
          onUpdateInstead={(next, targetId) => { setReview(next); setEditing({ id: current.show.import_id, as: 'update', targetId }) }} />
      )}
      {current && editing?.as === 'update' && (
        <UpdateShowDialog key={current.show.import_id} show={current.show} ctx={ctx} plan={current.do === 'update' ? current : null} start={editing.targetId} poster={posterFor(current.show.poster)} onClose={closeEditor}
          onEditPackage={() => setEditing({ id: current.show.import_id, as: 'show' })}
          onSave={(choice) => { change((now) => ({ ...now, matches: new Map(now.matches).set(current.show.import_id, choice) })); closeEditor() }} />
      )}
      <ConfirmDialog open={startingOver} onOpenChange={setStartingOver} title="Start over?" description="The package and everything you decided for it are dropped. Nothing has been imported."
        cancelLabel="Keep reviewing" confirmLabel="Start over" tone="destructive" onConfirm={() => { setStartingOver(false); startOver() }} />
    </div>
  )
}
