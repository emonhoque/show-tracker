// The forecast for the hours of a show (FT-0393): which hours they are, what they come to, and the words on the show page. Pure and
// client-safe; the service is read in lib/weather/service.server.ts.

import { hasShowStarted } from '@/lib/attendance'
import { DEFAULT_SHOW_HOURS } from '@/lib/show-lifecycle'

const HOUR = 3_600_000
/** The service names 156 hours, six and a half days, and the first of them can be a few hours old when it is asked. */
const FORECAST_HOURS = 153
/** From here the wind is worth a word (miles per hour): the service calls it windy, and tents and flags notice. */
export const STRONG_WIND_MPH = 20
/** From this chance the line's picture is rain or snow. */
export const WET_CHANCE = 30

export type Falling = 'rain' | 'snow' | 'rain or snow'
/** One hour of the forecast: its start in milliseconds, °F, percent, mph and the service's few words ("Rain Showers Likely"). */
export interface ForecastHour { at: number; temperature: number; chance: number | null; wind: number | null; words: string }
export interface ShowWeather { low: number; high: number; chance: number | null; falling: Falling; /** Only when it is strong. */ wind: number | null }

/** Whether the service's hours reach a show: it has not begun, and a show of the usual length ends inside them. */
export function canHaveForecast(dateTime: string, now: Date): boolean {
  return !hasShowStarted(dateTime, now) && new Date(dateTime).getTime() - now.getTime() <= (FORECAST_HOURS - DEFAULT_SHOW_HOURS) * HOUR
}

/** The hours from `from` to `to`, or null unless the forecast covers every one of them. */
export function hoursBetween(hours: readonly ForecastHour[], from: number, to: number): ForecastHour[] | null {
  const during = hours.filter((hour) => hour.at < to && hour.at + HOUR > from).sort((a, b) => a.at - b.at)
  if (during.length === 0 || during[0].at > from || during[during.length - 1].at + HOUR < to) return null
  return during.every((hour, index) => index === 0 || hour.at - during[index - 1].at === HOUR) ? during : null
}

const most = (values: ReadonlyArray<number | null>): number | null => {
  const known = values.filter((value) => value !== null)
  return known.length > 0 ? Math.max(...known) : null
}

/** What falls, if anything does. Where the forecast names nothing, frost all evening means snow. */
function falling(hours: readonly ForecastHour[], high: number): Falling {
  const words = hours.map((hour) => hour.words)
  const mixed = words.some((text) => /sleet|wintry/i.test(text))
  const snow = mixed || words.some((text) => /snow|flurr|blizzard/i.test(text))
  const rain = mixed || words.some((text) => /rain|drizzle|storm/i.test(text) || (/shower/i.test(text) && !/snow/i.test(text)))
  if (snow && rain) return 'rain or snow'
  return snow || (!rain && high <= 32) ? 'snow' : 'rain'
}

export function summarize(hours: readonly ForecastHour[]): ShowWeather {
  const temperatures = hours.map((hour) => hour.temperature)
  const high = Math.max(...temperatures)
  const wind = most(hours.map((hour) => hour.wind))
  return {
    low: Math.min(...temperatures), high, chance: most(hours.map((hour) => hour.chance)), falling: falling(hours, high),
    wind: wind !== null && wind >= STRONG_WIND_MPH ? wind : null,
  }
}

/** "59 to 68°F · 40% chance of rain · wind 25 mph", in its parts. */
export function weatherWords({ low, high, chance, falling: what, wind }: ShowWeather): string[] {
  return [
    low === high ? `${low}°F` : `${low} to ${high}°F`,
    ...(chance === null ? [] : [`${chance}% chance of ${what}`]),
    ...(wind === null ? [] : [`wind ${wind} mph`]),
  ]
}
