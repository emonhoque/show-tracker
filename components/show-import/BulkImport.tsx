'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { failureText } from '@/lib/failure-text'
import { approvedEnrichment, buildUpdate, describeEnrichment, type EnrichmentChoice } from '@/lib/show-import/enrichment'
import { EnrichmentEditor } from './EnrichmentEditor'
import Link from '@/components/PressLink'
import { ArrowLeft, CheckCircle2, ClipboardPaste, FileUp, RotateCcw } from 'lucide-react'
import { AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { FigureGroup } from '@/components/ui/figure-group'
import { CheckboxField, Field } from '@/components/ui/form'
import { Textarea } from '@/components/ui/input'
import { ProgressBar } from '@/components/ui/progress'
import { ErrorState } from '@/components/ui/state-panel'
import { IMPORT_LIMITS, type ContractIssue, type ImportManifest } from '@/lib/show-import/contract'
import {
  closePackage, loadPoster, openPackage, openPastedPackage, preparePosterUpload, readImportStatus, runImport,
  type ImportProgress, type ImportResult, type LoadedPoster, type OpenedPackage, type PosterUpload,
} from '@/lib/show-import/client'
import {
  assessShow, atVenueClock, buildBatch, canonicalEntity, changeDraft, effectiveVenue, entityKey, initialEntityState, plannedEntities, showDraftsFrom, summarize,
  type EntityKind, type EntityState, type ImportBatch, type PosterState, type Resolution, type ResolveResult, type ReviewContext, type ShowAssessment, type ShowDraft,
} from '@/lib/show-import/review'
import { useUnsavedGuard } from '@/lib/hooks/use-unsaved-guard'
import { showPath } from '@/lib/show-share'
import { SuggestionQueue } from '@/lib/spotify-suggestions'
import { EntityResolution } from './EntityResolution'
import { ImportFormat } from './ImportFormat'
import { ShowEditor } from './ShowEditor'
import { ShowList, formatImportDate, matchesFilter, type ShowFilter } from './ShowList'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import './show-import.css'

type PreparedImport = { batch: ImportBatch; uploads: PosterUpload[] }

type Phase =
  | { name: 'start' }
  | { name: 'reading-clipboard' }
  | { name: 'paste'; notice?: string; issues?: ContractIssue[] }
  | { name: 'opening' }
  | { name: 'invalid'; file: string; issues: ContractIssue[] }
  | { name: 'resolving' }
  | { name: 'resolve-failed'; error: string }
  | { name: 'review' }
  | { name: 'preparing'; progress: ImportProgress }
  | { name: 'confirm'; prepared: PreparedImport | null }
  | { name: 'importing'; progress: ImportProgress }
  | { name: 'done'; result: ImportResult; previous: boolean; outcomes: { unchanged: number; skipped: number } | null }
  | { name: 'failed'; error: string; prepared: PreparedImport | null }
  | { name: 'unknown'; error: string; checking: boolean; note: string; prepared: PreparedImport }

export default function BulkImportAdmin() {
  // The review lives in this page only: closing the tab or leaving by a link drops every decision, so both ask first.
  const [open, setOpen] = useState<false | 'review' | 'import'>(false)
  const { pending, leave, stay } = useUnsavedGuard(open !== false)
  return (
    <AdminWorkspaceLayout section="bulk-import" title="Bulk Import" description="Import many shows at once. Nothing is saved until you approve the summary.">
      <BulkImport onOpenChange={setOpen} />
      <ConfirmDialog open={pending} onOpenChange={(next) => { if (!next) stay() }}
        title={open === 'import' ? 'Leave while the import runs?' : 'Leave this review?'}
        description={open === 'import'
          ? 'The import may still finish. The audit log shows what was saved.'
          : 'The package and every decision you made for it are dropped. Nothing has been imported.'}
        cancelLabel={open === 'import' ? 'Stay here' : 'Keep reviewing'} confirmLabel="Leave" tone="destructive" onConfirm={leave} />
    </AdminWorkspaceLayout>
  )
}

function newOperationId(): string {
  return crypto.randomUUID()
}

function BulkImport({ onOpenChange }: { onOpenChange: (open: false | 'review' | 'import') => void }) {
  const [phase, setPhase] = useState<Phase>({ name: 'start' })
  const [pasteText, setPasteText] = useState('')
  const [pkg, setPkg] = useState<OpenedPackage | null>(null)
  const [manifest, setManifest] = useState<ImportManifest | null>(null)
  const [resolved, setResolved] = useState<ResolveResult | null>(null)
  const [entities, setEntities] = useState<Map<string, EntityState>>(new Map())
  const [drafts, setShows] = useState<ShowDraft[]>([])
  const [enrichment, setEnrichment] = useState<Map<string, EnrichmentChoice>>(new Map())
  const [added, setAdded] = useState<Map<string, LoadedPoster>>(new Map())
  const [filter, setFilter] = useState<ShowFilter>('all')
  const [editing, setEditing] = useState<string | null>(null)
  const [matching, setMatching] = useState<string | null>(null)
  const [approved, setApproved] = useState(false)
  const [startingOver, setStartingOver] = useState(false)
  // Spotify suggestions for this review session: cached by name, capped and paced (MAINT-18, decision 5).
  const [queue, setQueue] = useState(() => new SuggestionQueue())
  const operation = useRef<string>('')
  const fileInput = useRef<HTMLInputElement>(null)
  const pasteButton = useRef<HTMLButtonElement>(null)
  const pasteField = useRef<HTMLTextAreaElement>(null)
  const stepHeading = useRef<HTMLHeadingElement>(null)
  const editorOpener = useRef<HTMLButtonElement | null>(null)
  const pkgRef = useRef<{ pkg: OpenedPackage | null; added: Map<string, LoadedPoster> }>({ pkg: null, added: new Map() })
  useEffect(() => { pkgRef.current = { pkg, added } }, [pkg, added])
  useEffect(() => () => closePackage(pkgRef.current.pkg, pkgRef.current.added.values()), [])
  useEffect(() => () => queue.dispose(), [queue])
  const freshQueue = () => setQueue(new SuggestionQueue())

  const previousPhase = useRef<Phase['name'] | null>(null)
  useEffect(() => {
    const from = previousPhase.current
    previousPhase.current = phase.name
    if (phase.name === 'paste') pasteField.current?.focus()
    // The first page has its own controls: it takes the focus only when a review or a result was closed.
    else if (phase.name !== 'start' || from === 'review' || from === 'confirm' || from === 'done') stepHeading.current?.focus()
  }, [phase.name])
  const running = phase.name === 'importing' || phase.name === 'unknown'
  const dirty = Boolean(manifest) && phase.name !== 'done'
  useEffect(() => { onOpenChange(running ? 'import' : dirty ? 'review' : false) }, [onOpenChange, running, dirty])

  // ---- The review model ---------------------------------------------------------------------------------------------

  const allPosters = useMemo(() => new Map<string, LoadedPoster>([...(pkg?.posters ?? []), ...added]), [pkg, added])
  const posterStates = useMemo(() => posterStatesOf(allPosters), [allPosters])

  // Every show on the clock of its venue: a package time is Eastern, and it is read again whenever a venue is decided.
  const shows = useMemo(() => manifest && resolved ? drafts.map((show) => atVenueClock({ manifest, resolved, entities }, show)) : drafts, [drafts, manifest, resolved, entities])
  const ctx: ReviewContext | null = useMemo(() => manifest && resolved
    ? { manifest, resolved, entities, posters: posterStates, shows } : null, [manifest, resolved, entities, posterStates, shows])

  // Ask Spotify for suggestions for artists that need a decision and have no package Spotify ID. Suggestions are only
  // shown; the administrator chooses. The queue applies the session cap, concurrency and rate-limit pause.
  const reviewing = phase.name === 'review'
  useEffect(() => {
    if (!reviewing || !manifest) return
    for (const artist of manifest.artists) {
      const state = entities.get(entityKey('artist', artist.ref))
      if (!artist.spotify_id && state && !state.resolution) queue.suggest(artist.name)
    }
    // Decisions do not restart anything: names already asked are cached by the queue.
  }, [reviewing, manifest, entities, queue])

  const assessments = useMemo(() => {
    const map = new Map<string, ShowAssessment>()
    if (ctx) for (const show of ctx.shows) map.set(show.import_id, assessShow(ctx, show))
    return map
  }, [ctx])
  const createContext = useMemo(() => ctx ? { ...ctx, shows: ctx.shows.map((show) => enrichment.has(show.import_id) ? { ...show, selected: false } : show) } : null, [ctx, enrichment])
  const summary = useMemo(() => createContext ? summarize(createContext, assessments) : null, [createContext, assessments])
  const updatePlans = useMemo(() => {
    const plans = new Map<string, NonNullable<ReturnType<typeof approvedEnrichment>>>()
    if (ctx) for (const show of ctx.shows) {
      const choice = enrichment.get(show.import_id)
      const plan = choice && approvedEnrichment(ctx, show, choice)
      if (plan) plans.set(show.import_id, plan)
    }
    return plans
  }, [ctx, enrichment])
  const selectedUpdates = shows.filter((show) => show.selected && enrichment.has(show.import_id))
  const targetIds = selectedUpdates.flatMap((show) => updatePlans.get(show.import_id)?.target.id ?? [])
  const repeatedTargets = new Set(targetIds).size !== targetIds.length
  const selectedCount = (summary?.selected ?? 0) + selectedUpdates.length
  const staleUpdates = selectedUpdates.some((show) => !updatePlans.get(show.import_id)?.proposals.length)

  const exactMatch = (show: ShowDraft) => {
    if (!show.time) return undefined
    const candidates = assessments.get(show.import_id)?.duplicates.filter((item) => item.kind === 'confirmed' && !item.id.startsWith('pkg:')) ?? []
    return candidates.length === 1 ? candidates[0].id : undefined
  }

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

  const clearPackage = () => {
    closePackage(pkg, added.values())
    setPkg(null); setManifest(null); setResolved(null); setEntities(new Map()); setShows([]); setAdded(new Map())
    setFilter('all'); setEditing(null); setMatching(null); setEnrichment(new Map()); setApproved(false)
    operation.current = ''
    freshQueue()
  }

  const reset = () => {
    clearPackage()
    setPasteText('')
    setPhase({ name: 'start' })
  }

  const resolve = async (current: ImportManifest, refresh = false) => {
    setPhase({ name: 'resolving' })
    try {
      const response = await fetch('/api/show-import/admin/resolve', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({
          venues: current.venues.map((v) => ({ ref: v.ref, name: v.name, city: v.city })),
          artists: current.artists.map((a) => ({ ref: a.ref, name: a.name, spotify_id: a.spotify_id ?? null })),
          groups: (current.groups ?? []).map((g) => ({ ref: g.ref, name: g.name })),
          dates: [...new Set((refresh ? shows : current.shows).map((s) => s.date))],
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
      if (refresh) {
        setEntities((previous) => new Map([...states].map(([key, value]) => [key, previous.get(key)?.resolution
          ? { ...value, resolution: previous.get(key)!.resolution } : value])))
        setShows((previous) => previous.map((show) => ({ ...show, selected: false, separate: [] })))
      } else {
        setEntities(states)
        setShows(showDraftsFrom(current))
      }
      setEnrichment(new Map())
      operation.current = newOperationId()
      setPhase({ name: 'review' })
    } catch (error) {
      setPhase({ name: 'resolve-failed', error: failureText(error, 'Could not check the package against Show Tracker.') })
    }
  }

  const reviewPackage = (opened: OpenedPackage) => {
    setPasteText('')
    setPkg(opened)
    setManifest(opened.manifest)
    void resolve(opened.manifest)
  }

  const choose = async (file: File | undefined) => {
    if (!file) return
    clearPackage()
    setPasteText('')
    setPhase({ name: 'opening' })
    const opened = await openPackage(file)
    if (!opened.ok) { setPhase({ name: 'invalid', file: file.name, issues: opened.issues }); return }
    reviewPackage(opened.pkg)
  }

  const reviewPastedJson = (text: string) => {
    const opened = openPastedPackage(text)
    if (!opened.ok) {
      setPasteText(text)
      setPhase({ name: 'paste', issues: opened.issues })
      return
    }
    reviewPackage(opened.pkg)
  }

  const pasteFromClipboard = async () => {
    clearPackage()
    setPhase({ name: 'reading-clipboard' })
    let text: string | undefined
    try {
      // Safari requires the read to start in the button's user gesture.
      text = await navigator.clipboard?.readText()
    } catch {
      // A denied or dismissed browser prompt also leads to manual paste.
    }
    if (text === undefined) {
      setPhase({ name: 'paste', notice: 'Clipboard access is unavailable. Paste into this field using your device’s Paste command.' })
    } else if (!text.trim()) {
      setPhase({ name: 'paste', notice: 'The clipboard has no text. Copy your JSON and paste it here.' })
    } else {
      reviewPastedJson(text)
    }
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

  const createRemaining = (refs: string[]) => {
    setEntities((current) => {
      const next = new Map(current)
      for (const ref of refs) {
        const state = next.get(entityKey('artist', ref))
        if (state && !state.resolution) next.set(entityKey('artist', ref), { ...state, resolution: { mode: 'new', spotify: false } })
      }
      return next
    })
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

  const acceptSafeUpdates = () => {
    if (!ctx) return
    const choices = new Map(enrichment)
    const picked = new Set<string>()
    for (const show of shows) {
      const current = choices.get(show.import_id)
      const targetId = current?.targetId ?? exactMatch(show)
      if (!targetId || (show.review_flags.length && !current?.flagsChecked)) continue
      const target = ctx.resolved.shows.find((item) => item.id === targetId && item.date === show.date && item.enrichment)
      if (!target) continue
      const safe = describeEnrichment(ctx, show, target).proposals.filter(({ review }) => !review)
      if (!safe.length) continue
      picked.add(show.import_id)
      choices.set(show.import_id, { targetId, flagsChecked: current?.flagsChecked ?? false,
        approved: [...new Set([...(current?.approved ?? []), ...safe.map(({ key }) => key)])] })
    }
    setEnrichment(choices)
    setShows((current) => current.map((show) => picked.has(show.import_id) ? { ...show, selected: true } : show))
  }

  const reviewAssessments = new Map(assessments)
  for (const show of shows) {
    if (!enrichment.has(show.import_id)) continue
    const assessment = assessments.get(show.import_id)!
    reviewAssessments.set(show.import_id, {
      ...assessment, status: updatePlans.has(show.import_id) ? 'ready' : 'review', unreviewedDuplicates: 0,
      issues: updatePlans.has(show.import_id) ? [] : [{ level: 'review', message: 'Check the matching show and proposed changes again.' }],
    })
  }
  const filterKeys: ShowFilter[] = ['all', 'ready', 'review', 'existing', 'invalid', 'duplicates', 'poster']
  const counts = Object.fromEntries(filterKeys.map((key) => [key, shows.filter((show) =>
    matchesFilter(key, reviewAssessments.get(show.import_id), Boolean(posterFor(show.poster)))).length])) as Record<ShowFilter, number>

  /** What each package entry will be: created, updated, left unchanged (matched, nothing effective to change) or skipped. */
  const outcomeRows = (batch: ImportBatch | null) => {
    const creating = new Set(batch?.shows.map((show) => show.import_id))
    const updating = new Map(batch?.updates?.map((show) => [show.import_id, show]))
    return shows.map((show) => {
      if (creating.has(show.import_id)) return { show, action: 'New' as const, details: '', target: undefined as string | undefined }
      const update = updating.get(show.import_id)
      if (update) {
        const fields = [
          ...update.lineup.map((entry) => `${entry.name} (${entry.position})`),
          ...(update.poster ? ['Poster'] : []),
          ...(update.patch.ticket_url ? ['Ticket link'] : []),
          ...(update.patch.ticket_provider ? ['Ticket provider'] : []),
        ]
        return { show, action: 'Updated' as const, details: fields.join(', '), target: update.match.title }
      }
      const plan = updatePlans.get(show.import_id)
      // Matched and approved, but every approved value is already stored: nothing to write.
      const unchanged = plan && (!plan.proposals.length || (batch !== null && show.selected))
      return { show, action: unchanged ? 'Unchanged' as const : 'Skipped' as const, details: '', target: plan?.target.title }
    })
  }
  const outcomes = useRef<{ unchanged: number; skipped: number } | null>(null)

  // ---- Import --------------------------------------------------------------------------------------------------------

  const prepareSummary = async () => {
    if (!createContext || !summary) return
    setApproved(false)
    if (summary.unresolvedSelected > 0 || repeatedTargets || staleUpdates) {
      setPhase({ name: 'confirm', prepared: null })
      return
    }
    const hashes = new Map<string, string>()
    const uploads = new Map<string, PosterUpload>()
    try {
      const keys = [...new Set([
        ...summary.posters,
        ...selectedUpdates.flatMap((show) => updatePlans.get(show.import_id)?.proposals.flatMap((proposal) => proposal.kind === 'poster' ? [proposal.value] : []) ?? []),
      ])]
      for (const [index, key] of keys.entries()) {
        setPhase({ name: 'preparing', progress: { stage: 'preparing', done: index, total: keys.length, label: `Preparing poster ${index + 1} of ${keys.length}` } })
        const upload = await preparePosterUpload(allPosters.get(key)!)
        hashes.set(key, upload.sha256)
        if (!uploads.has(upload.sha256)) uploads.set(upload.sha256, upload)
      }
    } catch (error) {
      setPhase({ name: 'failed', error: failureText(error, 'A poster could not be prepared.'), prepared: null })
      return
    }
    const batch = buildBatch(createContext, hashes)
    const updates = selectedUpdates.flatMap((show) => {
      const plan = updatePlans.get(show.import_id)
      const update = plan && buildUpdate(show, plan.target, plan.proposals, hashes)
      return update ? [update] : []
    })
    if (updates.length) {
      batch.updates = updates
      batch.artists = plannedEntities(createContext, createContext.shows.filter((show) => show.selected),
        selectedUpdates.flatMap((show) => updatePlans.get(show.import_id)?.proposals.flatMap((proposal) => proposal.kind === 'artist' ? [proposal.entry] : []) ?? [])).artists
    }
    const needed = new Set([...batch.shows, ...updates].flatMap((show) => show.poster ? [show.poster] : []))
    operation.current = newOperationId()
    const settled = outcomeRows(batch)
    outcomes.current = { unchanged: settled.filter((row) => row.action === 'Unchanged').length, skipped: settled.filter((row) => row.action === 'Skipped').length }
    setPhase({ name: 'confirm', prepared: { batch, uploads: [...uploads.values()].filter((upload) => needed.has(upload.sha256)) } })
  }

  const execute = async () => {
    if (phase.name !== 'confirm' || !phase.prepared || !approved) return
    const prepared = phase.prepared
    const outcome = await runImport(operation.current, prepared.batch, prepared.uploads, (progress) => setPhase({ name: 'importing', progress }))
    if (outcome.outcome === 'completed') setPhase({ name: 'done', result: outcome.result, previous: outcome.previous, outcomes: outcome.previous ? null : outcomes.current })
    else if (outcome.outcome === 'failed') setPhase({ name: 'failed', error: outcome.error, prepared })
    else setPhase({ name: 'unknown', error: outcome.error, checking: false, note: '', prepared })
  }

  const checkStatus = async () => {
    if (phase.name !== 'unknown') return
    setPhase({ ...phase, checking: true, note: '' })
    const status = await readImportStatus(operation.current)
    if (status?.status === 'completed' && status.result) setPhase({ name: 'done', result: status.result, previous: false, outcomes: null })
    else setPhase({ ...phase, checking: false, note: status
      ? 'The import has not completed. If it was started a moment ago, check again shortly. Trying again is safe: it cannot create the same shows twice.'
      : 'The status could not be read. Check your connection and try again.' })
  }

  // ---- Rendering -----------------------------------------------------------------------------------------------------

  const picker = (
    <input ref={fileInput} type="file" accept=".zip,.json,application/zip,application/json" hidden
      onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = '' }} />
  )

  if (phase.name === 'start' || phase.name === 'reading-clipboard' || phase.name === 'paste' || phase.name === 'opening' || phase.name === 'invalid' || phase.name === 'resolving' || phase.name === 'resolve-failed') {
    const checking = phase.name === 'opening' || phase.name === 'resolving'
    const readingClipboard = phase.name === 'reading-clipboard'
    return (
      <div className="import-flow">
        {picker}
        <section className="import-start" aria-labelledby="import-start-heading">
          <h2 id="import-start-heading" className="import-section-title" ref={phase.name === 'start' ? stepHeading : undefined} tabIndex={-1}>Choose a package</h2>
          <p className="import-muted">
            Choose a ZIP package or a shows.json file, or paste JSON. Review the package and approve the final summary to save changes.
          </p>
          <div className="import-actions">
            <Button onClick={() => fileInput.current?.click()} loading={checking} disabled={readingClipboard}>
              <FileUp aria-hidden="true" />{phase.name === 'invalid' || phase.name === 'resolve-failed' ? 'Choose another file' : 'Choose a package'}
            </Button>
            <Button ref={pasteButton} variant="outline" loading={readingClipboard} disabled={checking} onClick={pasteFromClipboard}>
              <ClipboardPaste aria-hidden="true" />Paste JSON
            </Button>
          </div>
          <p className="import-muted" role="status">
            {readingClipboard ? 'Reading the clipboard…' : phase.name === 'opening' ? 'Opening and checking the package…' : phase.name === 'resolving' ? 'Comparing the package with Show Tracker…' : ''}
          </p>
          {phase.name === 'paste' && (
            <form className="import-paste" onSubmit={(event) => { event.preventDefault(); reviewPastedJson(pasteText) }}>
              <Field label="Show Tracker JSON" description={phase.notice ?? 'Paste the contents of shows.json or a single Markdown JSON code block.'}>
                <Textarea ref={pasteField} value={pasteText} onChange={(event) => setPasteText(event.target.value)} rows={6}
                  autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false}
                  aria-invalid={phase.issues ? true : undefined} aria-describedby={phase.issues ? 'import-paste-issues' : undefined} />
              </Field>
              {phase.issues && <PackageIssues id="import-paste-issues" title="Correct the pasted JSON or paste a replacement." issues={phase.issues} />}
              <div className="import-actions">
                <Button type="submit">Review JSON</Button>
                <Button type="button" variant="ghost" onClick={() => { reset(); pasteButton.current?.focus() }}>Cancel</Button>
              </div>
            </form>
          )}
          {phase.name === 'invalid' && (
            <PackageIssues title={`${phase.file} cannot be imported. Nothing was created.`} issues={phase.issues} />
          )}
          {phase.name === 'resolve-failed' && (
            <ErrorState title="The package could not be checked" description={phase.error} onRetry={() => manifest && void resolve(manifest, shows.length > 0)} />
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
          <h2 className="import-strong" ref={stepHeading} tabIndex={-1}>
            {phase.previous ? 'This import already completed.' : `New ${result.counts.shows} · Updated ${result.counts.updated ?? 0}${phase.outcomes ? ` · Unchanged ${phase.outcomes.unchanged} · Skipped ${phase.outcomes.skipped}` : ''}`}
          </h2>
          <p>
            {phase.previous
              ? 'The result below is from the completed import.'
              : `Created ${result.counts.venues} venue${result.counts.venues === 1 ? '' : 's'}, ${result.counts.artists} artist${result.counts.artists === 1 ? '' : 's'} and ${result.counts.groups} group${result.counts.groups === 1 ? '' : 's'}, and stored ${result.counts.posters} poster${result.counts.posters === 1 ? '' : 's'}.`}
          </p>
        </Alert>
        <ul className="import-result-list">
          {result.shows.map((show) => (
            <li key={show.id}>
              <CheckCircle2 aria-hidden="true" className="import-result-icon" />
              <Link href={showPath({ id: show.id, slug: show.slug })} className="import-link">{show.title}</Link>
              <Badge variant="outline" className="import-result-kind">{show.updated ? 'Updated' : 'New'}</Badge>
              <span className="import-muted">{new Date(show.date_time).toLocaleDateString('en-US', { timeZone: SHOW_TIME_ZONE, month: 'short', day: 'numeric', year: 'numeric' })}{show.poster ? '' : ' · no poster'}</span>
            </li>
          ))}
        </ul>
        <div className="import-actions">
          <Button onClick={reset}><RotateCcw aria-hidden="true" />Import another package</Button>
          <Button variant="outline" asChild><Link href="/profile/settings/admin/audit">Open the audit log</Link></Button>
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
            {phase.name === 'preparing' ? 'Preparing the final summary' : 'Applying the import'}
          </h2>
          <p className="import-muted" role="status">{progress.label}…</p>
          <ProgressBar value={progress.stage === 'creating' ? 1 : progress.done} max={progress.stage === 'creating' ? 1 : Math.max(1, progress.total)} label={progress.label} />
          {phase.name === 'importing' && <p className="import-muted">Keep this page open until all approved changes have been saved.</p>}
        </section>
      </div>
    )
  }

  if (phase.name === 'failed' || phase.name === 'unknown') {
    return (
      <div className="import-flow">
        {phase.name === 'failed' ? (
          <Alert tone="danger">
            <h2 className="import-strong" ref={stepHeading} tabIndex={-1}>The import did not complete.</h2>
            <p>{phase.error}</p>
            <p>Show changes were not saved. Refresh matches if any shows changed, or go back to your review.</p>
          </Alert>
        ) : (
          <Alert tone="warning">
            <h2 className="import-strong" ref={stepHeading} tabIndex={-1}>The result of the import is not known yet.</h2>
            <p>{phase.error} Check the status before making another approval.</p>
            {phase.note && <p role="status">{phase.note}</p>}
          </Alert>
        )}
        <div className="import-actions">
          {phase.name === 'unknown' && <Button onClick={checkStatus} loading={phase.checking}>Check the status</Button>}
          {phase.name === 'failed' && <Button variant="outline" onClick={() => void resolve(manifest, true)}>Refresh matches</Button>}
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
    const { prepared } = phase
    const rows = outcomeRows(prepared?.batch ?? null)
    const newArtists = prepared?.batch.artists.flatMap((artist) => 'create' in artist ? [artist.create.name] : []) ?? summary.newArtists
    const posterUse = new Map<string, number>()
    for (const show of [...(prepared?.batch.shows ?? []), ...(prepared?.batch.updates ?? [])]) {
      if (show.poster) posterUse.set(show.poster, (posterUse.get(show.poster) ?? 0) + 1)
    }
    const shared = [...posterUse.values()].filter((uses) => uses > 1).length
    const tally = (action: string) => rows.filter((row) => row.action === action).length
    const changes = tally('New') + tally('Updated')
    const canImport = prepared !== null && changes > 0
    return (
      <div className="import-flow">
        <section className="import-confirm" aria-labelledby="import-confirm-heading">
          <h2 id="import-confirm-heading" className="import-section-title" ref={stepHeading} tabIndex={-1}>Final summary</h2>
          <FigureGroup figures={[
            { label: 'New', value: tally('New') },
            { label: 'Updated', value: tally('Updated') },
            { label: 'Unchanged', value: tally('Unchanged') },
            { label: 'Skipped', value: tally('Skipped') },
            { label: 'New venues', value: summary.newVenues.length },
            { label: 'New artists', value: newArtists.length },
            { label: 'With Spotify', value: prepared ? prepared.batch.artists.flatMap((artist) => 'create' in artist && artist.create.spotify_id ? [artist] : []).length : summary.newSpotifyArtists.length },
            { label: 'New groups', value: summary.newGroups.length },
            { label: 'Not grouped', value: summary.notGrouped.length },
            ...(prepared ? [{ label: 'Posters', value: prepared.uploads.length }] : []),
          ]} />
          {summary.newVenues.length > 0 && <NameList title="New venues" names={summary.newVenues} />}
          {newArtists.length > 0 && <NameList title="New artists (release tracking off)" names={newArtists} />}
          {summary.newGroups.length > 0 && <NameList title="New groups" names={summary.newGroups} />}
          {summary.notGrouped.length > 0 && <NameList title="Named a group but not grouped (the name stays in the title)" names={summary.notGrouped} />}
          {shared > 0 && <p className="import-muted">{shared} poster{shared === 1 ? ' is' : 's are'} shared by more than one show and stored once.</p>}
          <ul className="import-confirm-list">
            {rows.map(({ show, action, details, target }) => (
              <li key={show.import_id}>
                <span className="import-show-title">{target ?? show.title} <Badge variant={action === 'New' || action === 'Updated' ? 'success' : action === 'Unchanged' ? 'neutral' : 'outline'}>{action}</Badge></span>
                <span className="import-muted">{formatImportDate(show.date)} · {details || venueLabel(show.venue)}</span>
              </li>
            ))}
          </ul>
          {!prepared && <Alert tone="warning">{repeatedTargets ? 'Two entries are updating the same show. Keep one selected.' : 'Check the selected shows that need review before approving.'}</Alert>}
          {canImport && <CheckboxField
            label="Approve these changes"
            description="I reviewed the shows, venues, artists, groups and posters above."
            checked={approved}
            onChange={(event) => setApproved(event.target.checked)}
          />}
          <div className="import-actions">
            {canImport && <Button onClick={execute} disabled={!approved}>Apply {changes} show{changes === 1 ? '' : 's'}</Button>}
            {prepared && !changes && <Button onClick={reset}>Finish review</Button>}
            <Button variant="outline" onClick={() => { setApproved(false); setPhase({ name: 'review' }) }}><ArrowLeft aria-hidden="true" />Back to the review</Button>
          </div>
        </section>
      </div>
    )
  }

  // phase.name === 'review'
  const editingShow = editing ? shows.find((show) => show.import_id === editing) ?? null : null
  const matchingShow = matching ? shows.find((show) => show.import_id === matching) ?? null : null
  const restoreFocus = (event: Event) => {
    event.preventDefault()
    const opener = editorOpener.current
    const target = opener?.isConnected ? opener : document.getElementById('import-shows-heading')
    target?.focus()
  }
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
          { label: 'Existing shows', value: counts.existing },
          { label: 'Invalid', value: counts.invalid },
          { label: 'Possible duplicates', value: summary.possibleDuplicates },
          { label: 'Missing poster', value: summary.missingPoster },
        ]} />
        {(pkg?.ignored.length ?? 0) > 0 && <p className="import-muted">Ignored system files: {pkg!.ignored.join(', ')}</p>}
        {summary.unreferencedPosters.length > 0 && <p className="import-muted">Posters no show uses (not imported): {summary.unreferencedPosters.join(', ')}</p>}
        {pkg?.kind === 'json' && shows.some((show) => show.poster && !posterFor(show.poster)) && (
          <Alert>JSON includes poster references only. To add an image, open Review package details and select the poster file, or open a ZIP package containing the poster files.</Alert>
        )}
        <div className="import-actions">
          <Button onClick={prepareSummary}>
            Continue to the summary ({selectedCount})
          </Button>
          <Button variant="outline" onClick={() => void resolve(manifest, true)}>Refresh matches</Button>
          <Button variant="ghost" onClick={() => setStartingOver(true)}>Start over…</Button>
          <ConfirmDialog open={startingOver} onOpenChange={setStartingOver} title="Start over?"
            description="The package and every decision you made for it are dropped. Nothing has been imported."
            cancelLabel="Keep reviewing" confirmLabel="Start over" tone="destructive"
            onConfirm={() => { setStartingOver(false); reset() }} />
        </div>
      </section>
      <EntityResolution manifest={manifest} resolved={resolved} entities={entities} shows={shows} queue={queue} onResolve={setResolution} onPick={pick}
        onAcceptSuggestions={acceptSuggestions} onCreateRemaining={createRemaining} />
      <ShowList
        shows={shows}
        assessments={reviewAssessments}
        posterFor={(show) => posterFor(show.poster)}
        venueFor={(show) => venueLabel(show.venue)}
        filter={filter}
        onFilter={setFilter}
        counts={counts}
        onToggle={(importId, selected) => setShows((current) => current.map((show) => show.import_id === importId ? { ...show, selected } : show))}
        onSelectReady={() => setShows((current) => current.map((show) => !enrichment.has(show.import_id) && assessments.get(show.import_id)?.status === 'ready' ? { ...show, selected: true } : show))}
        onAcceptSafe={acceptSafeUpdates}
        matchFor={(show) => {
          const plan = updatePlans.get(show.import_id)
          if (plan) return plan.proposals.length ? `Update ${plan.target.title}` : `Unchanged · ${plan.target.title}`
          if (enrichment.has(show.import_id)) return 'Check match again'
          const candidate = resolved.shows.find((item) => item.id === exactMatch(show))
          return candidate ? `Suggested match · ${candidate.title}` : ''
        }}
        matchStateFor={(show) => {
          const plan = updatePlans.get(show.import_id)
          if (plan) return plan.proposals.length ? 'update' : 'unchanged'
          if (enrichment.has(show.import_id)) return 'recheck'
          return exactMatch(show) ? 'suggested' : 'none'
        }}
        canMatch={(show) => resolved.shows.some((item) => item.date === show.date && item.enrichment)}
        onMatch={(id, opener) => { editorOpener.current = opener; setMatching(id) }}
        onClearSelection={() => setShows((current) => current.map((show) => ({ ...show, selected: false })))}
        onEdit={(id, opener) => { editorOpener.current = opener; setEditing(id) }}
      />
      {editingShow && (
        <ShowEditor
          key={editingShow.import_id}
          show={editingShow}
          manifest={manifest}
          assess={assessDraft}
          change={(draft, patch) => changeDraft(ctx!, draft, patch)}
          zoneFor={(ref) => effectiveVenue(ctx!, ref).zone}
          venueLabel={venueLabel}
          artistLabel={artistLabel}
          posterFor={posterFor}
          onAddPoster={addPoster}
          onAddArtist={addArtist}
          onSave={(draft) => {
            setShows((current) => current.map((show) => show.import_id === draft.import_id
              ? { ...draft, selected: enrichment.has(draft.import_id) ? false : draft.selected } : show))
            setEnrichment((current) => {
              const next = new Map(current)
              const choice = next.get(draft.import_id)
              if (choice) next.set(draft.import_id, { ...choice, approved: [], flagsChecked: false })
              return next
            })
            setEditing(null)
          }}
          onClose={() => setEditing(null)}
          onCloseAutoFocus={restoreFocus}
        />
      )}
      {matchingShow && (
        <EnrichmentEditor
          key={matchingShow.import_id}
          show={matchingShow}
          context={ctx}
          initial={enrichment.get(matchingShow.import_id)}
          suggested={exactMatch(matchingShow)}
          poster={posterFor(matchingShow.poster)}
          onSave={(choice) => {
            const id = matchingShow.import_id
            setEnrichment((current) => {
              const next = new Map(current)
              if (choice) next.set(id, choice)
              else next.delete(id)
              return next
            })
            setShows((current) => current.map((show) => show.import_id === id ? { ...show, selected: Boolean(choice?.approved.length) } : show))
            setMatching(null)
          }}
          onClose={() => setMatching(null)}
          onCloseAutoFocus={restoreFocus}
        />
      )}
    </div>
  )
}

function PackageIssues({ id, title, issues }: { id?: string; title: string; issues: ContractIssue[] }) {
  return (
    <Alert id={id} tone="danger">
      <div className="import-invalid">
        <p className="import-strong">{title}</p>
        <ul className="import-issue-list">
          {issues.map((issue, index) => <li key={index}>{issue.path && <><code>{issue.path}</code>{': '}</>}{issue.message}</li>)}
        </ul>
      </div>
    </Alert>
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
