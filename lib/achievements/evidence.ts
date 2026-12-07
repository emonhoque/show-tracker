import type { SupabaseClient } from '@supabase/supabase-js'
import type { Award } from '@/lib/achievements/present'
import { showDay } from '@/lib/show-calendar'
import { seriesPath, showPath } from '@/lib/show-share'

// ---------------------------------------------------------------------------
// Names and links for the evidence stored with an award (MAINT-12 §5.2), read with the member's own session, so a
// record they cannot see stays unnamed. Evidence is representative, not exhaustive: it shows what demonstrates the
// award, never every qualifying record, and never another member.
// ---------------------------------------------------------------------------

export interface EvidenceLabel {
  label: string
  /** Eastern date for a show. */
  detail?: string
  href: string
}

export type EvidenceLabels = Record<string, EvidenceLabel>

type Kind = 'shows' | 'artist' | 'venue' | 'group' | 'merch'

const MAX_IDS = 400

/** Resolves every id referenced by the awards' evidence; ids that cannot be read are left out. */
export async function resolveEvidence(supabase: SupabaseClient, awards: readonly Award[]): Promise<EvidenceLabels> {
  const ids: Record<Kind, Set<string>> = { shows: new Set(), artist: new Set(), venue: new Set(), group: new Set(), merch: new Set() }
  for (const award of awards) {
    const evidence = award.evidence
    if (!evidence) continue
    evidence.shows?.forEach((id) => ids.shows.add(id))
    evidence.merch?.forEach((id) => ids.merch.add(id))
    if (evidence.artist) ids.artist.add(evidence.artist)
    if (evidence.venue) ids.venue.add(evidence.venue)
    if (evidence.group) ids.group.add(evidence.group)
  }
  const list = (kind: Kind) => [...ids[kind]].slice(0, MAX_IDS)
  const labels: EvidenceLabels = {}
  const read = async <T extends { id: string }>(table: string, columns: string, kind: Kind, label: (row: T) => EvidenceLabel) => {
    const wanted = list(kind)
    if (!wanted.length) return
    const { data, error } = await supabase.from(table).select(columns).in('id', wanted)
    if (error || !data) return
    for (const row of data as unknown as T[]) labels[row.id] = label(row)
  }
  await Promise.all([
    read<{ id: string; title: string | null; date_time: string }>('shows', 'id, title, date_time', 'shows',
      (row) => ({ label: row.title?.trim() || 'Untitled show', detail: showDay(row.date_time), href: showPath(row.id) })),
    read<{ id: string; artist_name: string }>('artists', 'id, artist_name', 'artist',
      (row) => ({ label: row.artist_name, href: `/artists/${row.id}` })),
    read<{ id: string; name: string }>('venues', 'id, name', 'venue', (row) => ({ label: row.name, href: `/venues/${row.id}` })),
    read<{ id: string; name: string }>('show_series', 'id, name', 'group', (row) => ({ label: row.name, href: seriesPath(row.id) })),
    read<{ id: string; name: string | null; artist_name: string | null }>('merch_items', 'id, name, artist_name', 'merch',
      (row) => ({ label: [row.artist_name, row.name].filter(Boolean).join(' · ') || 'Merch item', href: '/my-profile/merch' })),
  ])
  return labels
}
