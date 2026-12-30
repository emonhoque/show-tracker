import 'server-only'
import { notFound, redirect } from 'next/navigation'
import { uuidParam } from '@/lib/api-schemas'
import { isEntitySlug } from '@/lib/entities'
import { couldNotCheck, heldState } from '@/lib/supabase/unchecked'
import { HELD_PATHS } from '@/lib/account-state'
import { readAsMember, type MemberSession } from '@/lib/supabase/server'

// Readable detail-page addresses (MAINT-15 part A, MIG-043). The page parameter is a UUID or a slug; the UUID stays the
// identity the page and its API use. Everything is read through the member's own session, so a slug is never a
// capability: an entity the member cannot read behaves exactly as its UUID does.

const ROUTES = {
  artist: { table: 'artists', base: '/artists', name: 'artist_name' },
  venue: { table: 'venues', base: '/venues', name: 'name' },
  show: { table: 'shows', base: '/shows', name: 'title' },
  group: { table: 'show_series', base: '/series', name: 'name' },
} as const
export type EntityRouteType = keyof typeof ROUTES

/** A detail page's entity: its UUID, and its name for the browser title (null when it cannot be read). */
export type EntityPage = { id: string; name: string | null }

type SearchParams = Record<string, string | string[] | undefined>

const query = (search: SearchParams | undefined) => {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(search ?? {})) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) params.append(key, item)
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

/**
 * The entity UUID for a detail page.
 * - A UUID, or any slug ever issued to the entity, redirects (307, temporary) to the current slug, keeping the query.
 *   A temporary redirect means a reverted rename is never stuck in a browser cache.
 * - An unknown or malformed slug is not found (404), as a malformed UUID is.
 * - A record that is not there (deleted, never existed or not readable) is the same 404 as an unknown address (DEC-274).
 * - An entity without a slug renders under its UUID.
 * - A failure to read the current slug never blocks the page; it renders under the UUID.
 */
export async function resolveEntityPage(type: EntityRouteType, param: string, search?: SearchParams): Promise<string> {
  return (await resolveNamedEntityPage(type, param, search)).id
}

/**
 * resolveEntityPage, with the entity's name for the browser title (DEC-395). The name comes from the same read as the
 * current slug, so it costs no query. `suffix` keeps a sub-page on the redirect (`/day` of a show, `/festival` of a group).
 */
export async function resolveNamedEntityPage(type: EntityRouteType, param: string, search?: SearchParams, suffix = ''): Promise<EntityPage> {
  const route = ROUTES[type]
  const uuid = uuidParam.safeParse(param)
  const slug = uuid.success ? null : param.toLowerCase()
  if (slug !== null && !isEntitySlug(slug)) notFound()

  const found = await readAsMember(({ supabase }) => findEntity(supabase, type, uuid.success ? uuid.data : null, slug ?? ''))
  // Signed-out requests never reach here (proxy.ts sends them to sign in); without a session nothing is resolved.
  if (!found.user) {
    // Nobody could say who is asking: the error page with its "Try again", not "no such page".
    if (couldNotCheck(found.supabase)) throw new Error('Your sign-in could not be checked.')
    const held = heldState(found.supabase)
    if (held) redirect(HELD_PATHS[held])
    if (uuid.success) return { id: uuid.data, name: null }
    notFound()
  }
  if (!found.value) notFound()
  const { id, current, name } = found.value
  if (current && current !== param) redirect(`${route.base}/${current}${suffix}${query(search)}`)
  return { id, name }
}

/** The entity behind a UUID or a slug, its current slug and its name; null when there is none the member can read. */
async function findEntity(supabase: MemberSession['supabase'], type: EntityRouteType, uuid: string | null, slug: string) {
  const route = ROUTES[type]
  let id: string
  let direct: Record<string, unknown> | null = null
  if (uuid) {
    id = uuid
  } else {
    // The usual address is the entity's current slug: one read, through the member's session, gives the id, the slug
    // and the name. Only an earlier slug, or one this read cannot see, goes on to the resolver and the read by id.
    const bySlug = await supabase.from(route.table).select(`id, slug, ${route.name}`).eq('slug', slug).maybeSingle()
    const found = bySlug.data as Record<string, unknown> | null
    if (!bySlug.error && typeof found?.id === 'string') {
      direct = found
      id = found.id
    } else {
      const { data, error } = await supabase.rpc('resolve_entity_slug', { p_type: type, p_slug: slug })
      if (error) throw new Error('Could not resolve the address', { cause: error })
      if (typeof data !== 'string') return null
      id = data
    }
  }

  const { data, error } = direct
    ? { data: direct, error: null }
    : await supabase.from(route.table).select(`slug, ${route.name}`).eq('id', id).maybeSingle()
  const row = data as Record<string, unknown> | null
  if (!error && !row) return null
  const current = !error && typeof row?.slug === 'string' && isEntitySlug(row.slug) ? row.slug : null
  const name = !error && typeof row?.[route.name] === 'string' ? (row[route.name] as string).trim() || null : null
  return { id, current, name }
}
