// MAINT-22 (22D): Data Management, the explanation of each read-only diagnostic that public.admin_data_overview
// (MIG-052) computes. Pure and client-safe. Every check says what it is, why it matters, whether anything needs doing and
// where to do it. Nothing here repairs, merges or deletes: the links open the existing management pages, where each
// change is a deliberate, audited action. The overview carries aggregates and record names only: no member, email,
// attendance detail or expense.

export const DIAGNOSTIC_CLASSES = ['issue', 'review', 'optional', 'info'] as const
export type DiagnosticClass = (typeof DIAGNOSTIC_CLASSES)[number]

export const DIAGNOSTIC_CLASS_LABELS: Record<DiagnosticClass, string> = {
  issue: 'Confirmed issue',
  review: 'Needs review',
  optional: 'Missing optional information',
  info: 'Informational',
}
export const DIAGNOSTIC_CLASS_TONES: Record<DiagnosticClass, 'danger' | 'warning' | 'outline' | 'neutral'> = {
  issue: 'danger', review: 'warning', optional: 'outline', info: 'neutral',
}

export const DIAGNOSTIC_IDS = [
  'lineup_mirror_mismatch', 'show_time_irregular',
  'artist_duplicates', 'venue_duplicates', 'shows_without_venue', 'shows_without_lineup',
  'unused_venues', 'empty_groups', 'unused_artists',
  'shows_without_poster', 'lineup_unlinked', 'artists_without_streaming',
  'shows_without_headliner', 'shows_placeholder_venue', 'legacy_unclaimed', 'recycled_shows',
  'ticket_broken', 'ticket_check', 'ticket_old', 'ticket_missing',
] as const
export type DiagnosticId = (typeof DIAGNOSTIC_IDS)[number]

/** How a check's sample records are shaped (what the database returns for it). */
export type SampleKind = 'show' | 'show_link' | 'venue' | 'venue_pair' | 'artist_group' | 'group' | 'artist' | 'none'

export interface DiagnosticDefinition {
  title: string
  kind: DiagnosticClass
  /** What the check finds. */
  what: string
  /** Why it matters. */
  why: string
  /** Whether anything needs doing, and what. */
  action: string
  /** Where to act: an existing management page (with a filter where one exists). */
  where: { label: string; href: string } | null
  samples: SampleKind
}

const ADMIN = '/profile/settings/admin'
const showsWith = (flag: string) => `${ADMIN}/shows?flag=${flag}`
const artistsWith = (...filters: string[]) => `${ADMIN}/artists?${filters.map((filter) => `filter=${filter}`).join('&')}`

export const DIAGNOSTICS: Record<DiagnosticId, DiagnosticDefinition> = {
  lineup_mirror_mismatch: {
    title: 'Lineup copies out of step',
    kind: 'issue',
    what: 'Shows whose saved lineup and the copy of it kept on the show have a different number of entries.',
    why: 'Pages and exports read the copy; a mismatch can show a lineup that differs from the one recorded.',
    action: 'Open each show, edit it and save the lineup again: saving rewrites both together. If it comes back, report it.',
    where: { label: 'Show Management, lineup copies out of step', href: showsWith('mirror') },
    samples: 'show',
  },
  show_time_irregular: {
    title: 'Unusual show times',
    kind: 'issue',
    what: 'Shows whose listed time is not a clock time such as 19:30.',
    why: 'The time is shown as written and cannot be used for the calendar or reminders.',
    action: 'Edit each show and set its time.',
    where: { label: 'Show Management', href: showsWith('time') },
    samples: 'show',
  },
  artist_duplicates: {
    title: 'Artists with the same name',
    kind: 'review',
    what: 'Groups of artists whose names are the same once case, accents and punctuation are ignored.',
    why: 'Two records can be one act (for example one tracked by its Spotify profile and one from a lineup), or two different acts that share a name.',
    action: 'Review only. Nothing is merged here. Use Possible duplicates in Artist Management to compare them; if two records are one act, an administrator can merge them there by hand, after a preview.',
    where: { label: 'Possible duplicates in Artist Management', href: artistsWith('conflicts') },
    samples: 'artist_group',
  },
  venue_duplicates: {
    title: 'Possible duplicate venues',
    kind: 'review',
    what: 'Pairs of venues in the same city with the same or a similar name, a shared other name, or the same address.',
    why: 'Shows split across two records of one venue undercount its history. Two rooms can also share a building.',
    action: 'Review each pair. Merge only after the preview, or record the other name if they are one venue.',
    where: { label: 'Possible duplicates in Venue Management', href: `${ADMIN}/venues?view=duplicates` },
    samples: 'venue_pair',
  },
  shows_without_venue: {
    title: 'Shows not linked to a venue',
    kind: 'review',
    what: 'Shows whose venue is saved only as text, without a venue record (placeholders such as TBA are counted separately).',
    why: 'They do not appear on the venue’s page or in its counts.',
    action: 'Edit each show and choose its venue.',
    where: { label: 'Show Management', href: showsWith('no_venue') },
    samples: 'show',
  },
  shows_without_lineup: {
    title: 'Shows without a lineup',
    kind: 'review',
    what: 'Shows with no artist at all.',
    why: 'They cannot appear on an artist page or count towards artist statistics and badges.',
    action: 'Add the lineup where it is known.',
    where: { label: 'Show Management', href: showsWith('no_lineup') },
    samples: 'show',
  },
  shows_without_headliner: {
    // FT-0357: a show without a headliner is valid. This is a count, never something to fix.
    title: 'Shows without a headliner',
    kind: 'info',
    what: 'Shows with a lineup where nobody is billed as a headliner, such as a local bill or a festival day.',
    why: 'These shows are valid as they are. Pages and exports list the whole lineup.',
    action: 'Nothing to do.',
    where: { label: 'Show Management', href: showsWith('no_headliner') },
    samples: 'show',
  },
  unused_venues: {
    title: 'Venues without shows',
    kind: 'review',
    what: 'Venue records that no show uses.',
    why: 'Often left from an edit or a typo; harmless, but they appear in venue search.',
    action: 'Delete the ones nobody needs, or merge them into the right venue.',
    where: { label: 'Venues without shows in Venue Management', href: `${ADMIN}/venues?filter=unused` },
    samples: 'venue',
  },
  empty_groups: {
    title: 'Groups without shows',
    kind: 'review',
    what: 'Tour, festival and other groups that hold no show.',
    why: 'An empty group has an empty page.',
    action: 'Add its shows or remove the group.',
    where: { label: 'Group Management', href: `${ADMIN}/groups` },
    samples: 'group',
  },
  unused_artists: {
    title: 'Unused artists',
    kind: 'review',
    what: 'Artists with release tracking off that appear in no lineup and have no stored release.',
    why: 'They are usually left from an unlinked lineup entry or a stopped tracking.',
    action: 'Review them in Artist Management; keep any you mean to use.',
    where: { label: 'Unused artists in Artist Management', href: artistsWith('unused') },
    samples: 'artist',
  },
  shows_without_poster: {
    title: 'Shows without artwork',
    kind: 'optional',
    what: 'Shows with no poster or flyer.',
    why: 'Artwork is optional; pages and exports use a designed layout instead.',
    action: 'Nothing is required. Add artwork where you have it.',
    where: { label: 'Show Management', href: showsWith('no_poster') },
    samples: 'none',
  },
  lineup_unlinked: {
    title: 'Lineup names without an artist record',
    kind: 'optional',
    what: 'Lineup entries kept as a billed name only.',
    why: 'Allowed by design for acts with no profile; such entries have no artist page or release tracking.',
    action: 'Nothing is required. Link an entry when the act has a record.',
    where: { label: 'Show Management', href: showsWith('unlinked') },
    samples: 'show',
  },
  // FT-0358: any one of the three platforms is enough. The database counts the same artists the two filters show (MIG-104).
  artists_without_streaming: {
    title: 'Artists in lineups without a streaming link',
    kind: 'optional',
    what: 'Artists that appear in a lineup but have no Spotify, Apple Music or SoundCloud profile. One of the three is enough.',
    why: 'Their page has nowhere to listen. Many local acts have no profile anywhere.',
    action: 'Nothing is required. Link a profile in Artist Management when there is one.',
    where: { label: 'Artists without a streaming link in Artist Management', href: artistsWith('no-streaming', 'in-lineup') },
    samples: 'none',
  },
  shows_placeholder_venue: {
    title: 'Shows with a placeholder venue',
    kind: 'info',
    what: 'Shows whose venue is written as TBA, TBD, Secret location or similar.',
    why: 'Placeholders are never linked to a venue record, on purpose.',
    action: 'Nothing to do until the venue is announced.',
    where: { label: 'Show Management, placeholder venues', href: showsWith('placeholder') },
    samples: 'none',
  },
  legacy_unclaimed: {
    title: 'Unclaimed historical names',
    kind: 'info',
    what: 'Members from the original site whose history is not yet linked to an account.',
    why: 'Their attendance is kept and joins their account when they claim it.',
    action: 'Nothing to do here; members claim their history when they register.',
    where: { label: 'Registration & Members', href: `${ADMIN}/registration` },
    samples: 'none',
  },
  // FT-0304: the recycling bin is reported as information, with a link to it.
  recycled_shows: {
    title: 'Shows in the recycling bin',
    kind: 'info',
    what: 'Shows an administrator deleted that still wait in the recycling bin.',
    why: 'They are hidden from every member but keep their RSVPs, attendance and other records until they are restored or deleted for good. A venue or artist they use cannot be deleted while they wait.',
    action: 'Restore the ones removed by mistake and delete the rest permanently. Nothing is deleted automatically.',
    where: { label: 'Recycling bin in Show Management', href: `${ADMIN}/shows?view=recycling` },
    samples: 'show',
  },
  // FT-0239: worked out by the application from the links alone (lib/ticket-link-review.ts). No ticketing site is asked anything, so none
  // of these says that a page is gone, sold out or behind a sign-in.
  ticket_broken: {
    title: 'Ticket links that cannot open',
    kind: 'issue',
    what: 'Shows whose ticket link is not a web address, or leads to no public website.',
    why: 'Nobody can open these links. When the value is not a web address, the show has no Tickets button at all.',
    action: 'Edit each show and enter the right link, or clear the field.',
    where: { label: 'Show Management, links that cannot open', href: showsWith('ticket_broken') },
    samples: 'show_link',
  },
  ticket_check: {
    title: 'Ticket links to check',
    kind: 'review',
    what: 'Upcoming shows whose link opens but looks wrong: a front page, a search or account address, a site that resembles a ticketing site, http instead of https, or another provider than the one set.',
    why: 'Members may land somewhere other than the page of this show.',
    action: 'Open each link and see where it leads. Some are right as they are: a small venue may sell from its front page. A page that asks you to sign in, or that a provider only shows in its app, is not a broken link.',
    where: { label: 'Show Management, links to check', href: showsWith('ticket_check') },
    samples: 'show_link',
  },
  ticket_old: {
    title: 'Ticket links that may be out of date',
    kind: 'review',
    what: 'Upcoming shows whose link names another date, or is also the link of a show on another day outside their group.',
    why: 'This happens when a show moves or is copied from an earlier one. The link may still sell the old date.',
    action: 'Open each link and compare the date. Show Tracker does not open links itself, so it cannot tell whether a listing has ended.',
    where: { label: 'Show Management, links that may be out of date', href: showsWith('ticket_old') },
    samples: 'show_link',
  },
  ticket_missing: {
    title: 'Upcoming shows without a ticket link',
    kind: 'optional',
    what: 'Shows still to come that have no ticket link. Past shows are not counted: they need none.',
    why: 'Their cards and pages have no Tickets button.',
    action: 'Add the link where there is one. Free shows and shows not on sale yet have none.',
    where: { label: 'Show Management, no ticket link yet', href: showsWith('ticket_missing') },
    samples: 'show',
  },
}

export interface DiagnosticCheck { count: number; samples: unknown[] }
export interface DataOverview {
  generated_at: string
  counts: Record<string, number>
  checks: Partial<Record<DiagnosticId, DiagnosticCheck>>
}

/** The checks in display order: class first (issues, review, optional, informational), then the fixed order above. */
export function orderedDiagnostics(overview: DataOverview): Array<{ id: DiagnosticId; check: DiagnosticCheck; definition: DiagnosticDefinition }> {
  const rank = (kind: DiagnosticClass) => DIAGNOSTIC_CLASSES.indexOf(kind)
  return DIAGNOSTIC_IDS
    .filter((id) => overview.checks[id])
    .map((id) => ({ id, check: overview.checks[id]!, definition: DIAGNOSTICS[id] }))
    .sort((a, b) => rank(a.definition.kind) - rank(b.definition.kind) || DIAGNOSTIC_IDS.indexOf(a.id) - DIAGNOSTIC_IDS.indexOf(b.id))
}

/** How many checks of each class found something. */
export function diagnosticSummary(overview: DataOverview): Record<DiagnosticClass, number> {
  const summary: Record<DiagnosticClass, number> = { issue: 0, review: 0, optional: 0, info: 0 }
  for (const id of DIAGNOSTIC_IDS) if ((overview.checks[id]?.count ?? 0) > 0) summary[DIAGNOSTICS[id].kind] += 1
  return summary
}

/** The class with its count, as a phrase: "1 confirmed issue", "0 confirmed issues", "3 need review". */
export function diagnosticClassCount(kind: DiagnosticClass, count: number): string {
  const one = count === 1
  switch (kind) {
    case 'issue': return `${count} confirmed ${one ? 'issue' : 'issues'}`
    case 'review': return `${count} ${one ? 'needs' : 'need'} review`
    case 'optional': return `${count} with optional information missing`
    case 'info': return `${count} for information`
  }
}

/**
 * FT-0239: where each total leads: the page, filtered the way the total was counted. A total with no queue behind it
 * (attendance records) is not a link.
 */
export const OVERVIEW_COUNT_LINKS: Record<string, string | null> = {
  shows: `${ADMIN}/shows`,
  shows_recycled: `${ADMIN}/shows?view=recycling`,
  shows_upcoming: `${ADMIN}/shows?when=upcoming`,
  shows_past: `${ADMIN}/shows?when=past`,
  lineup_entries: `${ADMIN}/shows`,
  artists: `${ADMIN}/artists`,
  artists_spotify: `${ADMIN}/artists?view=spotify&links=linked`,
  artists_apple_music: `${ADMIN}/artists?view=apple&links=linked`,
  artists_tracked: artistsWith('tracking'),
  releases: `${ADMIN}/releases`,
  releases_apple_music: `${ADMIN}/releases`,
  venues: `${ADMIN}/venues`,
  venue_aliases: `${ADMIN}/venues?filter=aliases`,
  groups: `${ADMIN}/groups`,
  member_accounts: `${ADMIN}/registration?tab=members`,
  legacy_identities: `${ADMIN}/registration`,
  attendance_going: null,
  achievement_records: `${ADMIN}/badges`,
}

export const OVERVIEW_COUNT_LABELS: Array<[string, string]> = [
  ['shows', 'Shows'], ['shows_recycled', 'In the recycling bin'], ['shows_upcoming', 'Upcoming shows'], ['shows_past', 'Past shows'], ['lineup_entries', 'Lineup entries'],
  ['artists', 'Artists'], ['artists_spotify', 'Artists on Spotify'], ['artists_apple_music', 'Artists on Apple Music'],
  ['artists_tracked', 'Artists tracked'], ['releases', 'Releases'], ['releases_apple_music', 'Releases on Apple Music'],
  ['venues', 'Venues'], ['venue_aliases', 'Other venue names'], ['groups', 'Groups'], ['member_accounts', 'Member accounts'],
  ['legacy_identities', 'Historical names'], ['attendance_going', 'Attendance records'], ['achievement_records', 'Badges earned'],
]
