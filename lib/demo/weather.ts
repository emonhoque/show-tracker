// Demo Mode only (TD-01b): made-up weather for a show page. The demo asks no outside service, so the numbers come from the show itself:
// the same for every visitor, right for the season, and different from one day of a festival to the next.
import type { ShowWeather } from '@/lib/weather/show-weather'

/** A mild evening in each month, °F. */
const EVENINGS = [34, 36, 43, 53, 63, 72, 78, 77, 69, 58, 48, 39]
const DAYS = [{ warmer: 0, chance: 10, wind: null }, { warmer: 4, chance: 0, wind: null }, { warmer: -3, chance: 60, wind: null }, { warmer: -2, chance: 20, wind: 25 }]

export function demoWeather(dateTime: string): ShowWeather {
  const date = new Date(dateTime)
  const day = DAYS[Math.floor(date.getTime() / 86_400_000) % DAYS.length]
  const high = EVENINGS[date.getUTCMonth()] + day.warmer
  return { low: high - 7, high, chance: day.chance, falling: high <= 32 ? 'snow' : 'rain', wind: day.wind }
}
