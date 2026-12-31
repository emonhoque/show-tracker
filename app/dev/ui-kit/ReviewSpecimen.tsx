'use client'

import { useState } from 'react'
import type { AttendanceRequest } from '@/components/ArtistsSeen'
import { ReviewCard } from '@/components/home/ReviewCard'
import { Button } from '@/components/ui/button'
import type { ReviewPrompt } from '@/lib/attendance-review/trigger'

/*
 * The review after a show (FT-0074) as Home has it: the card, the sheet it opens and the questions in it, answered here in the browser. Synthetic data
 * only. Add merch opens the real editor, which would ask the application for the member's shows.
 */

const NAMES = ['Example Headliner', 'Sample Support Act', 'The Local Fixture', 'Placeholder Parade', 'Mock Orchestra', 'Demo Choir', 'Synthetic Youth', 'Fixture Fields', 'Stand-in Society', 'Draft Dodgers', 'Specimen Club', 'Dummy Rotation', 'Test Pattern', 'Null Island']

const prompt = (days: ReviewPrompt['shows'], festival: boolean): ReviewPrompt => ({
  shows: days, festival, window: { opensAt: '', startsAt: '', endsAt: '', closesAt: '' } as unknown as ReviewPrompt['window'], dueAt: '', notifyUntil: '', cardUntil: '', editionKey: days[0].id, dedupeKey: `kit:${days[0].id}`,
})
const CLUB = [prompt([{ id: 'kit-club', title: 'Example Headliner: Winter Tour', date_time: '2026-11-28T01:00:00Z' }], false)]
const FESTIVAL = [prompt([1, 2].map((day) => ({ id: `kit-day-${day}`, title: `Placeholder Fest: Day ${day}`, date_time: `2026-11-2${day}T18:00:00Z` })), true)]

/** Answers the review's requests for one show with this many acts, and remembers what was saved until the specimen is shown again. */
function kitServer(acts: number): AttendanceRequest {
  const names = NAMES.slice(0, acts)
  const saved: { picked: string[] | null; night: string | null; ticket: boolean } = { picked: null, night: null, ticket: false }
  const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
  const set = (index: number) => ({ key: `kit-${index}`, entryIds: [`kit-${index}`], artists: [names[index]], tag: null, b2b: false })
  return async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    const method = init?.method ?? 'GET'
    if (url.endsWith('/set-of-the-night')) {
      if (method !== 'GET') saved.night = method === 'PUT' ? body.entryIds[0] : null
      const seen = names.map((_, index) => index).filter((index) => !saved.picked || saved.picked.includes(`kit-${index}`))
      const mine = saved.night && set(Number(saved.night.slice(4)))
      return answer({ lineupRevision: 1, eligible: true, choices: seen.map(set), mine: mine && { entryIds: mine.entryIds, label: mine.artists[0], state: 'current', set: mine }, picks: [] })
    }
    if (url.endsWith('/ticket/price')) return answer({ question: saved.ticket ? null : { endpoint: '/kit/costs', name: 'Placeholder Fest', festival: acts > 4, costs: [] } })
    if (url.endsWith('/costs')) { saved.ticket = true; return answer([]) }
    if (url.startsWith('/api/merch')) return answer({ pagination: { total: 0 } })
    if (url.endsWith('/preview')) return answer({ badges: [] })
    if (url.endsWith('/attendance')) {
      if (method === 'PUT') { saved.picked = body.custom ? body.entryIds : null; return answer({ stateVersion: 2 }) }
      return answer({
        eligible: true, custom: saved.picked !== null, lineupRevision: 1, stateVersion: 1, artists: [],
        performances: names.map((name, index) => ({
          key: `kit-${index}`, entryIds: [`kit-${index}`], artists: [name], tag: null, b2b: false, billing: index === 0 ? 'Headliner' : 'Support', note: null,
          selected: !saved.picked || saved.picked.includes(`kit-${index}`), isNew: false, planned: acts > 4 && index % 3 === 0, startsAt: null, stage: null,
        })),
      })
    }
    if (/^\/api\/shows\/[^/]+$/.test(url)) return answer({ lineup_revision: 1, show_artists: names.map((artist, index) => ({ artist, position: index === 0 ? 'Headliner' : 'Support', entry_id: `kit-${index}`, spotify_id: '', spotify_url: '' })) })
    return answer({ status: 'confirmed' })
  }
}

function Again({ prompts, acts }: { prompts: ReviewPrompt[]; acts: number }) {
  const [kit, setKit] = useState(() => ({ turn: 0, request: kitServer(acts) }))
  return (
    <div className="space-y-2">
      <ReviewCard key={kit.turn} prompts={prompts} request={kit.request} />
      <Button type="button" variant="ghost" size="sm" onClick={() => setKit((current) => ({ turn: current.turn + 1, request: kitServer(acts) }))}>Start again</Button>
    </div>
  )
}

export const ReviewSpecimen = () => <div className="grid gap-4"><Again prompts={CLUB} acts={3} /><Again prompts={FESTIVAL} acts={14} /></div>
