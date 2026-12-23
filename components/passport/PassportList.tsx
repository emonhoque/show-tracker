import type { Passport } from '@/lib/passport'
import { countryName } from '@/lib/venue-region'
import './passport.css'

const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** The Concert Passport (FT-0202) as a plain list: the same stamps as the booklet, by country, region and city. */
export function PassportList({ passport }: { passport: Passport }) {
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
                    <p className="passport-city-head"><span className="passport-city-name">{city.name}</span><span className="passport-meta">{plural(city.visits, 'visit')} · since {dayLabel(city.venues[0].shows[0].printed)}</span></p>
                    <ul className="passport-venues">
                      {city.venues.map((venue) => (
                        <li key={venue.key}><span>{venue.name}</span><span className="passport-meta">{plural(venue.visits, 'visit')} · {dayLabel(venue.shows[0].printed)}</span></li>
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
