'use client'

import { useCallback, useState } from 'react'
import { usePosterPicker } from '@/components/show-editor/use-poster-picker'
import { uploadImage } from '@/lib/image-upload-client'
import type { SeriesRef } from '@/lib/types'
import { sameDraft, type ShowDraft } from '@/lib/show-editor/draft'

/** What Add Show and Edit Show both keep while their form is open: the draft, where it started, the poster, and how saving goes. */
export function useShowForm(start: () => ShowDraft | null) {
  const [draft, setDraft] = useState<ShowDraft | null>(start)
  const [initial, setInitial] = useState<ShowDraft | null>(draft)
  const [error, setError] = useState('')
  const [work, setWork] = useState<'saving' | 'uploading' | null>(null)
  const [createdSeries, setCreatedSeries] = useState<SeriesRef | null>(null)
  const [chosenSeries, setChosenSeries] = useState<SeriesRef | null>(null)
  const poster = usePosterPicker(draft?.poster_url || null, setError)
  // The same function in every render: effects depend on it.
  const change = useCallback((next: (draft: ShowDraft) => ShowDraft) => setDraft((now) => now && next(now)), [])

  return {
    draft, initial, error, work, createdSeries, poster, change, setError, setWork, setCreatedSeries, setInitial,
    /** What the tour or festival field hands back: the group itself comes with it where the list holds it. */
    setSeries: (series_id: string, series?: SeriesRef) => {
      setChosenSeries(series ?? null)
      change((now) => ({ ...now, series_id }))
    },
    /** What kind of group is chosen; `known` is the one the show has. */
    groupType: (known?: SeriesRef | null) => [chosenSeries, known].find((series) => series && series.id === draft?.series_id)?.type ?? null,
    /** Starts over from another draft; what was typed is dropped. */
    restart: (next: ShowDraft | null) => {
      setDraft(next)
      setInitial(next)
      setError('')
      setCreatedSeries(null)
      poster.reset(next?.poster_url || null)
    },
    changed: Boolean(draft && initial && (!sameDraft(draft, initial) || poster.file)),
    /** The address to store: the picked file is sent first, once. */
    storePoster: async (kept: string) => {
      if (!poster.file) return kept
      setWork('uploading')
      return uploadImage('poster', poster.file)
    },
    /** A group made from this form exists even though the show was not saved: said, so nobody makes it twice. */
    failure: (message: string) => setError(createdSeries && createdSeries.id === draft?.series_id
      ? `${message} The group “${createdSeries.name}” was created and is still selected, so saving again adds this show to it.` : message),
    busyLabel: work === 'uploading' ? 'Uploading…' : work === 'saving' ? 'Saving…' : null,
  }
}
