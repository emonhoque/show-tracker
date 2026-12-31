'use client'

// Add Show on the one show form (V2.2.5). The show, its lineup, its set times and a presale are one request and saved together or not at all.
import { useState } from 'react'
import { SeriesField } from '@/components/SeriesField'
import { SimilarShowsNotice } from '@/components/SimilarShowsNotice'
import { ShowEditor } from '@/components/show-editor/ShowEditor'
import { useAppLookups } from '@/components/show-editor/use-app-lookups'
import { useShowForm } from '@/components/show-editor/use-show-form'
import { DiscardConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast'
import { DEMO_UI } from '@/lib/demo/presentation'
import { failureText } from '@/lib/failure-text'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { useAnnouncementsAvailable } from '@/lib/hooks/use-announcements-available'
import { emptyPresaleDraft, presaleDraftEntered, presaleRequest } from '@/lib/presale-draft'
import { NO_VENUE, changedSets, toEditorArtist, toShowArtists, type ShowDraft } from '@/lib/show-editor/draft'
import type { Show } from '@/lib/types'
import { fetchNew } from '@/lib/create-once'

const CHECK = { tickets: true, presale: !DEMO_UI, photos: false }

/** Another date of a tour starts from this show, without its date, time and set times. */
const draftFrom = (show: Show | null | undefined, seriesId: string | undefined): ShowDraft => ({
  title: show?.title ?? '', date: '', time: '',
  venue: show ? { kind: show.venue_id ? 'linked' : 'text', id: show.venue_id ?? null, name: show.venue, city: show.city } : NO_VENUE,
  series_id: seriesId ?? '',
  // The ids belong to the other show's lineup.
  lineup: (show?.show_artists ?? []).map((entry) => toEditorArtist({ ...entry, entry_id: undefined, same_act: undefined })),
  ticket_url: show?.ticket_url ?? '', ticket_provider: show?.ticket_provider ?? '', presale: emptyPresaleDraft(), poster_url: show?.poster_url ?? '',
  notes: show?.notes ?? '', google_photos_url: '',
})

export function AddShowDialog({ open, onOpenChange, onShowAdded, startFrom, seriesId, asksBeforeClosing = false }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called with the show as it was saved, where the answer held it. */
  onShowAdded: (created: Show | null) => void
  /** "Add date" from a group starts from this show. The caller remounts the dialog (a new `key`) for another start. */
  startFrom?: Show | null
  seriesId?: string
  /** The caller drops the form when it closes, so closing with something typed asks first. Elsewhere the text waits for the next opening. */
  asksBeforeClosing?: boolean
}) {
  const form = useShowForm(() => draftFrom(startFrom, seriesId))
  const { lookups, dialog } = useAppLookups()
  const [discardOpen, setDiscardOpen] = useState(false)
  const draft = form.draft!
  const { showToast } = useToast()
  const { profile } = useAdminStatus({ enabled: open })
  const [announce, setAnnounce] = useState(false)
  // A show of a day that is over cannot be announced.
  const announcing = useAnnouncementsAvailable(open && Boolean(profile?.is_admin)) && !(draft.date && draft.date < new Date().toLocaleDateString('en-CA'))

  const save = async () => {
    form.setError('')
    form.setWork('saving')
    try {
      const poster_url = await form.storePoster(draft.poster_url)
      form.setWork('saving')
      const sets = changedSets(draft.lineup, [], false)
      const response = await fetchNew('/api/shows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: draft.title, date_local: draft.date, time_local: draft.time, venue: draft.venue.name, city: draft.venue.city, venue_id: draft.venue.id,
          ticket_url: draft.ticket_url, ticket_provider: draft.ticket_provider, poster_url, notes: draft.notes, series_id: draft.series_id,
          show_artists: toShowArtists(draft.lineup),
          ...(sets.length > 0 ? { set_times: sets } : {}),
          ...(CHECK.presale && presaleDraftEntered(draft.presale) ? { presale: presaleRequest(draft.presale) } : {}),
          ...(announcing && announce ? { announce: true } : {}),
        }),
      })
      const created = await response.json().catch(() => null) as (Show & { error?: string; announced?: boolean }) | null
      if (!response.ok) throw new Error(created?.error || 'Could not create show')
      if (created?.announced === true) showToast({ type: 'success', title: 'Show added. It will be posted on Discord in a few minutes.' })
      if (created?.announced === false) showToast({ type: 'error', title: 'Show added, but not announced.' })
      setAnnounce(false)
      form.restart(draftFrom(null, seriesId))
      onOpenChange(false)
      onShowAdded(created?.id ? created : null)
    } catch (error) {
      console.error('Error creating show:', error)
      form.failure(failureText(error, 'Could not create show'))
    } finally {
      form.setWork(null)
    }
  }

  return (
    <>
      <ShowEditor open={open} title="Add show" draft={draft} onChange={form.change} lookups={lookups} check={CHECK} poster={form.poster} onSubmit={() => void save()}
        announce={announcing ? { checked: announce, onChange: setAnnounce } : undefined}
        submitLabel="Add show" busyLabel={form.busyLabel} error={form.error} onClose={() => { if (asksBeforeClosing && form.changed) setDiscardOpen(true); else onOpenChange(false) }}
        group={<SeriesField value={draft.series_id} onChange={form.setSeries} onCreated={form.setCreatedSeries} disabled={form.work !== null} />}
        groupType={form.groupType()} savedTitle={form.initial?.title}
        whenNotice={<SimilarShowsNotice date={draft.date} title={draft.title} time={draft.time} venue={draft.venue.name} city={draft.venue.city} venueId={draft.venue.id} showArtists={draft.lineup} />} />
      <DiscardConfirmDialog open={discardOpen} unsaved={open && form.changed} onOpenChange={setDiscardOpen} subject="show" onDiscard={() => onOpenChange(false)}
        extra={form.createdSeries ? `The group “${form.createdSeries.name}” was created and will stay.` : undefined} />
      {dialog}
    </>
  )
}
