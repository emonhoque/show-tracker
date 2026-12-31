// PROMPT.md of the AI preparation kit (lib/show-import/kit.ts): what any AI assistant, or a person, needs to know to prepare a package. No secrets and nothing from the database. The limits,
// words and the example come from the contract, so they cannot differ from what the importer accepts.
import { BILLINGS, EXAMPLE_MANIFEST, GROUP_TYPES, IMPORT_LIMITS, IMPORT_SCHEMA_VERSION, MANIFEST_FILENAME, POSTER_FOLDER } from '@/lib/show-import/contract'
import { PRESALE_TYPES } from '@/lib/presales'
import { TICKET_PROVIDERS } from '@/lib/ticket-providers'

/** The files of the kit. The example lies in a folder of its own, so the kit is never taken for a package. */
export const KIT_FILES = { prompt: 'PROMPT.md', schema: 'show-import.schema.json', venues: 'venues.json', example: 'example-package' } as const

const megabytes = (bytes: number) => `${bytes / (1024 * 1024)} MB`

export const aiImportInstructions = (): string => `# Prepare a Show Tracker import package

This is the preparation kit. It is reference material, not the package you return.

- ${KIT_FILES.prompt}: these instructions.
- ${KIT_FILES.schema}: the JSON Schema of ${MANIFEST_FILENAME}. Check your file against it before you return it.
- ${KIT_FILES.venues}: the venues Show Tracker already has, as they are today.
- ${KIT_FILES.example}/: a finished package with invented shows, for its form only. Copy nothing from it.

Prepare a Show Tracker package from the posters, announcements, links or schedules I give you. An administrator reviews everything before it is saved, so your task is to write down what the sources say, not to decide what Show Tracker already has.

## What to return
- ${MANIFEST_FILENAME}: valid JSON in the form of the example below, schema_version ${IMPORT_SCHEMA_VERSION}, no comments. Use only the fields of the example and those named here.
- With posters: a new ZIP, named show-package.zip, with ${MANIFEST_FILENAME} at the top and the original images in ${POSTER_FOLDER}/ (.jpg, .png or .webp), named exactly as in "poster". Nothing else goes into it, no file of this kit either. Without a ZIP, give me the JSON alone in one code block: I copy that block into Show Tracker, never the whole answer.
- Outside the file or the code block, a short list: the shows, what is uncertain, and what you left out and why.

## The one rule
Never guess. Leave out an optional field the sources do not answer. A show without a certain title, date with year, venue and city is left out and named in your list. A doubt about something you did write goes into "review_flags" of that show, as a short sentence the administrator can check.

## Shows
- One show for each date at a venue. Each day of a festival is a show of its own. Several announcements of the same event make one show; the newer official one wins.
- "title" is usually "Headliner" or "Headliner: Tour name". 2 to 100 characters.
- All dates and times are the local clock at the venue. Never convert them. "date" is YYYY-MM-DD, "time" is 24-hour HH:MM.
- "time" is the advertised start. When only doors are given, use that time. When both are given, add the doors to "schedule". With no time at all, write null.
- Leave out canceled shows, and postponed ones without a new date.
- "notes" is for short public facts, such as "18+". At most 500 characters.
- "ticket_provider" only when certain: ${TICKET_PROVIDERS.map(({ key, name }) => (key === name.toLowerCase() ? key : `${key} (${name})`)).join(', ')}.
- "photos_url" is a shared album of a past show.

## Venues
- When a venue is in ${KIT_FILES.venues}, copy the matching venue from it as it is, including its time zone, without "other_names". Match by name and city, never by a similar name alone.
- For any other venue write the usual name, the city, and when known the address, "region" (IL), "country" (US) and "time_zone" by its full name (America/Chicago, not CST).

## Artists and lineup
- List every artist once in "artists", with the name as billed. Two different artists with one name need two entries and a "disambiguation", such as a city.
- "spotify_id", "apple_music_url" and "soundcloud_url" only when the source itself shows them. Do not look them up.
- Only artists confirmed for that date. A tour poster does not confirm the openers of every city.
- "billing": ${BILLINGS.join(', ')}. The main act and named co-headliners are headliner, everybody else support, and local only when the source says so.
- Set times are full local dates and times in "starts" and "ends". A set after midnight has the next date: 00:30 in the night of June 12 is 2027-06-13T00:30.
- An artist who plays twice is listed twice. A back-to-back set: every artist of it gets the same "b2b" number, and the time stands on one of them.
- "set_label" names a special set, "stage" its stage. Doors and other entries without an artist go into "schedule".

## Groups
- "groups" is for a festival of two or more days (festival), two or more nights of one tour in the same city (tour), or a series the source names (other). Types: ${GROUP_TYPES.join(', ')}. Tour stops in different cities are no group; the tour name stays in the title.

## Presales
- "presales" holds presales that have not started: "type" (${PRESALE_TYPES.join(', ')}), "starts", "provider", and "link" when given. Add "time_zone" when the presale time is not given in the zone of the venue.
- "code" only when it was published for everybody, never a personal one.

## Limits
${IMPORT_LIMITS.shows} shows, ${IMPORT_LIMITS.artists} artists, ${IMPORT_LIMITS.venues} venues, ${IMPORT_LIMITS.lineup} lineup entries for each show, ${IMPORT_LIMITS.posterFiles} posters of at most ${megabytes(IMPORT_LIMITS.posterBytes)}, ${megabytes(IMPORT_LIMITS.packageBytes)} for the ZIP. Every "ref" and "import_id" is yours to choose: letters, digits, dots and hyphens, used once in its list.

## Example
The ${MANIFEST_FILENAME} of ${KIT_FILES.example}/:

\`\`\`json
${JSON.stringify(EXAMPLE_MANIFEST, null, 2)}
\`\`\`
`
