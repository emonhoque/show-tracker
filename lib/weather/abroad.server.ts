import 'server-only'
import { z } from 'zod'
import { answerOf, serviceAnswered } from '@/lib/admin-alerts/services.server'
import { requestProvider } from '@/lib/integrations/request.server'
import type { Coordinates } from '@/lib/weather/places.server'
import { ForecastNotRead, type Forecast } from '@/lib/weather/service.server'

// The one place that talks to Pirate Weather (api.pirateweather.net), for cities outside the United States, which the National Weather
// Service does not cover. It is sent the rounded coordinates of a city, nothing about a show or a member. One request; the free plan has
// 10,000 a month, and a city's answer is shared for an hour (lib/weather/read.server.ts).

const PATIENCE_MS = 5000
/** Its own hourly data is 168 hours with `extend`, more than the National Weather Service names; the page looks as far ahead for both. */
const WANTED = 'units=us&extend=hourly&exclude=currently,minutely,daily,alerts,flags'

/** The service writes -999 where it has no value. */
const known = (value: number | null | undefined, least: number, most: number) => (value != null && value >= least && value <= most ? value : null)
const answer = z.object({ timezone: z.string(), hourly: z.object({ data: z.array(z.object({
  time: z.number().int().positive(),
  temperature: z.number().nullish(),
  precipProbability: z.number().nullish(),
  precipType: z.string().nullish(),
  windSpeed: z.number().nullish(),
})).min(1) }) })

/** The key, on the server only. Without one there are no forecasts abroad, and nothing else changes. */
export const abroadKey = (): string | null => process.env.PIRATE_WEATHER_API_KEY?.trim() || null

/** The forecast of a city abroad, in °F and miles per hour. A failure is thrown, so that it is not kept in its place. */
export async function fetchForecastAbroad({ lat, lon }: Coordinates): Promise<Forecast> {
  const key = abroadKey()
  if (!key) throw new ForecastNotRead('no key')
  const read = await requestProvider({
    provider: 'Pirate Weather',
    // The service takes the key in a header when the address has another word in its place: so no log, error or cache can hold it.
    url: `https://api.pirateweather.net/forecast/key-in-header/${lat},${lon}?${WANTED}`,
    timeoutMs: PATIENCE_MS, parse: (body) => answer.parse(body),
    init: { headers: { apikey: key, Accept: 'application/json' }, cache: 'no-store', redirect: 'error' },
  })
  serviceAnswered('weather_abroad', answerOf(read))
  if (!read.ok) throw new ForecastNotRead(read.failure.kind)
  return {
    timeZone: read.value.timezone,
    hours: read.value.hourly.data.flatMap((hour) => {
      const temperature = known(hour.temperature, -150, 150)
      const chance = known(hour.precipProbability, 0, 1)
      const wind = known(hour.windSpeed, 0, 300)
      // Without its temperature an hour is missing, and a show in it has no forecast.
      return temperature === null ? [] : [{
        at: hour.time * 1000, temperature: Math.round(temperature), chance: chance === null ? null : Math.round(chance * 100),
        wind: wind === null ? null : Math.round(wind), words: hour.precipType === 'none' ? '' : hour.precipType ?? '',
      }]
    }),
  }
}
