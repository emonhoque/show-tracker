import 'server-only'
import { z } from 'zod'
import { answerOf, serviceAnswered } from '@/lib/admin-alerts/services.server'
import { requestProvider } from '@/lib/integrations/request.server'
import type { Coordinates } from '@/lib/weather/places.server'
import type { ForecastHour } from '@/lib/weather/show-weather'

// The one place that talks to the National Weather Service (api.weather.gov; public domain, no key). It is sent the rounded coordinates of
// a US city and the application's name, nothing about a show or a member. Two requests: the place, then the hourly forecast it names.

const HOST = 'https://api.weather.gov'
/** For both requests together. The page is not waiting, but nobody looks for a line that comes later than this. */
const PATIENCE_MS = 5000
/** The place's answer names the next address, so only this shape is followed. */
const HOURLY = /^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/-?\d+,-?\d+\/forecast\/hourly$/

const pointAnswer = z.object({ properties: z.object({ forecastHourly: z.string().regex(HOURLY), timeZone: z.string() }) })
const hourlyAnswer = z.object({ properties: z.object({ periods: z.array(z.object({
  startTime: z.iso.datetime({ offset: true }),
  temperature: z.number(),
  temperatureUnit: z.enum(['F', 'C']),
  probabilityOfPrecipitation: z.object({ value: z.number().min(0).max(100).nullable() }).nullish(),
  windSpeed: z.string().nullish(),
  shortForecast: z.string().nullish(),
})).min(1) }) })

/** The hourly forecast of one place, and the time zone the service gives it. */
export interface Forecast { timeZone: string; hours: ForecastHour[] }

/** The service asks every caller to say who it is: the application and its public address, which Vercel supplies; never a person. */
export function userAgent(env: Record<string, string | undefined> = process.env): string {
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim().toLowerCase()
  return host && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? `Show Tracker (https://${host})` : 'Show Tracker'
}

/** The service gave no usable answer; the request has already logged why (lib/integrations/request.server.ts). */
export class ForecastNotRead extends Error {}

/** The forecast, null for a place the service does not cover. A failure is thrown, so that it is not kept in its place. */
export async function fetchForecast({ lat, lon }: Coordinates): Promise<Forecast | null> {
  const signal = AbortSignal.timeout(PATIENCE_MS)
  const ask = async <T>(url: string, answer: z.ZodType<T>) => {
    const read = await requestProvider({
      provider: 'National Weather Service', url, timeoutMs: PATIENCE_MS, parse: (body) => answer.parse(body),
      init: { headers: { 'User-Agent': userAgent(), Accept: 'application/geo+json' }, cache: 'no-store', redirect: 'error', signal },
    })
    serviceAnswered('weather', answerOf(read))
    return read
  }
  const point = await ask(`${HOST}/points/${lat},${lon}`, pointAnswer)
  if (!point.ok && point.failure.kind === 'not_found') return null
  if (!point.ok) throw new ForecastNotRead(point.failure.kind)
  const place = point.value.properties
  const hourly = await ask(place.forecastHourly, hourlyAnswer)
  if (!hourly.ok) throw new ForecastNotRead(hourly.failure.kind)
  const { periods } = hourly.value.properties
  return {
    timeZone: place.timeZone,
    hours: periods.map((period) => ({
      at: Date.parse(period.startTime),
      temperature: Math.round(period.temperatureUnit === 'C' ? period.temperature * 1.8 + 32 : period.temperature),
      chance: period.probabilityOfPrecipitation?.value ?? null,
      wind: strongest(period.windSpeed),
      words: period.shortForecast ?? '',
    })),
  }
}

/** "15 mph" and "10 to 20 mph": the highest number. */
function strongest(speed: string | null | undefined): number | null {
  const numbers = speed?.endsWith('mph') ? speed.match(/\d+/g) : null
  return numbers ? Math.max(...numbers.map(Number)) : null
}
