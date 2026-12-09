// MAINT-17: the instructions an administrator copies into any external tool (ChatGPT, Claude, another assistant, or a
// person). Provider-neutral, no secrets, no member or database information. Built from the contract, so the limits,
// enumerations and example quoted here cannot drift from the validator or the JSON Schema.
import { BILLINGS, EXAMPLE_MANIFEST, GROUP_TYPES, IMPORT_LIMITS, IMPORT_SCHEMA_VERSION, MANIFEST_FILENAME, POSTER_FOLDER } from '@/lib/show-import/contract'
import { TICKET_PROVIDERS } from '@/lib/ticket-providers'

const mib = (bytes: number) => `${bytes / (1024 * 1024)} MiB`

export function aiImportInstructions(): string {
  return `Prepare a Show Tracker import from the announcements, posters, flyers or schedules I provide. Show Tracker creates new shows only. It cannot update an existing show or add artists, posters or ticket links to it. If an announcement only supplements a show known to already exist in Show Tracker, list it in the completion summary for manual editing.

OUTPUT AND SOURCE OF TRUTH
- Use the current downloadable Show Tracker JSON Schema for schema_version ${IMPORT_SCHEMA_VERSION}, "show-import.schema.json", as the authority for field names, types, required values, nullability and limits. If it is unavailable, ask me for it before claiming conformance. Use the example to understand the format. The importer also checks references, ZIP contents and whether each show is ready to create.
- Put valid JSON only in ${MANIFEST_FILENAME}. Use double quotes and no comments or trailing commas. When returning text, give me the JSON in its own code block so I can save the contents as ${MANIFEST_FILENAME}.
- Return a separate human-readable completion summary outside the JSON and outside the ZIP. List the extracted shows with their dates and venues, uncertainties and review flags, any source-based assumptions or conversions, and excluded announcements with reasons. State any validation you could not perform. If no show qualifies, return the summary without an empty manifest.
- If attaching posters, create a ZIP with ${MANIFEST_FILENAME} at the root and only referenced original images under ${POSTER_FOLDER}/. If you cannot make the ZIP, list the exact filenames and paths I must assemble. For a JSON-only package omit poster paths or set them to null. Keep reports and other files outside the ZIP.

FIELDS AND MISSING INFORMATION
- Include schema_version, venues, artists and a nonempty shows array. Each show needs an import_id, title, date, venue ref and lineup. Keep the lineup array even when empty. When groups are used, each group needs a ref, name and type (${GROUP_TYPES.join(', ')}). Reuse venue and group refs when sources clearly refer to the same entity.
- Omit optional fields when information is absent. Use JSON null only for fields the schema explicitly permits, such as time, spotify_id or poster. Omit groups or use an array. Omit review_flags or give it an array of strings. Never substitute null, an empty string or invented values for missing required information.
- Use source-supported show titles and names. If the exact date including year, show title, venue or city cannot be established from the materials, or the event otherwise cannot be represented accurately, exclude the show and explain why in the completion summary. A review flag cannot supply a missing required fact.
- Use notes for short public facts from the source. Use review_flags for what the administrator must verify, including ambiguous names, timing, billing or conflicting source details. Do not put internal reasoning in public notes.
- Use ticket_url only for a source-provided http(s) ticket link. Use ticket_provider only when certain. The supported keys are ${TICKET_PROVIDERS.map(({ key, name }) => `${key} (${name})`).join(', ')}.

ARTISTS AND BILLING
- Use one ref per evidenced identity. Identical names are not proof of identity. Keep separate refs when identities cannot be established and flag the ambiguity. Add a short, source-supported disambiguation, such as a city or collective, when it distinguishes artists with the same name. Do not invent a distinction. Include a 22-character spotify_id only when the source explicitly identifies that artist's Spotify ID. Never guess or look one up. Show Tracker links automatically only on an exact Spotify ID match. Leave other identity decisions to the administrator.
- Use billed_name for a known alias or alternate spelling only when the source connects it to the same performer. For a B2B set or collaboration billed as a single act, preserve the full billed wording as one lineup entry when the role is clear. Flag that the administrator should review it as a billed name if its identity is unclear. List performers separately when the source advertises separate sets. Keep B2B partners, collaborations or guest relationships in public notes when separate, source-supported lineup entries would lose that context. There are no structured fields for those relationships.
- The only billing values are ${BILLINGS.join(', ')}. List explicit co-headliners as headliners, then announced support and local support in source order within each role. Use local only when the source identifies a local support act. A special guest may have any role, or no clear role. Do not infer billing from alphabetical order, poster placement, type size or the words "special guest" alone. Leave acts with unknown roles out of the lineup, identify them in a review flag and the completion summary, and use an empty lineup if no role is supported.

EVENTS, DATES AND TIMES
- Compare announcements before writing the manifest. When sources establish that they describe the same event, make one entry with one import_id. Keep supporting facts from earlier announcements, prefer a clearly identified official correction for changed facts, and flag disagreements that remain unresolved. Keep genuinely separate performances separate, even on the same date. Exclude an event if the disagreement prevents you from supplying a required fact accurately.
- Split a festival into one show per confirmed calendar day under one festival group. Assign performers to a day only when a day-specific announcement or schedule supports it. Report unassigned performers separately and flag the incomplete lineup. Group confirmed tour dates under one tour group when the source identifies the tour.
- Use YYYY-MM-DD and a 24-hour HH:MM show start. Show Tracker interprets both fields in America/New_York (Eastern time). Do not include an offset, time zone field or UTC suffix. Convert a clearly sourced start in another time zone only when the date and instant can be established reliably. Account for daylight saving and any date rollover, and record the original time and zone in the summary. Flag timing that cannot be safely converted. Exclude the show if the correct Eastern date cannot be established.
- Keep advertised doors times in notes, even when a distinct show start is known. When only doors are listed, the start is ambiguous, or the start is missing, omit time or set it to null and flag what is known. The administrator must enter a start time before importing that show.
- Exclude canceled events and postponed events without confirmed replacement details. For a rescheduled event with a confirmed new date and venue, use only the current details and report the change. If the old show is known to be in Show Tracker, put the reschedule in the completion summary for manual editing. The importer will not move it.

VALIDATE BEFORE DELIVERY
- Check ${MANIFEST_FILENAME} against the JSON Schema. Confirm refs and import_id values use 1 to 64 letters, digits, dots, hyphens or underscores, starting with a letter or digit. Check that refs are unique within each entity list, show IDs are unique, every venue, group and artist ref resolves, and no artist ref appears twice in one lineup. Use package identifiers only.
- Check show readiness as well as schema conformance. Dates must be real calendar dates from 2000 through two years ahead. Show titles and venue names must be 2–100 characters, and cities must be 2–50 characters using letters A–Z, spaces, apostrophes, hyphens, commas or periods. Ticket links must fit 500 characters. Report any show that still needs administrator input before import.
- Match each poster path to one supplied ZIP file with the exact casing. Use ${POSTER_FOLDER}/<filename>.jpg, .jpeg, .png or .webp for still images. Shows may share a file. Do not use URLs, image data in the JSON, unsafe or duplicate paths, nested archives, encrypted entries or symbolic links.
- Stay within ${IMPORT_LIMITS.shows} shows, ${IMPORT_LIMITS.venues} venues, ${IMPORT_LIMITS.artists} artists, ${IMPORT_LIMITS.groups} groups, ${IMPORT_LIMITS.lineup} lineup entries and ${IMPORT_LIMITS.reviewFlags} review flags per show. Each review flag is 1–300 characters.
- Stay within ${mib(IMPORT_LIMITS.manifestBytes)} for ${MANIFEST_FILENAME} and ${mib(IMPORT_LIMITS.packageBytes)} for the ZIP. The ZIP may contain at most ${IMPORT_LIMITS.archiveEntries} entries and ${mib(IMPORT_LIMITS.extractedBytes)} extracted data. The importer enforces a ${IMPORT_LIMITS.compressionRatio}:1 compression ratio limit on entries of at least 64 KiB. Use at most ${IMPORT_LIMITS.posterFiles} posters, each at most ${mib(IMPORT_LIMITS.posterBytes)}, ${IMPORT_LIMITS.imageSide} pixels per side and ${IMPORT_LIMITS.imagePixels / 1_000_000} megapixels.

EXAMPLE (${MANIFEST_FILENAME})
${JSON.stringify(EXAMPLE_MANIFEST, null, 2)}`
}

/** Field reference rows for the page, from the same contract wording. */
export const IMPORT_REFERENCE: ReadonlyArray<{ field: string; required: string; meaning: string }> = [
  { field: 'schema_version', required: 'Required', meaning: `Always ${IMPORT_SCHEMA_VERSION}. Other versions are refused.` },
  { field: 'source', required: 'Optional', meaning: 'Where the information came from. Shown during review; not stored.' },
  { field: 'venues[].ref, name, city', required: 'Required', meaning: 'A venue used by the shows. Matched against Show Tracker venues by name and city during review.' },
  { field: 'venues[].address', required: 'Optional', meaning: 'Street address, for a new venue.' },
  { field: 'artists[].ref, name', required: 'Required', meaning: 'A performer. Matched against Show Tracker artists during review; a name match is only a suggestion.' },
  { field: 'artists[].spotify_id', required: 'Optional', meaning: 'Only when printed in the source. An exact match links the existing artist; otherwise it is checked with Spotify.' },
  { field: 'artists[].disambiguation', required: 'Optional', meaning: 'Tells apart two different artists with the same name.' },
  { field: 'groups[].ref, name, type', required: 'Required in a group', meaning: `A tour, festival or other group (${GROUP_TYPES.join(', ')}). Festival days are separate shows.` },
  { field: 'shows[].import_id', required: 'Required', meaning: 'Unique within the package.' },
  { field: 'shows[].title', required: 'Required', meaning: '2 to 100 characters after review.' },
  { field: 'shows[].date', required: 'Required', meaning: 'Local (Eastern) date, YYYY-MM-DD, from 2000 to two years ahead.' },
  { field: 'shows[].time', required: 'Optional in the package', meaning: 'Local start time, HH:MM. Show Tracker requires one: a show without it waits for you to enter it.' },
  { field: 'shows[].venue', required: 'Required', meaning: 'A venue ref.' },
  { field: 'shows[].lineup[]', required: 'Required (may be empty)', meaning: `{ artist: ref, billing: ${BILLINGS.join(' | ')}, billed_name? } in billing order.` },
  { field: 'shows[].group', required: 'Optional', meaning: 'A group ref.' },
  { field: 'shows[].ticket_url, ticket_provider', required: 'Optional', meaning: 'An http(s) ticket link; a registered provider key.' },
  { field: 'shows[].notes', required: 'Optional', meaning: 'Up to 500 characters.' },
  { field: 'shows[].poster', required: 'Optional', meaning: `${POSTER_FOLDER}/<file>.jpg, .jpeg, .png or .webp inside the ZIP. Shows may share one.` },
  { field: 'shows[].review_flags', required: 'Optional', meaning: 'Doubts for you to check; a flagged show needs your confirmation.' },
  { field: 'Generated by Show Tracker', required: '—', meaning: 'Identifiers, readable addresses (slugs), stored poster addresses and audit records. Never in the package.' },
]
