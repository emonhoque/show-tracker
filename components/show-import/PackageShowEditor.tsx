'use client'

// A package show in the one show form (V2.2.5). Saving here changes the review and nothing else: no request leaves this file but searches.
import { useMemo, useState } from 'react'
import { ShowEditor } from '@/components/show-editor/ShowEditor'
import type { PosterPicker } from '@/components/show-editor/use-poster-picker'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { CheckboxField, Field } from '@/components/ui/form'
import { NativeSelect } from '@/components/ui/select'
import { checkPickedImage } from '@/lib/image-upload-client'
import { showPath } from '@/lib/show-share'
import type { LoadedPoster } from '@/lib/show-import/client'
import { applyEditorDraft, extrasOf, followVenue, toEditorDraft, type EditExtras } from '@/lib/show-import/editor-draft'
import { assessShow, canonicalEntity, earlySets, effectiveArtist, startedBy, type ReviewContext, type ShowDraft } from '@/lib/show-import/review'
import { reviewContext, type ReviewState } from '@/lib/show-import/review-state'
import { sameDraft, type ShowDraft as EditorDraft } from '@/lib/show-editor/draft'
import { clockLabel } from '@/lib/show-start-times'
import type { SuggestionQueue } from '@/lib/spotify-suggestions'
import { useReviewLookups } from './use-review-lookups'
import { formatImportDate, writtenTime } from './words'

export function PackageShowEditor({ state, ctx, show, queue, posterFor, onAddPoster, onSave, onUpdateInstead, onClose }: {
  state: ReviewState
  ctx: ReviewContext
  show: ShowDraft
  queue: SuggestionQueue
  posterFor: (key: string | null) => LoadedPoster | null
  /** Takes an image into the review; its key, or why it cannot be used. */
  onAddPoster: (file: File) => Promise<{ key: string; url: string | null } | { error: string }>
  onSave: (state: ReviewState) => void
  /** The entry is a show there is already: go on with what the package adds to it. */
  onUpdateInstead: (state: ReviewState, showId: string) => void
  onClose: () => void
}) {
  const [before] = useState(() => toEditorDraft(ctx, show))
  const [draft, setDraft] = useState<EditorDraft>(before)
  const [extras, setExtras] = useState<EditExtras>(() => extrasOf(show))
  const [posterUrl, setPosterUrl] = useState(() => posterFor(show.poster)?.url ?? null)
  const [error, setError] = useState('')
  const [discard, setDiscard] = useState(false)
  const { lookups, notes } = useReviewLookups(ctx, queue)

  const result = () => applyEditorDraft(state, ctx, show, before, draft, notes, extras)
  // What the review would say about the show as it stands in the form.
  const checked = useMemo(() => {
    const next = applyEditorDraft(state, ctx, show, before, draft, notes, extras)
    const context = reviewContext(next.state, ctx.posters, ctx.now)
    return { context, show: next.show, assessment: assessShow(context, next.show) }
  }, [state, ctx, show, before, draft, notes, extras])

  const poster: PosterPicker = {
    file: null, previewUrl: posterUrl, reset: () => {},
    take: (file) => {
      const problem = checkPickedImage(file)
      if (problem) return setError(problem)
      setError('')
      void onAddPoster(file).then((taken) => {
        if ('error' in taken) return setError(taken.error)
        setPosterUrl(taken.url)
        setDraft((now) => ({ ...now, poster_url: taken.key }))
      })
    },
    remove: () => setPosterUrl(null),
  }

  const changed = !sameDraft(before, draft) || draft.poster_url !== before.poster_url || JSON.stringify(extras) !== JSON.stringify(extrasOf(show))
  const { duplicates } = checked.assessment
  const early = earlySets(checked.context, { ...checked.show, times_checked: false })
  const askEarly = early.length > 0 || extras.early === 'night'
  const undecided = [...new Set(checked.show.lineup.filter((entry) => !canonicalEntity(checked.context.entities, 'artist', entry.artist)).map((entry) => effectiveArtist(checked.context, entry).name))]
  const groups = state.manifest.groups ?? []

  const notice = (
    <>
      {show.review_flags.length > 0 && (
        <Alert tone="info">
          {show.review_flags.map((flag, index) => <p key={index}>{flag}</p>)}
          <CheckboxField label="I checked this" checked={extras.flags_checked} onChange={(event) => setExtras({ ...extras, flags_checked: event.target.checked })} />
        </Alert>
      )}
      {duplicates.map((duplicate) => {
        const own = duplicate.id.startsWith('pkg:')
        const words = `${formatImportDate(duplicate.date)}, ${writtenTime(duplicate.time)}, ${duplicate.venue}`
        const separate = extras.separate.includes(duplicate.id)
        const recycled = ctx.resolved.shows.some((item) => item.id === duplicate.id && item.recycled)
        return (
          <Alert key={duplicate.id} tone={separate ? 'info' : 'warning'}>
            <p className="import-strong">{own ? 'Another entry of this package may be the same show' : recycled ? 'A show like this is in the recycling bin' : duplicate.postponed ? 'This may be the new date of a postponed show' : duplicate.kind === 'confirmed' ? 'This show is already in Show Tracker' : 'This show may already be in Show Tracker'}</p>
            <p>{own || recycled ? duplicate.title : <a className="import-link" href={showPath({ id: duplicate.id, slug: duplicate.slug })} target="_blank" rel="noreferrer">{duplicate.title}</a>}<br />{words}</p>
            {duplicate.postponed && <p>If it is, leave this entry out and give the show its new date with “Change status” in its menu. Members keep their answers and tickets that way.</p>}
            <div className="show-editor-actions">
              {!own && !recycled && !duplicate.postponed && <Button type="button" variant="outline" size="sm" onClick={() => onUpdateInstead(result().state, duplicate.id)}>Add to that show</Button>}
              {duplicate.kind === 'possible' && (
                <CheckboxField label="A separate show" checked={separate}
                  onChange={(event) => setExtras({ ...extras, separate: event.target.checked ? [...extras.separate, duplicate.id] : extras.separate.filter((id) => id !== duplicate.id) })} />
              )}
            </div>
          </Alert>
        )
      })}
    </>
  )

  return (
    <>
      <ShowEditor open title="Review show" draft={draft} onChange={(change) => setDraft((now) => followVenue(show, now, change(now)))} lookups={lookups}
        check={{ tickets: true, presale: false, photos: startedBy(checked.context, checked.show) || Boolean(show.photos_url), openedVenue: before.venue.kind === 'text' ? before.venue : null }}
        poster={poster} notice={notice}
        timeNote={show.package_clock ? `Package: ${clockLabel(show.package_clock.time)} Eastern` : undefined}
        group={groups.length > 0 && (
          <Field label="Tour or festival">
            <NativeSelect value={draft.series_id} onChange={(event) => setDraft({ ...draft, series_id: event.target.value })}>
              <option value="">None</option>
              {groups.map(({ ref, name }) => <option key={ref} value={ref}>{name}</option>)}
            </NativeSelect>
          </Field>
        )}
        groupType={groups.find(({ ref }) => ref === draft.series_id)?.type}
        whenNotice={draft.venue.kind === 'text' && <p className="show-editor-hint">This venue is not decided yet. Choose it here or under Artists.</p>}
        lineupNotice={(undecided.length > 0 || askEarly) && (
          <>
            {undecided.length > 0 && <p className="show-editor-hint">To decide: {undecided.join(', ')}</p>}
            {askEarly && (
              <Field label="Sets long before the show" description={early.length > 0 ? early.map((entry) => effectiveArtist(checked.context, entry).name).join(', ') : undefined}>
                <NativeSelect value={extras.early ?? ''} onChange={(event) => setExtras({ ...extras, early: (event.target.value || null) as EditExtras['early'] })}>
                  <option value="">Choose</option>
                  <option value="night">Belong to the night of the show</option>
                  <option value="written">Are right as written</option>
                </NativeSelect>
              </Field>
            )}
          </>
        )}
        onSubmit={() => onSave(result().state)} submitLabel="Done" onClose={() => (changed ? setDiscard(true) : onClose())} error={error ? <Alert tone="danger">{error}</Alert> : undefined} />
      <DiscardConfirmDialog open={discard} unsaved={changed} onOpenChange={setDiscard} subject="show" onDiscard={onClose} />
    </>
  )
}
