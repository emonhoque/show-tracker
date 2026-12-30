import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAttendedFacts } from '@/lib/goals.server'
import type { PersonalExport } from '@/lib/personal-export/file'
import type { ReadSection } from '@/lib/personal-export/own.server'
import { readArtistsSection } from '@/lib/personal-export/sections/artists.server'
import { readCollectionsSection } from '@/lib/personal-export/sections/collections.server'
import { readJournalSection } from '@/lib/personal-export/sections/journal.server'
import { readStudioSection } from '@/lib/personal-export/sections/studio.server'
import { readMoneySection } from '@/lib/personal-export/sections/money.server'
import { readProfileSection } from '@/lib/personal-export/sections/profile.server'
import { readSettingsSection } from '@/lib/personal-export/sections/settings.server'
import { readShowsSection } from '@/lib/personal-export/sections/shows.server'

/** In the order of the file. A new feature with data of its own adds its section here. */
const SECTIONS: readonly ReadSection[] = [readProfileSection, readShowsSection, readArtistsSection, readMoneySection, readCollectionsSection, readJournalSection, readStudioSection, readSettingsSection]

/**
 * Everything the member entered or earned, read on their own session. Hidden features are included: hiding is not deleting. One section that
 * cannot be read fails the export, so a file is never incomplete without saying so.
 */
export async function readPersonalExport(db: SupabaseClient, userId: string, now = new Date()): Promise<PersonalExport> {
  const attended = readAttendedFacts(db, userId, now)
  const sections = await Promise.all(SECTIONS.map((read) => read({ db, userId, now, attended })))
  return { member: String(sections[0].tables[0].rows[0].name ?? 'Member'), at: now, sections }
}
