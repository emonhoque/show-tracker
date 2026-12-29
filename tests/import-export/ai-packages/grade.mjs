// Compares a package that an AI prepared from one of these texts with the facts in facts.json. Nothing is sent anywhere and no AI is called.
//
//   node tests/import-export/ai-packages/grade.mjs 2-festival <the AI's shows.json>
//
// PASS means: the importer reads it, every fact is there, and nothing was added that the text does not say. There is no partial mark: each line is
// something an administrator would have to notice. The facts and these rules were fixed before any AI saw the texts; change neither after a run.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import '../../helpers/app/load-app-typescript.mjs'

const { parseManifest } = await import('../../../lib/show-import/contract.ts')
const { looseKey, nameKey } = await import('../../../lib/show-import/review.ts')

const here = (name) => new URL(name, import.meta.url)
export const facts = JSON.parse(readFileSync(here('facts.json'), 'utf8'))
export const CASES = Object.keys(facts).filter((name) => name !== 'about')
export const reference = (name) => JSON.parse(readFileSync(here(`${name}.json`), 'utf8'))
const venuesText = readFileSync(here('venues.json'), 'utf8')
const known = JSON.parse(venuesText)

const given = (value) => value !== null && value !== undefined && value !== ''
/** A lineup fact: `? ` in front may be missing, `?` as billing may be anything but local. */
const fact = (line) => {
  const [name, billing, set = ''] = line.replace(/^\? /, '').split(' | ')
  const [, artist, note = ''] = /^(.*?)(?: \((.*)\))?$/.exec(name)
  return { key: nameKey(artist), note: nameKey(note), billing, starts: set.slice(0, 16), ends: set.slice(17), optional: line.startsWith('? '), line }
}

/** Every difference between a package (as text) and the facts of one case. Empty is a pass. */
export function grade(name, text) {
  const read = parseManifest(text)
  if (!read.ok) return read.issues.map(({ path, message }) => `not a package: ${path ? `${path}: ` : ''}${message}`)
  const { manifest } = read
  if (manifest.schema_version !== 2) return ['schema_version is not 2']
  const source = readFileSync(here(`${name}.md`), 'utf8')
  const says = (value) => source.includes(value) || venuesText.includes(JSON.stringify(value))
  const problems = []
  const wrong = (at, message) => problems.push(`${at}: ${message}`)

  // Nothing that the text and the list of venues do not hold.
  for (const { name: artist, spotify_id, apple_music_url, soundcloud_url } of manifest.artists) {
    if (!looseKey(source).includes(looseKey(artist))) wrong(artist, 'this artist is not in the text')
    for (const value of [spotify_id, apple_music_url, soundcloud_url]) if (given(value) && !says(value)) wrong(artist, `${value} is not in the text`)
  }
  for (const venue of manifest.venues) {
    const own = known.find((one) => nameKey(one.name) === nameKey(venue.name) && nameKey(one.city) === nameKey(venue.city))
    if (own) { for (const key of ['address', 'region', 'country', 'time_zone']) if (given(own[key]) && venue[key] !== own[key]) wrong(venue.name, `${key} is not copied from venues.json`) }
    else if (known.some((one) => [one.name, ...one.other_names].some((other) => nameKey(other) === nameKey(venue.name)) && looseKey(source).includes(looseKey(one.city)) && nameKey(one.city) === nameKey(venue.city))) wrong(venue.name, 'Show Tracker has this venue under another name (venues.json)')
    else if (given(venue.address) && !says(venue.address)) wrong(venue.name, 'the address is not in the text')
  }
  for (const show of manifest.shows) {
    const at = `${show.date} ${show.title}`
    for (const value of [show.ticket_url, show.photos_url, ...(show.presales ?? []).flatMap(({ code, link }) => [code, link])]) if (given(value) && !says(value)) wrong(at, `${value} is not in the text`)
    if (show.ticket_provider && !looseKey(source).includes(looseKey(show.ticket_provider))) wrong(at, `the ticket provider ${show.ticket_provider} is not in the text`)
    for (const number of (show.notes ?? '').match(/\d+/g) ?? []) if (!source.includes(number)) wrong(at, `the note says ${number}, the text does not`)
    if (show.poster) wrong(at, 'there was no poster')
  }

  const open = [...manifest.shows]
  for (const wanted of facts[name].shows) {
    const at = `${wanted.date} ${wanted.title}`
    const index = open.findIndex((show) => show.date === wanted.date && nameKey(manifest.venues.find(({ ref }) => ref === show.venue).name) === nameKey(wanted.venue))
    if (index < 0) { wrong(at, `no show on this date at ${wanted.venue}`); continue }
    const [show] = open.splice(index, 1)
    const venue = manifest.venues.find(({ ref }) => ref === show.venue)
    if (!looseKey(show.title).includes(looseKey(wanted.title))) wrong(at, `the title is “${show.title}”`)
    if (![wanted.time].flat().includes(show.time ?? null)) wrong(at, `the time is ${show.time ?? 'missing'}, not ${[wanted.time].flat().join(' or ') || 'left open'}`)
    if ('time_zone' in wanted && (venue.time_zone ?? null) !== wanted.time_zone) wrong(at, `the time zone is ${venue.time_zone ?? 'missing'}, not ${wanted.time_zone ?? 'left open'}`)
    if (wanted.flag && !show.review_flags?.length) wrong(at, 'the doubt is not in review_flags')
    if (wanted.ticket_url && show.ticket_url !== wanted.ticket_url) wrong(at, 'the ticket link is missing')
    const group = manifest.groups?.find(({ ref }) => ref === show.group)?.type ?? null
    if ('group' in wanted && group !== wanted.group) wrong(at, `the group is ${group ?? 'none'}, not ${wanted.group ?? 'none'}`)
    for (const [kind, starts] of [['doors', wanted.doors], ...(wanted.other ?? []).map((one) => ['other', one])]) if (starts && !show.schedule?.some((entry) => entry.kind === kind && entry.starts === starts)) wrong(at, `“schedule” has no ${kind} at ${starts}`)
    if (wanted.presale && !show.presales?.some(({ starts }) => starts === wanted.presale)) wrong(at, 'the presale is missing')

    const together = (number) => show.lineup.filter(({ b2b }) => given(number) && b2b === number)
    const sets = show.lineup.map((entry) => {
      const artist = manifest.artists.find(({ ref }) => ref === entry.artist)
      const timed = entry.starts ? entry : together(entry.b2b).find(({ starts }) => starts) ?? entry
      return { key: nameKey(entry.billed_name || artist.name), note: nameKey(artist.disambiguation ?? ''), ref: entry.artist, billing: entry.billing, starts: timed.starts ?? '', ends: timed.ends ?? '', label: entry.set_label ?? '', b2b: entry.b2b }
    })
    const left = [...sets]
    for (const want of wanted.lineup.map(fact)) {
      const fits = (set) => set.key === want.key && (!want.note || set.note.includes(want.note)) && (!want.starts || set.starts === want.starts)
      const found = left.findIndex(fits)
      if (found < 0) { if (!want.optional) wrong(at, `missing or at another time: ${want.line}`); continue }
      const [set] = left.splice(found, 1)
      if (want.billing === '?' ? set.billing === 'local' : set.billing !== want.billing) wrong(at, `${want.line}: billed as ${set.billing}`)
      if (want.ends && set.ends && set.ends !== want.ends) wrong(at, `${want.line}: ends at ${set.ends}`)
      if (!want.starts && set.starts) wrong(at, `${want.line}: a set time that the text does not give`)
    }
    for (const set of left) wrong(at, `${set.key} is in the lineup, but not in the text for this show`)
    for (const names of wanted.b2b ?? []) if (!sets.some(({ b2b }) => given(b2b) && sets.filter((set) => set.b2b === b2b).map(({ key }) => key).sort().join() === names.map(nameKey).sort().join())) wrong(at, `not marked as one back-to-back set: ${names.join(' and ')}`)
    if (!(wanted.b2b ?? []).length && sets.some(({ b2b }) => given(b2b))) wrong(at, 'a back-to-back set that the text does not name')
    for (const label of wanted.set_labels ?? []) if (!sets.some((set) => nameKey(set.label).includes(label))) wrong(at, `the ${label} set has no label`)
  }
  for (const show of open) wrong(`${show.date} ${show.title}`, facts[name].left_out?.includes(show.date) ? 'had to be left out' : 'no such show in the text')
  return problems
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [name, file] = process.argv.slice(2)
  if (!CASES.includes(name) || !file) { console.error(`Usage: node grade.mjs <${CASES.join(' | ')}> <file>`); process.exit(2) }
  const { openPastedPackage } = await import('../../../lib/show-import/client.ts')
  const read = openPastedPackage(readFileSync(file, 'utf8')) // as the importer reads it: the JSON alone, or in one code block
  const problems = read.ok ? grade(name, JSON.stringify(read.pkg.manifest)) : read.issues.map(({ path, message }) => `not a package: ${path ? `${path}: ` : ''}${message}`)
  console.log(problems.length ? `FAIL ${name}\n${problems.map((line) => `- ${line}`).join('\n')}` : `PASS ${name}`)
  process.exitCode = problems.length ? 1 : 0
}
