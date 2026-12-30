import { FESTIVAL_FORMAT, FESTIVAL_LIMITS, POSTER_COLORS, POSTER_DESIGNS, type Act, type FestivalDocument, type Found } from './festival'
import { STUB_COLORS, STUB_DESIGNS, STUB_FORMAT, STUB_NOTE, type TornStub } from './stub'

// Reads a document that came from outside: a request to the server, or a stored one. The answer holds the known fields and nothing else; null is no such
// document. A name is any text on one line, because a member may type an artist nobody knows.

type Loose = Record<string, unknown>
const isObject = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value)
const among = (value: unknown, count: number): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) < count
const oneOf = <T extends string>(value: unknown, all: readonly T[]): value is T => all.includes(value as T)
/** Text on one line, without the characters that turn or hide other text. */
const isLine = (value: unknown, most: number): value is string => typeof value === 'string' && value.length <= most && !/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]/.test(value)
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const SPOTIFY = /^[0-9A-Za-z]{22}$/

const COLOR = /^#[0-9a-f]{6}$/
const isPalette = (value: unknown): value is TornStub['printed'] => Array.isArray(value) && value.length === 4 && value.every((one) => typeof one === 'string' && COLOR.test(one))

export function readStub(input: unknown): TornStub | null {
  if (!isObject(input) || input.format !== STUB_FORMAT) return null
  const { design, color, note, printed } = input
  return oneOf(design, STUB_DESIGNS) && among(color, STUB_COLORS) && isLine(note, STUB_NOTE) && isPalette(printed) ? { format: STUB_FORMAT, design, color, note, printed } : null
}

function readFound(input: unknown): Found | null {
  if (!isObject(input)) return null
  const { name, artist, spotify } = input
  if (!isLine(name, FESTIVAL_LIMITS.artist) || !name.trim()) return null
  if ((artist !== undefined && !(typeof artist === 'string' && UUID.test(artist))) || (spotify !== undefined && !(typeof spotify === 'string' && SPOTIFY.test(spotify)))) return null
  return { name, ...(artist !== undefined && { artist }), ...(spotify !== undefined && { spotify }) }
}

function readAct(input: unknown): Act | null {
  if (!isObject(input)) return null
  const { id, artists, label, tier, day } = input
  if (!among(id, FESTIVAL_LIMITS.acts + 1) || !id || !among(tier, 3) || !among(day, 4) || !Array.isArray(artists) || !artists.length || artists.length > FESTIVAL_LIMITS.together) return null
  if (label !== undefined && !(isLine(label, FESTIVAL_LIMITS.label) && label.trim())) return null
  const read = artists.map(readFound)
  return read.includes(null) ? null : { id, artists: read as Found[], ...(label !== undefined && { label: label as string }), tier: tier as Act['tier'], day }
}

export function readFestival(input: unknown): FestivalDocument | null {
  if (!isObject(input) || input.format !== FESTIVAL_FORMAT) return null
  const { name, location, locationAt, design, color, order, days, acts } = input
  if (location !== undefined && !(isLine(location, FESTIVAL_LIMITS.location) && location.trim())) return null
  if (locationAt !== undefined && !oneOf(locationAt, ['top', 'bottom'] as const)) return null
  if (!isLine(name, FESTIVAL_LIMITS.name) || !oneOf(design, POSTER_DESIGNS) || !among(color, POSTER_COLORS) || !oneOf(order, ['billing', 'az'] as const) || !among(days, 5) || !days || !Array.isArray(acts) || acts.length > FESTIVAL_LIMITS.acts) return null
  const read = acts.map(readAct)
  if (read.includes(null) || read.reduce((sum, act) => sum + act!.artists.length, 0) > FESTIVAL_LIMITS.names || new Set(read.map((act) => act!.id)).size !== read.length) return null
  return { format: FESTIVAL_FORMAT, name, ...(location !== undefined && { location }), ...(locationAt !== undefined && { locationAt }), design, color, order, days: days as FestivalDocument['days'], acts: read as Act[] }
}
