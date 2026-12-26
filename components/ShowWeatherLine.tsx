'use client'

// The forecast for the hours of an upcoming show, one line among its facts (FT-0393). It is asked for once the page is there, so the page
// never waits for it, and again every hour the page stays open. The page puts it only where a forecast is expected, so its room is kept
// while it is on its way and nothing moves when it arrives. Without one after all (no connection, a failure) the row goes, at once and
// without a movement of its own. It is not among the answers a device keeps (lib/kept/policy.ts) and not in the offline copy, so an old
// forecast is never shown as today's.

import { Fragment, useEffect, useState } from 'react'
import { CloudRain, CloudSnow, Thermometer, Wind } from 'lucide-react'
import { WET_CHANCE, weatherWords, type ShowWeather } from '@/lib/weather/show-weather'

function Picture({ weather: { chance, falling, wind } }: { weather: ShowWeather }) {
  if (chance !== null && chance >= WET_CHANCE) return falling === 'snow' ? <CloudSnow aria-hidden="true" /> : <CloudRain aria-hidden="true" />
  return wind === null ? <Thermometer aria-hidden="true" /> : <Wind aria-hidden="true" />
}

/** "70% chance of rain" as a whole, with the words a narrow line can leave out marked (shows.css). */
function Part({ text }: { text: string }) {
  const [before, after] = text.split('chance of ')
  return <span className="show-hero-weather-part">{before}{after && <span className="show-hero-weather-aside">chance of </span>}{after}</span>
}

export function ShowWeatherLine({ showId, now }: { showId: string; now: Date }) {
  /** Undefined while the first answer is on its way, null when there is no forecast. */
  const [weather, setWeather] = useState<ShowWeather | null>()
  const hour = Math.floor(now.getTime() / 3_600_000)

  useEffect(() => {
    const request = new AbortController()
    fetch(`/api/shows/${showId}/weather`, { signal: request.signal })
      .then(async (response) => (response.ok ? (await response.json() as { weather: ShowWeather | null }).weather : null))
      .catch(() => null)
      .then((read) => { if (!request.signal.aborted) setWeather(read) })
    return () => request.abort()
  }, [showId, hour])

  if (weather === null) return null
  return (
    <p className="show-hero-weather">
      {weather && (
        <>
          <Picture weather={weather} />
          <span className="show-hero-weather-text" data-long={weather.wind === null && weather.falling !== 'rain or snow' ? undefined : ''}>
            <span className="sr-only">Forecast: </span>
            {weatherWords(weather).map((part, index) => <Fragment key={part}>{index > 0 && ' · '}<Part text={part} /></Fragment>)}
          </span>
        </>
      )}
    </p>
  )
}
