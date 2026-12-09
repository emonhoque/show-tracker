'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, CheckCircle2, FileUp, RotateCcw } from 'lucide-react'
import { AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FigureGroup } from '@/components/ui/figure-group'
import { CheckboxField } from '@/components/ui/form'
import { ProgressBar } from '@/components/ui/progress'
import { ErrorState } from '@/components/ui/state-panel'
import { IMPORT_LIMITS, type ContractIssue, type ImportManifest } from '@/lib/show-import/contract'
import {
  closePackage, loadPoster, openPackage, preparePosterUpload, readImportStatus, runImport,
  type ImportProgress, type ImportResult, type LoadedPoster, type OpenedPackage, type PosterUpload,
} from '@/lib/show-import/client'
import {
  assessShow, buildBatch, canonicalEntity, effectiveVenue, entityKey, initialEntityState, showDraftsFrom, summarize,
  type EntityKind, type EntityState, type ImportBatch, type PosterState, type Resolution, type ResolveResult, type ReviewContext, type ShowAssessment, type ShowDraft,
} from '@/lib/show-import/review'
import { showPath } from '@/lib/show-share'
import { EntityResolution } from './EntityResolution'
import { ImportFormat } from './ImportFormat'
import { ShowEditor } from './ShowEditor'
import { ShowList, formatImportDate, formatImportTime, matchesFilter, type ShowFilter } from './ShowList'
import './show-import.css'

type PreparedImport = { batch: ImportBatch; uploads: PosterUpload[] }

type Phase =
  | { name: 'start' }
  | { name: 'opening' }
  | { name: 'invalid'; file: string; issues: ContractIssue[] }
  | { name: 'resolving' }
  | { name: 'resolve-failed'; error: string }
  | { name: 'review' }
  | { name: 'preparing'; progress: ImportProgress }
  | { name: 'confirm'; prepared: PreparedImport | null }
  | { name: 'importing'; progress: ImportProgress }
  | { name: 'done'; result: ImportResult; previous: boolean }
  | { name: 'failed'; error: string; prepared: PreparedImport | null }
  | { name: 'unknown'; error: string; checking: boolean; note: string; prepared: PreparedImport }

export default function BulkImportAdmin() {
  return (
    <AdminWorkspaceLayout section="bulk-import" title="Bulk Import" description="Create many shows at once from a prepared package. Nothing is created until you approve the final summary.">
      <BulkImport />
    </AdminWorkspaceLayout>
  )
}

function newOperationId(): string {
  return crypto.randomUUID()
}

function BulkImport() {
  const [phase, setPhase] = useState<Phase>({ name: 'start' })
  const [pkg, setPkg] = useState<OpenedPackage | null>(null)
  const [manifest, setManifest] = useState<ImportManifest | null>(null)
  const [resolved, setResolved] = useState<ResolveResult | null>(null)
  const [entities, setEntities] = useState<Map<string, EntityState>>(new Map())
  const [shows, setShows] = useState<ShowDraft[]>([])
  const [added, setAdded] = useState<Map<string, LoadedPoster>>(new Map())
  const [filter, setFilter] = useState<ShowFilter>('all')
  const [editing, setEditing] = useState<string | null>(null)
  const [approved, setApproved] = useState(false)
  const operation = useRef<string>('')
  const fileInput = useRef<HTMLInputElement>(null)
  const stepHeading = useRef<HTMLHeadingElement>(null)
  const editorOpener = useRef<HTMLButtonElement | null>(null)
  const pkgRef = useRef<{ pkg: OpenedPackage | null; added: Map<string, LoadedPoster> }>({ pkg: null, added: new Map() })
  useEffect(() => { pkgRef.current = { pkg, added } }, [pkg, added])
  useEffect(() => () => closePackage(pkgRef.current.pkg, pkgRef.current.added.values()), [])

  const busy = phase.name === 'preparing' || phase.name === 'importing'
  useEffect(() => { stepHeading.current?.focus() }, [phase.name])
  const dirty = Boolean(manifest) && phase.name !== 'done'
  useEffect(() => {
    if (!busy && !dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy, dirty])

  // ---- The review model ---------------------------------------------------------------------------------------------

  const allPosters = useMemo(() => new Map<string, LoadedPoster>([...(pkg?.posters ?? []), ...added]), [pkg, added])
  const posterStates = useMemo(() => posterStatesOf(allPosters), [allPosters])

  const ctx: ReviewContext | null = useMemo(() => manifest && resolved
    ? { manifest, resolved, entities, posters: posterStates, shows } : null, [manifest, resolved, entities, posterStates, shows])

  const assessments = useMemo(() => {
    const map = new Map<string, ShowAssessment>()
    if (ctx) for (const show of ctx.shows) map.set(show.import_id, assessShow(ctx, show))
    return map
  }, [ctx])
  const summary = useMemo(() => ctx ? summarize(ctx, assessments) : null, [ctx, assessments])

  const posterFor = useCallback((key: string | null) => {
    if (!key) return null
    const poster = allPosters.get(key)
    return poster && !poster.problem ? poster : null
  }, [allPosters])

  const venueLabel = useCallback((ref: string) => {
    if (!ctx) return ref
    const venue = effectiveVenue(ctx, ref)
    const entity = canonicalEntity(ctx.entities, 'venue', ref)
    const suffix = !entity ? ' (needs a decision)' : entity.resolution?.mode === 'existing' ? '' : ' (new)'
    return `${venue.name}, ${venue.city}${suffix}`
  }, [ctx])

  const artistLabel = useCallback((ref: string) => manifest?.artists.find((a) => a.ref === ref)?.name ?? ref, [manifest])

  // ---- Opening -------------------------------------------------------------------------------------------------------

  const reset = () => {
    closePackage(pkg, added.values())
    setPkg(null); setManifest(null); setResolved(null); setEntities(new Map()); setShows([]); setAdded(new Map())
    setFilter('all'); setEditing(null); setApproved(false)
    operation.current = ''
    setPhase({ name: 'start' })
  }

  const resolve = async (current: ImportManifest, posterSource: ReadonlyMap<string, LoadedPoster>) => {
    setPhase({ name: 'resolving' })
    try {
      const response = await fetch('/api/show-import/admin/resolve', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({
          venues: current.venues.map((v) => ({ ref: v.ref, name: v.name, city: v.city })),
          artists: current.artists.map((a) => ({ ref: a.ref, name: a.name, spotify_id: a.spotify_id ?? null })),
          groups: (current.groups ?? []).map((g) => ({ ref: g.ref, name: g.name })),
          dates: [...new Set(current.shows.map((s) => s.date))],
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Could not check the package against Show Tracker.')
      const result = body as ResolveResult
      const states = new Map<string, EntityState>()
      for (const v of current.venues) states.set(entityKey('venue', v.ref), initialEntityState(current, 'venue', v.ref, result))
      for (const a of current.artists) states.set(entityKey('artist', a.ref), initialEntityState(current, 'artist', a.ref, result))
      for (const g of current.groups ?? []) states.set(entityKey('group', g.ref), initialEntityState(current, 'group', g.ref, result))
      setResolved(result)
      setEntities(states)
      // Shows that are ready as soon as they are checked start selected; everything else waits for the administrator.
      const drafts = showDraftsFrom(current)
      const first: ReviewContext = { manifest: current, resolved: result, entities: states, posters: posterStatesOf(posterSource), shows: drafts }
      setShows(drafts.map((draft) => ({ ...draft, selected: assessShow(first, draft).status === 'ready' })))
      operation.current = newOperationId()
      setPhase({ name: 'review' })
    } catch (error) {
      setPhase({ name: 'resolve-failed', error: error instanceof Error ? error.message : 'Could not check the package against Show Tracker.' })
    }
  }

  const choose = async (file: File | undefined) => {
    if (!file) return
    closePackage(pkg, added.values())
    setPkg(null); setAdded(new Map()); setManifest(null); setResolved(null)
    setPhase({ name: 'opening' })
    const opened = await openPackage(file)
    if (!opened.ok) { setPhase({ name: 'invalid', file: file.name, issues: opened.issues }); return }
    setPkg(opened.pkg)
    setManifest(opened.pkg.manifest)
    await resolve(opened.pkg.manifest, opened.pkg.posters)
  }

  // ---- Review actions ------------------------------------------------------------------------------------------------

  const setResolution = (kind: EntityKind, ref: string, resolution: Resolution | null) => {
    setEntities((current) => {
      const next = new Map(current)
      const state = next.get(entityKey(kind, ref))
      if (state) next.set(entityKey(kind, ref), { ...state, resolution })
      return next
    })
  }

  const pick: Parameters<typeof EntityResolution>[0]['onPick'] = (kind, ref, record) => {
    setResolved((current) => {
      if (!current) return current
      const next: ResolveResult = { ...current, venues: { ...current.venues }, artists: { ...current.artists }, groups: { ...current.groups } }
      if (kind === 'venue') next.venues[ref] = [...(next.venues[ref] ?? []).filter((c) => c.id !== record.id), record as never]
      else if (kind === 'group') next.groups[ref] = [...(next.groups[ref] ?? []).filter((c) => c.id !== record.id), record as never]
      else {
        const entry = next.artists[ref] ?? { candidates: [], spotify: null }
        next.artists[ref] = { ...entry, candidates: [...entry.candidates.filter((c) => c.id !== record.id), record as never] }
      }
      return next
    })
    setResolution(kind, ref, { mode: 'existing', id: record.id })
  }

  const acceptSuggestions = () => {
    setEntities((current) => new Map([...current].map(([key, state]) =>
      [key, !state.resolution && state.suggestion ? { ...state, resolution: state.suggestion } : state])))
  }

  const addArtist = (name: string): string => {
    let n = 1
    while (manifest!.artists.some((a) => a.ref === `added-${n}`)) n++
    const ref = `added-${n}`
    const next = { ...manifest!, artists: [...manifest!.artists, { ref, name }] }
    setManifest(next)
    setEntities((current) => new Map(current).set(entityKey('artist', ref), initialEntityState(next, 'artist', ref, resolved!)))
    return ref
  }

  const addPoster = async (file: File): Promise<{ key: string } | { error: string }> => {
    if (file.size > IMPORT_LIMITS.posterBytes) return { error: 'Choose an image of 15 MB or less.' }
    let n = 1
    while (added.has(`file:${n}`)) n++
    const poster = loadPoster(`file:${n}`, file.name, new Uint8Array(await file.arrayBuffer()))
    if (poster.problem) { if (poster.url) URL.revokeObjectURL(poster.url); return { error: poster.problem } }
    setAdded((current) => new Map(current).set(poster.key, poster))
    return { key: poster.key }
  }

  const assessDraft = (draft: ShowDraft) => {
    const others = shows.map((show) => show.import_id === draft.import_id ? draft : show)
    return assessShow({ ...ctx!, shows: others }, draft)
  }

  const counts = useMemo(() => {
    const keys: ShowFilter[] = ['all', 'ready', 'review', 'invalid', 'duplicates', 'poster']
    return Object.fromEntries(keys.map((key) => [key, shows.filter((show) =>
      matchesFilter(key, assessments.get(show.import_id), Boolean(posterFor(show.poster)))).length])) as Record<ShowFilter, number>
  }, [shows, assessments, posterFor])

  // ---- Import --------------------------------------------------------------------------------------------------------

  const prepareSummary = async () => {
    if (!ctx || !summary) return
    setApproved(false)
    if (summary.unresolvedSelected > 0) {
      setPhase({ name: 'confirm', prepared: null })
      return
    }
    const hashes = new Map<string, string>()
    const uploads = new Map<string, PosterUpload>()
    try {
      const keys = summary.posters
      for (const [index, key] of keys.entries()) {
        setPhase({ name: 'preparing', progress: { stage: 'preparing', done: index, total: keys.length, label: `Preparing poster ${index + 1} of ${keys.length}` } })
        const upload = await preparePosterUpload(allPosters.get(key)!)
        hashes.set(key, upload.sha256)
        if (!uploads.has(upload.sha256)) uploads.set(upload.sha256, upload)
      }
    } catch (error) {
      setPhase({ name: 'failed', error: error instanceof Error ? error.message : 'A poster could not be prepared.', prepared: null })
      return
    }
    setPhase({ name: 'confirm', prepared: { batch: buildBatch(ctx, hashes), uploads: [...uploads.values()] } })
  }

  const execute = async () => {
    if (phase.name !== 'confirm' || !phase.prepared || !approved) return
    const prepared = phase.prepared
    const outcome = await runImport(operation.current, prepared.batch, prepared.uploads, (progress) => setPhase({ name: 'importing', progress }))
    if (outcome.outcome === 'completed') setPhase({ name: 'done', result: outcome.result, previous: outcome.previous })
    else if (outcome.outcome === 'failed') setPhase({ name: 'failed', error: outcome.error, prepared })
    else setPhase({ name: 'unknown', error: outcome.error, checking: false, note: '', prepared })
  }

  const checkStatus = async () => {
    if (phase.name !== 'unknown') return
    setPhase({ ...phase, checking: true, note: '' })
    const status = await readImportStatus(operation.current)
    if (status?.status === 'completed' && status.result) setPhase({ name: 'done', result: status.result, previous: false })
    else setPhase({ ...phase, checking: false, note: status
      ? 'The import has not completed. If it was started a moment ago, check again shortly. Trying again is safe: it cannot create the same shows twice.'
      : 'The status could not be read. Check your connection and try again.' })
  }

  // ---- Rendering -----------------------------------------------------------------------------------------------------

  const picker = (
    <input ref={fileInput} type="file" accept=".zip,.json,application/zip,application/json" hidden
      onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = '' }} />
  )

  if (phase.name === 'start' || phase.name === 'opening' || phase.name === 'invalid' || phase.name === 'resolving' || phase.name === 'resolve-failed') {
    return (
      <div className="import-flow">
        {picker}
        <section className="import-start" aria-labelledby="import-start-heading">
          <h2 id="import-start-heading" className="import-section-title">Choose a package</h2>
          <p className="import-muted">
            Choose a .zip package or a shows.json file. It is opened and checked in this browser; nothing is uploaded or
            saved until you approve the final summary.
          </p>
          <div className="import-actions">
            <Button onClick={() => fileInput.current?.click()} loading={phase.name === 'opening' || phase.name === 'resolving'}>
              <FileUp aria-hidden="true" />{phase.name === 'invalid' || phase.name === 'resolve-failed' ? 'Choose another file' : 'Choose a package'}
            </Button>
          </div>
          <p className="import-muted" role="status">
            {phase.name === 'opening' ? 'Opening and checking the package…' : phase.name === 'resolving' ? 'Comparing the package with Show Tracker…' : ''}
          </p>
          {phase.name === 'invalid' && (
            <Alert tone="danger" className="import-invalid">
              <p className="import-strong">{phase.file} cannot be imported. Nothing was created.</p>
              <ul className="import-issue-list">
                {phase.issues.map((issue, index) => <li key={index}>{issue.path ? <code>{issue.path}</code> : null}{issue.path ? ': ' : ''}{issue.message}</li>)}
              </ul>
            </Alert>
          )}
          {phase.name === 'resolve-failed' && (
            <ErrorState title="The package could not be checked" description={phase.error} onRetry={() => manifest && void resolve(manifest, allPosters)} />
          )}
        </section>
        <ImportFormat />
      </div>
    )
  }

  if (!ctx || !summary || !manifest || !resolved) return null

  if (phase.name === 'done') {
    const { result } = phase
    return (
      <div className="import-flow">
        <Alert tone="success">
          <p className="import-strong">
            {phase.previous ? 'These shows were already imported.' : `Imported ${result.counts.shows} show${result.counts.shows === 1 ? '' : 's'}.`}
          </p>
          <p>
            {phase.previous
              ? 'The same import had already completed, so nothing was created again.'
              : `Created ${result.counts.venues} venue${result.counts.venues === 1 ? '' : 's'}, ${result.counts.artists} artist${result.counts.artists === 1 ? '' : 's'} and ${result.counts.groups} group${result.counts.groups === 1 ? '' : 's'}, and stored ${result.counts.posters} poster${result.counts.posters === 1 ? '' : 's'}.`}
          </p>
        </Alert>
        <ul className="import-result-list">
          {result.shows.map((show) => (
            <li key={show.id}>
              <CheckCircle2 aria-hidden="true" className="import-result-icon" />
              <Link href={showPath({ id: show.id, slug: show.slug })} className="import-link">{show.title}</Link>
              <span className="import-muted">{new Date(show.date_time).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' })}{show.poster ? '' : ' · no poster'}</span>
            </li>
          ))}
        </ul>
        <div className="import-actions">
          <Button onClick={reset}><RotateCcw aria-hidden="true" />Import another package</Button>
          <Button variant="outline" asChild><Link href="/my-profile/settings/admin/audit">Open the audit log</Link></Button>
        </div>
      </div>
    )
  }

  if (phase.name === 'preparing' || phase.name === 'importing') {
    const { progress } = phase
    return (
      <div className="import-flow" aria-busy="true">
        <section className="import-progress" aria-labelledby="import-progress-heading">
          <h2 id="import-progress-heading" className="import-section-title" ref={stepHeading} tabIndex={-1}>
            {phase.name === 'preparing' ? 'Preparing the final summary' : `Importing ${summary.selected} show${summary.selected === 1 ? '' : 's'}`}
          </h2>
          <p className="import-muted" role="status">{progress.label}…</p>
          <ProgressBar value={progress.stage === 'creating' ? 1 : progress.done} max={progress.stage === 'creating' ? 1 : Math.max(1, progress.total)} label={progress.label} />
          {phase.name === 'importing' && <p className="import-muted">Keep this page open. Shows are created all together at the end: if anything fails, none are created.</p>}
        </section>
      </div>
    )
  }

  if (phase.name === 'failed' || phase.name === 'unknown') {
    return (
      <div className="import-flow">
        {phase.name === 'failed' ? (
          <Alert tone="danger">
            <p className="import-strong">The import did not complete.</p>
            <p>{phase.error}</p>
            <p>No shows were created. Your review is kept: correct the problem and try again.</p>
          </Alert>
        ) : (
          <Alert tone="warning">
            <p className="import-strong">The result of the import is not known yet.</p>
            <p>{phase.error} The shows may or may not have been created. Check the status before doing anything else.</p>
            {phase.note && <p role="status">{phase.note}</p>}
          </Alert>
        )}
        <div className="import-actions">
          {phase.name === 'unknown' && <Button onClick={checkStatus} loading={phase.checking}>Check the status</Button>}
          <Button variant={phase.name === 'unknown' ? 'outline' : 'default'} onClick={() => {
            if (phase.prepared) {
              setApproved(false)
              setPhase({ name: 'confirm', prepared: phase.prepared })
            } else void prepareSummary()
          }}>Try again</Button>
          <Button variant="outline" onClick={() => { setApproved(false); setPhase({ name: 'review' }) }}><ArrowLeft aria-hidden="true" />Back to the review</Button>
        </div>
      </div>
    )
  }

  if (phase.name === 'confirm') {
    const selected = shows.filter((show) => show.selected)
    const withoutPoster = selected.filter((show) => !posterFor(show.poster)).length
    const { prepared } = phase
    const posterUse = new Map<string, number>()
    for (const show of prepared?.batch.shows ?? []) {
      if (show.poster) posterUse.set(show.poster, (posterUse.get(show.poster) ?? 0) + 1)
    }
    const shared = [...posterUse.values()].filter((uses) => uses > 1).length
    const canImport = prepared !== null && summary.selected > 0 && summary.unresolvedSelected === 0
    return (
      <div className="import-flow">
        <section className="import-confirm" aria-labelledby="import-confirm-heading">
          <h2 id="import-confirm-heading" className="import-section-title" ref={stepHeading} tabIndex={-1}>Final summary</h2>
          <FigureGroup figures={[
            { label: 'Shows to create', value: summary.selected },
            { label: 'Skipped', value: summary.skipped },
            { label: 'New venues', value: summary.newVenues.length },
            { label: 'New artists', value: summary.newArtists.length },
            { label: 'New groups', value: summary.newGroups.length },
            ...(prepared ? [{ label: 'Posters', value: prepared.uploads.length }] : []),
          ]} />
          {summary.newVenues.length > 0 && <NameList title="New venues" names={summary.newVenues} />}
          {summary.newArtists.length > 0 && <NameList title="New artists (not tracked)" names={summary.newArtists} />}
          {summary.newGroups.length > 0 && <NameList title="New groups" names={summary.newGroups} />}
          {shared > 0 && <p className="import-muted">{shared} poster{shared === 1 ? ' is' : 's are'} shared by more than one show and stored once.</p>}
          {withoutPoster > 0 && <p className="import-muted">{withoutPoster} show{withoutPoster === 1 ? '' : 's'} will be imported without a poster.</p>}
          <ul className="import-confirm-list">
            {selected.map((show) => (
              <li key={show.import_id}>
                <span className="import-show-title">{show.title}</span>
                <span className="import-muted">{formatImportDate(show.date)} · {formatImportTime(show.time)} · {venueLabel(show.venue)}</span>
              </li>
            ))}
          </ul>
          <p className="import-muted">
            Shows are created as if you added each one. No one is marked as going or attended, no achievements are awarded
            and no Discord announcements are sent. The import is recorded once in the audit log.
          </p>
          {!canImport && <Alert tone="warning">{summary.selected === 0 ? 'Select at least one show.' : `${summary.unresolvedSelected} selected show${summary.unresolvedSelected === 1 ? ' still needs' : 's still need'} attention. Fix or deselect ${summary.unresolvedSelected === 1 ? 'it' : 'them'} first.`}</Alert>}
          <CheckboxField
            label={`Create these ${summary.selected} show${summary.selected === 1 ? '' : 's'}`}
            description="I have reviewed the shows, venues, artists, groups and posters above."
            checked={approved}
            disabled={!canImport}
            onChange={(event) => setApproved(event.target.checked)}
          />
          <div className="import-actions">
            <Button onClick={execute} disabled={!approved || !canImport}>Import {summary.selected} show{summary.selected === 1 ? '' : 's'}</Button>
            <Button variant="outline" onClick={() => { setApproved(false); setPhase({ name: 'review' }) }}><ArrowLeft aria-hidden="true" />Back to the review</Button>
          </div>
        </section>
      </div>
    )
  }

  // phase.name === 'review'
  const editingShow = editing ? shows.find((show) => show.import_id === editing) ?? null : null
  return (
    <div className="import-flow">
      <section className="import-overview" aria-labelledby="import-overview-heading">
        <div className="import-section-head">
          <h2 id="import-overview-heading" className="import-section-title" ref={stepHeading} tabIndex={-1}>{pkg?.name ?? 'Package'}</h2>
          <div className="import-actions">
            <Badge variant="outline">{pkg?.kind === 'zip' ? 'ZIP package' : 'JSON manifest'}</Badge>
            {manifest.source && <span className="import-muted">From {manifest.source}</span>}
          </div>
        </div>
        <FigureGroup figures={[
          { label: 'Shows', value: summary.total },
          { label: 'Ready', value: summary.ready },
          { label: 'Needs review', value: summary.review },
          { label: 'Invalid', value: summary.invalid + summary.blocked },
          { label: 'Possible duplicates', value: summary.possibleDuplicates },
          { label: 'Missing poster', value: summary.missingPoster },
        ]} />
        {(pkg?.ignored.length ?? 0) > 0 && <p className="import-muted">Ignored system files: {pkg!.ignored.join(', ')}</p>}
        {summary.unreferencedPosters.length > 0 && <p className="import-muted">Posters no show uses (not imported): {summary.unreferencedPosters.join(', ')}</p>}
        <div className="import-actions">
          <Button onClick={prepareSummary} disabled={summary.selected === 0}>
            Continue to the summary ({summary.selected})
          </Button>
          <Button variant="ghost" onClick={reset}>Start over</Button>
        </div>
      </section>
      <EntityResolution manifest={manifest} resolved={resolved} entities={entities} onResolve={setResolution} onPick={pick} onAcceptSuggestions={acceptSuggestions} />
      <ShowList
        shows={shows}
        assessments={assessments}
        posterFor={(show) => posterFor(show.poster)}
        venueFor={(show) => venueLabel(show.venue)}
        filter={filter}
        onFilter={setFilter}
        counts={counts}
        onToggle={(importId, selected) => setShows((current) => current.map((show) => show.import_id === importId ? { ...show, selected } : show))}
        onSelectReady={() => setShows((current) => current.map((show) => assessments.get(show.import_id)?.status === 'ready' ? { ...show, selected: true } : show))}
        onClearSelection={() => setShows((current) => current.map((show) => ({ ...show, selected: false })))}
        onEdit={(id, opener) => { editorOpener.current = opener; setEditing(id) }}
      />
      {editingShow && (
        <ShowEditor
          key={editingShow.import_id}
          show={editingShow}
          manifest={manifest}
          assess={assessDraft}
          venueLabel={venueLabel}
          artistLabel={artistLabel}
          posterFor={posterFor}
          onAddPoster={addPoster}
          onAddArtist={addArtist}
          onSave={(draft) => { setShows((current) => current.map((show) => show.import_id === draft.import_id ? draft : show)); setEditing(null) }}
          onClose={() => setEditing(null)}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            const opener = editorOpener.current
            const target = opener?.isConnected ? opener : document.getElementById('import-shows-heading')
            target?.focus()
          }}
        />
      )}
    </div>
  )
}

function posterStatesOf(posters: ReadonlyMap<string, LoadedPoster>): Map<string, PosterState> {
  return new Map([...posters].map(([key, poster]) => [key, {
    key, name: poster.name, problem: poster.problem, width: poster.width, height: poster.height, bytes: poster.bytes.length,
  }]))
}

function NameList({ title, names }: { title: string; names: string[] }) {
  return (
    <div className="import-names">
      <h3 className="import-subtitle">{title}</h3>
      <p className="import-muted">{names.join(', ')}</p>
    </div>
  )
}
