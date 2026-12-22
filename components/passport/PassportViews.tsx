'use client'

import { useRef } from 'react'
import { PassportBooklet } from '@/components/passport/PassportBooklet'
import { PassportList } from '@/components/passport/PassportList'
import { usePassportList } from '@/components/passport/use-passport-view'
import { Button } from '@/components/ui/button'
import type { Passport } from '@/lib/passport'
import type { PassportHolder, PlannedVenue } from '@/lib/passport-book'
import './booklet.css'

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** The Passport page (FT-0202): the booklet, or the same stamps as a plain list. The choice is remembered on this device. */
export function PassportViews({ accountId, passport, planned, holder }: { accountId: string; passport: Passport; planned: PlannedVenue[]; holder: PassportHolder }) {
  const [list, setList] = usePassportList()
  // The page the booklet was open at, for the way back from the list.
  const openAt = useRef<number | null>(null)
  const { venues, cities, regions, countries } = passport.totals
  return (
    <div className="pb">
      <div className="pb-top">
        <p>{list ? '' : venues === 0 ? 'No stamps yet' : [plural(venues, 'venue'), plural(cities, 'city', 'cities'), ...(regions ? [plural(regions, 'region')] : []), ...(countries ? [plural(countries, 'country', 'countries')] : [])].join(', ')}</p>
        <Button type="button" variant="ghost" onClick={() => setList(!list)}>{list ? 'Show as booklet' : 'Show as list'}</Button>
      </div>
      {list
        ? <section className="passport" aria-label="Passport list"><h2 className="sr-only">Venues by place</h2><PassportList passport={passport} /></section>
        : <PassportBooklet accountId={accountId} passport={passport} planned={planned} holder={holder} openAt={openAt} />}
    </div>
  )
}
