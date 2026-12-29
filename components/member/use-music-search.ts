'use client'

import { useEffect, useState } from 'react'
import { looksLikeLink } from '@/lib/artist-link-input'
import { failureText } from '@/lib/failure-text'
import type { HallMusic, MusicCategory } from '@/lib/hall-of-fame'
import type { MusicResults } from '@/lib/music-picks.server'

const ROUTE = '/api/profile/hall-of-fame/music'
const PAUSE_MS = 300
/** Fewer letters than this name nothing in particular. */
export const SEARCH_FROM = 2

/**
 * What the words in the search field find among the application's own music, or what a pasted Spotify link names (FT-0389). `null` while there is
 * nothing to look up; otherwise `results` when it is answered, or `error`. A later text always replaces an earlier answer.
 */
export function useMusicSearch(category: MusicCategory | null, text: string): { waiting: boolean; results: MusicResults | null; error: string } | null {
  const query = text.trim()
  const wanted = category && query.length >= SEARCH_FROM ? `${category}|${query}` : null
  const [answer, setAnswer] = useState<{ for: string; results: MusicResults | null; error: string } | null>(null)
  useEffect(() => {
    if (!wanted || !category) return
    const abort = new AbortController()
    const link = looksLikeLink(query)
    const timer = setTimeout(async () => {
      try {
        const response = link
          ? await fetch(ROUTE, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category, link: query }), signal: abort.signal })
          : await fetch(`${ROUTE}?${new URLSearchParams({ category, q: query })}`, { cache: 'no-store', signal: abort.signal })
        const body = await response.json().catch(() => ({})) as Partial<MusicResults> & { entry?: HallMusic; error?: string }
        if (!response.ok) throw new Error(body.error || 'That did not work. Try again.')
        if (!abort.signal.aborted) setAnswer({ for: wanted, results: link ? { entries: body.entry ? [body.entry] : [], releases: [] } : body as MusicResults, error: '' })
      } catch (caught) {
        if (!abort.signal.aborted) setAnswer({ for: wanted, results: null, error: failureText(caught, 'That did not work. Try again.') })
      }
    }, link ? 0 : PAUSE_MS)
    return () => { clearTimeout(timer); abort.abort() }
  }, [wanted, category, query])
  if (!wanted) return null
  return answer?.for === wanted ? { waiting: false, results: answer.results, error: answer.error } : { waiting: true, results: null, error: '' }
}
