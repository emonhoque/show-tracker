'use client'

// FT-0371: "Did you mean?" under the title of a show. Advice only: the title changes when the member presses "Use this title" and at no
// other time, and saving never waits for an answer. The rules are lib/show-title.ts; this shows what they say, for any show editor.
import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { suggestShowTitle, titleLineup } from '@/lib/show-title'
import type { SeriesType, ShowArtist } from '@/lib/types'

/** Long enough that a word being typed is not commented on. */
const SETTLED_MS = 700

interface TitleSuggestionProps {
  title: string
  /** A title the form opened with: nothing is said about it. */
  savedTitle?: string
  showArtists: readonly ShowArtist[]
  groupType?: SeriesType | null
  disabled?: boolean
  onUse: (title: string) => void
  /** After either answer, when the pressed button is gone: puts the keyboard back in the title. */
  onDone: () => void
}

export function TitleSuggestion({ title, savedTitle, showArtists, groupType, disabled, onUse, onDone }: TitleSuggestionProps) {
  const [settled, setSettled] = useState(title)
  /** The title the member decided to keep. */
  const [kept, setKept] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(title), SETTLED_MS)
    return () => clearTimeout(timer)
  }, [title])

  const suggestion = useMemo(
    () => (settled !== title || title === savedTitle || title === kept ? null : suggestShowTitle({ title, lineup: titleLineup(showArtists), groupType })),
    [settled, title, savedTitle, kept, showArtists, groupType],
  )

  return (
    <>
      <p role="status" data-slot="title-suggestion-status" className="sr-only">{suggestion && `Did you mean ${suggestion}? You can also keep your title.`}</p>
      {suggestion && (
        <div role="group" aria-label="Title suggestion" data-slot="title-suggestion" className="rounded-control border border-border bg-muted px-3 py-2.5">
          <p className="text-xs text-muted-foreground">Did you mean</p>
          <p className="mt-0.5 text-sm font-semibold wrap-anywhere">{suggestion}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => { onUse(suggestion); onDone() }}>Use this title</Button>
            <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => { setKept(title); onDone() }}>Keep mine</Button>
          </div>
        </div>
      )}
    </>
  )
}
