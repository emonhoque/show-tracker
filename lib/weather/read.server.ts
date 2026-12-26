import 'server-only'
import { unstable_cache } from 'next/cache'
import { format } from 'date-fns'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { demoWeather } from '@/lib/demo/weather'
import { DEFAULT_SHOW_HOURS, showEnd, type TimedEntry } from '@/lib/show-lifecycle'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { BOSTON_TZ, showLocalToUTC, zoned } from '@/lib/time'
import { fetchForecastAbroad } from '@/lib/weather/abroad.server'
import type { VenueWhere } from '@/lib/weather/places.server'
import { fetchForecast, ForecastNotRead } from '@/lib/weather/service.server'
import { canHaveForecast, hoursBetween, summarize, type ShowWeather } from '@/lib/weather/show-weather'
import { forecastPlace } from '@/lib/weather/sources.server'

const HOUR = 3_600_000

export interface ShowForWeather {
  date_time: string
  time_local: string | null
  /** The show's venue record; null when the show has none. */
  place: (VenueWhere & { time_zone: string | null }) | null
  schedule: readonly TimedEntry[]
}

/**
 * One place's forecast, shared by everyone. The hour is part of what it is kept under, so an answer is never older than an hour: Next hands
 * out an expired answer once more while it reads the new one, which after a quiet night would be yesterday's forecast. A failure is not kept.
 */
const forecastAt = unstable_cache(
  async (lat: number, lon: number, hour: number) => { void hour; return fetchForecast({ lat, lon }) },
  ['show-weather'], { revalidate: 3600 },
)
/** The same for a city outside the United States, from the other service. Its key is no part of what the answer is kept under. */
const forecastAbroadAt = unstable_cache(
  async (lat: number, lon: number, hour: number) => { void hour; return fetchForecastAbroad({ lat, lon }) },
  ['show-weather-abroad'], { revalidate: 3600 },
)

/**
 * When the show starts where it is played. A venue without a time zone was read as Eastern when the show was saved (lib/time.ts), so its
 * clock is read again in the zone the service gives the place: 8 PM in Denver is 8 PM there. The page prints the same day and clock.
 */
export function startThere(show: Pick<ShowForWeather, 'date_time' | 'time_local' | 'place'>, timeZone: string): number {
  const stored = new Date(show.date_time)
  if (isCalendarTimeZone(show.place?.time_zone) || !isCalendarTimeZone(timeZone) || !/^\d{2}:\d{2}/.test(show.time_local ?? '')) return stored.getTime()
  return showLocalToUTC(format(zoned(stored, BOSTON_TZ), 'yyyy-MM-dd'), show.time_local!.slice(0, 5), timeZone).getTime()
}

/** The weather for the hours of a show, or null whenever there is none to show. Never throws: a missing line is the only sign of a failure. */
export async function readShowWeather(show: ShowForWeather, now: Date = new Date()): Promise<ShowWeather | null> {
  const city = canHaveForecast(show.date_time, now) ? forecastPlace(show.place) : null
  if (!city) return null
  if (isDemoMode()) return demoWeather(show.date_time)
  try {
    const forecast = await (city.abroad ? forecastAbroadAt : forecastAt)(city.lat, city.lon, Math.floor(now.getTime() / HOUR))
    if (!forecast) return null
    const start = startThere(show, forecast.timeZone)
    const length = showEnd(show.date_time, show.schedule, DEFAULT_SHOW_HOURS) - new Date(show.date_time).getTime()
    const hours = hoursBetween(forecast.hours, start, start + length)
    return hours && summarize(hours)
  } catch (error) {
    if (!(error instanceof ForecastNotRead)) console.error('Show weather failed:', error instanceof Error ? error.message : 'unknown')
    return null
  }
}
