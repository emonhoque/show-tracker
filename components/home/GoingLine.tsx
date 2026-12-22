'use client'

import { Suspense, use } from 'react'
import { Avatar } from '@/components/ui/avatar'
import { selectAttendeeNames } from '@/lib/attendee-names'
import type { GoingByShow, Loaded } from '@/lib/dashboard/types'

interface GoingLineProps {
  going: Promise<Loaded<GoingByShow>>
  /** One show, or the dates of a festival still ahead. */
  showIds: readonly string[]
  /** Names before "and 3 others". */
  limit?: number
  avatars?: boolean
}

const FACES = 5

/** "Omar, Priya and 2 others are going": the other members. Extra by nature, so a failed read leaves the line out and nothing else. */
export function GoingLine(props: GoingLineProps) {
  return <Suspense fallback={<span className="home-going" aria-hidden="true">&nbsp;</span>}><Names {...props} /></Suspense>
}

function Names({ going, showIds, limit = 3, avatars = false }: GoingLineProps) {
  const result = use(going)
  if (!result.ok) return null
  const people = [...new Map(showIds.flatMap((id) => result.value[id] ?? []).map((person) => [person.id, person])).values()]
  if (people.length === 0) return null
  // One more name is no longer than "and 1 other".
  const { names, more } = selectAttendeeNames(people.map((person) => person.name), people.length, people.length === limit + 1 ? limit + 1 : limit)
  const line = more > 0 ? `${names.join(', ')} and ${more} others` : names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return (
    <span className="home-going">
      {avatars && <span className="home-faces" aria-hidden="true">{people.slice(0, FACES).map((person) => <Avatar key={person.id} name={person.name} url={person.avatarUrl} size={28} />)}</span>}
      <span>{line} {people.length === 1 ? 'is' : 'are'} going</span>
    </span>
  )
}
