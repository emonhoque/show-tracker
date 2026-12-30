import type { SupabaseClient } from '@supabase/supabase-js'
import type { Award } from '@/lib/achievements/present'
import { evidenceRecords, type QualifyingRecords, type RecordKind } from '@/lib/achievements/qualifying'
import { artistPath, memberPath, venuePath } from '@/lib/entities'
import { hasFeature } from '@/lib/feature-access.server'
import { showDay } from '@/lib/show-calendar'
import { seriesPath, showPath } from '@/lib/show-share'
import { logStatisticsError, readAll, readAttendanceMembers, readChunks } from '@/lib/statistics-read'

export interface EvidenceLabel {
  label: string
  /** Eastern date for a show. */
  detail?: string
  href: string
}

export type EvidenceLabels = Record<string, EvidenceLabel>

/** Resolves stored and current owner-only references in the same batches under the viewer's session. */
export async function resolveEvidence(supabase: SupabaseClient, awards: readonly Award[], current: QualifyingRecords): Promise<EvidenceLabels> {
  const ids: Record<RecordKind, Set<string>> = {
    shows: new Set(), artist: new Set(), venue: new Set(), group: new Set(), merch: new Set(), member: new Set(),
  }
  for (const award of awards) {
    for (const record of [...evidenceRecords(award.evidence), ...(current[award.id] ?? [])]) {
      if ('id' in record) ids[record.kind].add(record.id)
    }
  }
  const labels: EvidenceLabels = {}
  const read = async <T extends { id: string }>(table: string, columns: string, kind: RecordKind, label: (row: T) => EvidenceLabel) => {
    // A part that fails leaves only its own names out.
    await readChunks([...ids[kind]], async (chunk) => {
      try {
        const rows = await readAll<T>((from, to) => supabase.from(table).select(columns, { count: 'exact' })
          .in('id', chunk).order('id').range(from, to).overrideTypes<T[], { merge: false }>(), (row) => row.id)
        for (const row of rows) labels[row.id] = label(row)
      } catch (error) {
        logStatisticsError('achievement details', error)
      }
    })
  }
  const readMembers = async () => {
    try {
      const members = await readAttendanceMembers(supabase, [...ids.member].map((user_id) => ({ user_id })))
      for (const member of members.values()) labels[member.id] = {
        label: member.display_name, href: memberPath({ userId: member.id, username: member.username }),
      }
    } catch (error) {
      logStatisticsError('achievement detail members', error)
    }
  }
  await Promise.all([
    read<{ id: string; slug: string; title: string | null; date_time: string; place: { time_zone: string | null } | null }>('shows', 'id, slug, title, date_time, place:venues(time_zone)', 'shows',
      (row) => ({ label: row.title?.trim() || 'Untitled show', detail: showDay(row.date_time, row.place?.time_zone), href: showPath(row) })),
    read<{ id: string; slug: string; artist_name: string }>('artists', 'id, slug, artist_name', 'artist',
      (row) => ({ label: row.artist_name, href: artistPath(row) })),
    read<{ id: string; slug: string; name: string }>('venues', 'id, slug, name', 'venue', (row) => ({ label: row.name, href: venuePath(row) })),
    read<{ id: string; slug: string; name: string }>('show_series', 'id, slug, name', 'group', (row) => ({ label: row.name, href: seriesPath(row) })),
    // The badge stays; what it names from Merch is left out while the member has no Merch.
    hasFeature(supabase, 'merch').then((has) => has ? read<{ id: string; name: string | null; artist_name: string | null }>('merch_items', 'id, name, artist_name', 'merch',
      (row) => ({ label: [row.artist_name, row.name].filter(Boolean).join(' · ') || 'Merch item', href: '/profile/merch' })) : undefined),
    readMembers(),
  ])
  return labels
}
