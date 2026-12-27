// One line of the import and export history in words (V2.2.5). Pure.
import type { Transfer } from '@/lib/data-transfer/client'
import { KINDS } from '@/lib/data-transfer/kinds'

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

export function transferSummary({ direction, kind, rows, counts }: Transfer): { title: string; details: string[] } {
  const count = (key: string) => Number(counts?.[key] ?? 0)
  if (direction === 'export') return { title: `Export: ${plural(rows, KINDS[kind].one, kind)}`, details: ['A file for reading and editing. Nothing in Show Tracker changed.'] }
  if (direction === 'package') {
    const made = [plural(count('shows'), 'show') + ' added', ...(count('updated') ? [`${plural(count('updated'), 'show')} updated`] : [])]
    return { title: `AI import: ${count('shows') || !count('updated') ? made.join(', ') : made[1]}`,
      details: [['venues', 'venue'], ['artists', 'artist'], ['groups', 'group'], ['posters', 'poster']].filter(([key]) => count(key)).map(([key, one]) => `${plural(count(key), `new ${one}`)}`) }
  }
  const parts = [...(count('changed') ? [`${plural(count('changed'), KINDS[kind].one, kind)} changed`] : []), ...(count('created') ? [`${plural(count('created'), KINDS[kind].one, kind)} added`] : [])]
  return { title: `Import: ${parts.join(', ')}`, details: [`${plural(rows, 'row')} in the file`] }
}
