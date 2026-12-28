'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { useStudioHost } from '@/components/studio/StudioHost'
import { ChipGroup } from '@/components/ui/chip'
import { SearchField } from '@/components/ui/search-field'
import { problemOf } from '@/lib/studio/client'
import { actKey, FESTIVAL_LIMITS, isOnBill, type FestivalDocument, type Found } from '@/lib/studio/festival'

const PAUSE_MS = 260
const OWN = 4
const IDEAS = 14
const times = (n: number) => (n === 1 ? 'Seen once' : n === 2 ? 'Seen twice' : `Seen ${n} times`)

/**
 * Adds artists to the bill. The member's own artists and bucket list answer at once, the music service a moment later, and what was typed can always be
 * added as it is, so an artist nobody knows, or one that does not exist, is no problem.
 */
export function ArtistSearch({ festival, seen, wanted, full, onAdd }: { festival: FestivalDocument; seen: ReadonlyArray<Found & { times: number }>; wanted: readonly Found[]; full: boolean; onAdd: (found: Found) => void }) {
  const { store } = useStudioHost(), [query, setQuery] = useState(''), [answer, setAnswer] = useState<{ query: string; found: Found[]; lost?: string }>({ query: '', found: [] }), field = useRef<HTMLInputElement>(null)
  const typed = query.trim().replace(/\s+/g, ' ').slice(0, FESTIVAL_LIMITS.artist), key = actKey(typed)
  useEffect(() => {
    if (key.length < 2) return
    const gone = new AbortController(), timer = setTimeout(() => {
      void store.search(typed, gone.signal).then((found) => { if (!gone.signal.aborted) setAnswer({ query: key, found }) }).catch((error) => { if (!gone.signal.aborted) setAnswer({ query: key, found: [], lost: problemOf(error) === 'offline' ? 'No connection, so only your own artists are shown.' : 'Other artists cannot be looked up right now. Add the name as you typed it.' }) })
    }, PAUSE_MS)
    return () => { clearTimeout(timer); gone.abort() }
  }, [store, key, typed])

  const options = useMemo(() => {
    if (!key) return []
    const own = [...seen.map((one) => ({ ...one, why: times(one.times) })), ...wanted.map((one) => ({ ...one, why: 'On your bucket list' }))].filter(({ name }) => actKey(name).includes(key)).slice(0, OWN)
    const all = new Map<string, Found & { why: string }>()
    for (const one of [...own, ...(answer.query === key ? answer.found.map((found) => ({ ...found, why: '' })) : [])]) if (!all.has(actKey(one.name))) all.set(actKey(one.name), one)
    const list = [...all.values()]
    return all.has(key) ? list : [...list, { name: typed, why: 'Add it as you typed it' }]
  }, [answer, key, seen, typed, wanted])
  const ideas = useMemo(() => [...seen, ...wanted].filter((one, i, all) => !isOnBill(festival, one.name) && all.findIndex(({ name }) => actKey(name) === actKey(one.name)) === i).slice(0, IDEAS), [festival, seen, wanted])
  const add = (found: Found) => { onAdd(found); setQuery(''); field.current?.focus() }

  if (full) return null
  return (
    <div className="st-search">
      <SearchField ref={field} label="Add an artist" placeholder="Add any artist" value={query} onValueChange={setQuery} maxLength={FESTIVAL_LIMITS.artist} enterKeyHint="done" autoCapitalize="words"
        onKeyDown={(event) => { if (event.key === 'Enter' && key) { event.preventDefault(); const same = options.find(({ name }) => actKey(name) === key); if (same && !isOnBill(festival, same.name)) add(same) } }} />
      {key ? (
        <ul className="st-found">
          {options.map((one) => { const there = isOnBill(festival, one.name); return <li key={actKey(one.name)}><button type="button" disabled={there} onClick={() => add(one)}><span><b>{one.name}</b>{(there || one.why) && <small>{there ? 'On the bill' : one.why}</small>}</span>{!there && <Plus aria-hidden="true" />}</button></li> })}
          {answer.query === key && answer.lost && <li className="st-none">{answer.lost}</li>}
        </ul>
      ) : ideas.length > 0 && (
        <ChipGroup label="Artists from your shows and bucket list" scroll>{ideas.map((one) => <button key={one.name} type="button" className="st-idea" onClick={() => onAdd(one)}><Plus aria-hidden="true" />{one.name}</button>)}</ChipGroup>
      )}
    </div>
  )
}
