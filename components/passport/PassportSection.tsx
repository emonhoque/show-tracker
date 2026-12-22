import { Suspense } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { readAttendedFacts } from '@/lib/goals.server'
import { buildPassport, type Passport } from '@/lib/passport'
import { countryName } from '@/lib/venue-region'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import './passport.css'

const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** The Concert Passport (FT-0202): the member's own stamps, read on the server with their own session. Nothing is requested by the browser. */
export function PassportSection() {
  return (
    <section className="passport" aria-labelledby="passport-title">
      <h2 id="passport-title" className="passport-title">Passport</h2>
      <Suspense fallback={<Skeleton className="h-24 w-full" />}><PassportBody /></Suspense>
    </section>
  )
}

async function PassportBody() {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return null
  let passport: Passport
  try { passport = buildPassport(await readAttendedFacts(supabase, user.id, new Date())) } catch { return <p className="passport-note">Your passport could not be loaded. Refresh to try again.</p> }
  return <PassportView passport={passport} />
}

export function PassportView({ passport }: { passport: Passport }) {
  const { totals, groups, unplacedVenues } = passport
  if (totals.venues === 0) return <p className="passport-note">Venues you have been to are stamped here after you mark a show as Going and it has passed.</p>
  return (
    <>
      <dl className="passport-totals">
        {([['Venues', totals.venues], ['Cities', totals.cities], ['Regions', totals.regions], ['Countries', totals.countries]] as const).map(([label, value]) => (
          <div key={label}><dd>{value}</dd><dt>{label}</dt></div>
        ))}
      </dl>
      {groups.map((group) => (
        <div key={group.country ?? 'none'} className="passport-country">
          <h3 className="passport-country-name">{group.country ? countryName(group.country) ?? group.country : 'Country not set'}</h3>
          {group.regions.map((region) => (
            <div key={region.region ?? 'none'} className="passport-region">
              {/* A country's only group needs no region heading: Singapore has no regions. */}
              {(region.region || group.regions.length > 1) && <h4 className="passport-region-name">{region.region ?? 'Region not set'}</h4>}
              <ul className="passport-cities">
                {region.cities.map((city) => (
                  <li key={city.key} className="passport-city">
                    <p className="passport-city-head"><span className="passport-city-name">{city.name}</span><span className="passport-meta">{plural(city.visits, 'visit')} · since {dayLabel(city.first)}</span></p>
                    <ul className="passport-venues">
                      {city.venues.map((venue) => (
                        <li key={venue.key}><span>{venue.name}</span><span className="passport-meta">{plural(venue.visits, 'visit')} · {dayLabel(venue.first)}</span></li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ))}
      {unplacedVenues > 0 && <p className="passport-note">{plural(unplacedVenues, 'venue')} without a country yet. They are stamped here and move into place when an administrator sets the country.</p>}
    </>
  )
}
