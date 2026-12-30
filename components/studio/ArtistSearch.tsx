'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { useRail } from '@/components/journal/Rail'
import { useStudioHost } from '@/components/studio/StudioHost'
import { ChipGroup } from '@/components/ui/chip'
import { SearchField } from '@/components/ui/search-field'
import { problemOf } from '@/lib/studio/client'
import { actKey, FESTIVAL_LIMITS, type FestivalDocument, type Found } from '@/lib/studio/festival'

const PAUSE_MS = 260
const OWN = 4
const IDEAS = 14
const onBill = (n = 0) => (n > 1 ? `On the bill ${n} times` : n ? 'On the bill' : '')
const times = (n: number) => (n === 1 ? 'Seen once' : n === 2 ? 'Seen twice' : `Seen ${n} times`)

/**
 * Adds artists to the bill. The member's own artists and bucket list answer at once, the music service a moment later, and what was typed can always be
 * added as it is, so an artist nobody knows, or one that does not exist, is no problem. Whoever is on the bill is still offered: a festival may have the
 * same artist as often as the member likes. `children` stand in place of the ideas while nothing is typed.
 */
export function ArtistSearch({ festival, seen, wanted, full, onAdd, label = 'Add an artist', placeholder = 'Add any artist', children }: { label?: string; placeholder?: string; children?: ReactNode; festival: FestivalDocument; seen: ReadonlyArray<Found & { times: number }>; wanted: readonly Found[]; full: boolean; onAdd: (found: Found) => void }) {
  const { store } = useStudioHost(), [query, setQuery] = useState(''), [answer, setAnswer] = useState<{ query: string; found: Found[]; lost?: string }>({ query: '', found: [] }), field = useRef<HTMLInputElement>(null), { hold } = useRail(seen)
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
  const ideas = useMemo(() => [...seen, ...wanted].filter((one, i, all) => all.findIndex(({ name }) => actKey(name) === actKey(one.name)) === i).slice(0, IDEAS), [seen, wanted])
  const sets = useMemo(() => { const all = new Map<string, number>(); for (const { name } of festival.acts.flatMap(({ artists }) => artists)) all.set(actKey(name), (all.get(actKey(name)) ?? 0) + 1); return all }, [festival.acts])
  const add = (found: Found) => { onAdd(found); setQuery(''); field.current?.focus() }

  if (full) return null
  return (
    <div className="st-search">
      <SearchField ref={field} label={label} placeholder={placeholder} value={query} onValueChange={setQuery} maxLength={FESTIVAL_LIMITS.artist} enterKeyHint="done" autoCapitalize="words"
        onKeyDown={(event) => { if (event.key === 'Enter' && key) { event.preventDefault(); const same = options.find(({ name }) => actKey(name) === key); if (same) add(same) } }} />
      {key ? (
        <ul className="st-found">
          {options.map((one) => { const why = onBill(sets.get(actKey(one.name))) || one.why; return <li key={actKey(one.name)}><button type="button" onClick={() => add(one)}><span><b>{one.name}</b>{why && <small>{why}</small>}</span><Plus aria-hidden="true" /></button></li> })}
          {answer.query === key && answer.lost && <li className="st-none">{answer.lost}</li>}
        </ul>
      ) : children !== undefined ? children : ideas.length > 0 && (
        <ChipGroup ref={hold} label="Artists from your shows and bucket list" scroll>{ideas.map((one) => <button key={one.name} type="button" className="st-idea" onClick={() => onAdd(one)}><Plus aria-hidden="true" />{one.name}</button>)}</ChipGroup>
      )}
    </div>
  )
}
