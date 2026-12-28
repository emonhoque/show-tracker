'use client'

// The time zone a venue form offers (V2.3.1): filled in where the place leaves one answer, and a short choice where it leaves several.
import { Button } from '@/components/ui/button'
import { readResponse } from '@/lib/read-response'
import type { ZoneSuggestion } from '@/lib/venue-time-zone.server'

export type { ZoneSuggestion }

export async function askTimeZone(venue: { city: string; region: string; country: string; id?: string | null }, signal?: AbortSignal): Promise<ZoneSuggestion> {
  const { suggestion } = await readResponse<{ suggestion?: ZoneSuggestion }>(await fetch('/api/venues/suggest-time-zone', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ city: venue.city, region: venue.region, country: venue.country, venue_id: venue.id || null }),
  }), 'No time zone could be suggested. Choose one from the list.')
  if (!suggestion) throw new Error('No time zone could be suggested. Choose one from the list.')
  return suggestion
}

/** What was found, below the field; `onChoose` takes one of several answers. */
export function ZoneSuggestionNote({ suggestion, disabled, onChoose }: { suggestion: ZoneSuggestion | null; disabled?: boolean; onChoose: (zone: string) => void }) {
  return (
    <div role="status" className="grid gap-2 empty:hidden">
      {suggestion && <p className="text-xs text-muted-foreground">{suggestion.note}</p>}
      {suggestion && suggestion.options.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {suggestion.options.map(({ zone, why }) => (
            <li key={zone} className="min-w-0">
              <Button type="button" variant="outline" size="sm" disabled={disabled} className="h-auto whitespace-normal text-left" onClick={() => onChoose(zone)}>{why} <span className="text-muted-foreground">{zone.replaceAll('_', ' ')}</span></Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
