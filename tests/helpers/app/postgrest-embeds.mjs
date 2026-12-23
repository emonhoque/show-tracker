// Joined reads for the in-memory PostgREST doubles: `alias:table!inner(columns)` in a select, nested to any depth, with the filters the
// request puts on each join (`alias.column=eq.x`). The grammar is the Demo Mode translator's, which is checked against the real PostgREST.
import { parseSelect } from '../../../lib/demo/postgrest.ts'

/** How the tables hang together: [the other table, this side's column, the other side's column, many?]. */
const LINKS = {
  shows: { rsvps: ['id', 'show_id', true], show_lineup: ['id', 'show_id', true], show_costs: ['id', 'show_id', true], show_ticket_status: ['id', 'show_id', true],
    show_ticket_private: ['id', 'show_id', true], venues: ['venue_id', 'id'], show_series: ['series_id', 'id'] },
  show_lineup: { artists: ['artist_id', 'id'], shows: ['show_id', 'id'] },
  show_series: { shows: ['id', 'series_id', true] },
  festival_costs: { show_series: ['series_id', 'id'] },
  merch_items: { artists: ['artist_id', 'id'], shows: ['show_id', 'id'] },
  artist_bucket_list: { artists: ['artist_id', 'id'] },
  artist_bucket_history: { artists: ['artist_id', 'id'] },
}
const CONTROL = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])

/** The embeds a select names, by the path a filter would use. */
export function embedPaths(select) {
  const paths = new Set()
  const visit = (nodes, prefix) => { for (const node of nodes) if (node.kind === 'embed') { const path = prefix + (node.alias ?? node.relation); paths.add(path); paths.add(prefix + node.relation); visit(node.children, `${path}.`) } }
  visit(parseSelect(select ?? '*'), '')
  return paths
}

/** `rows` of `table` with everything `params.select` joins to them. `matches(value, condition)` is the double's own filter. */
export function withEmbeds(store, table, rows, params, matches) {
  const expand = (own, source, nodes, prefix) => {
    let found = own
    for (const node of nodes) {
      if (node.kind !== 'embed') continue
      const link = LINKS[source]?.[node.relation]
      const name = node.alias ?? node.relation
      const path = prefix + name
      const [here, there, many] = link ?? ['id', 'missing', true]
      // As in the real PostgREST, a filter on the table's own name also reaches an aliased join of it (found on hosted data).
      const filters = [...params].flatMap(([key, value]) => {
        const at = key.lastIndexOf('.')
        const of = key.slice(0, at)
        return at > 0 && !CONTROL.has(key.slice(at + 1)) && (of === path || of === prefix + node.relation) ? [[key.slice(at + 1), value]] : []
      })
      const index = Map.groupBy(expand((store[node.relation] ?? []).filter((row) => filters.every(([key, value]) => matches(row[key], value))), node.relation, node.children, `${path}.`), (row) => row[there])
      found = found.map((row) => { const joined = row[here] == null ? [] : index.get(row[here]) ?? []; return { ...row, [name]: many ? joined : joined[0] ?? null } })
      if (node.inner) found = found.filter((row) => (many ? row[name].length > 0 : row[name] !== null))
    }
    return found
  }
  return expand(rows, table, parseSelect(params.get('select') ?? '*'), '')
}
