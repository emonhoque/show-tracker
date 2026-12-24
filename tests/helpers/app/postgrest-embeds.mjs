// Joined reads for the in-memory PostgREST doubles: `alias:table!inner(columns)` in a select, nested to any depth, with the filters the
// request puts on each join (`alias.column=eq.x`). The grammar is the Demo Mode translator's, which is checked against the real PostgREST.
import { parseLogic, parseSelect } from '../../../lib/demo/postgrest.ts'

/** How the tables hang together: [the other table, this side's column, the other side's column, many?]. */
const LINKS = {
  shows: { rsvps: ['id', 'show_id', true], show_lineup: ['id', 'show_id', true], show_costs: ['id', 'show_id', true], show_attendance_selections: ['id', 'show_id', true], show_ticket_status: ['id', 'show_id', true],
    show_ticket_private: ['id', 'show_id', true], venues: ['venue_id', 'id'], show_series: ['series_id', 'id'],
    show_schedule_items: ['id', 'show_id', true], show_companion: ['id', 'show_id'], companion_checklist_items: ['id', 'show_id', true] },
  // Two columns, as the foreign key has.
  show_attendance_selections: { show_attendance_entries: [['user_id', 'show_id'], ['user_id', 'show_id'], true] },
  show_schedule_items: { companion_set_picks: ['id', 'item_id', true] },
  artists: { show_lineup: ['id', 'artist_id', true], artist_bucket_list: ['id', 'artist_id', true], artist_bucket_history: ['id', 'artist_id', true] },
  legacy_identities: { invitation_legacy_identities: ['id', 'legacy_identity_id', true] },
  invitation_legacy_identities: { invitations: ['invitation_id', 'id'] },
  show_lineup: { artists: ['artist_id', 'id'], shows: ['show_id', 'id'] },
  show_series: { shows: ['id', 'series_id', true] },
  festival_costs: { show_series: ['series_id', 'id'] },
  merch_items: { artists: ['artist_id', 'id'], shows: ['show_id', 'id'] },
  artist_bucket_list: { artists: ['artist_id', 'id'] },
  artist_bucket_history: { artists: ['artist_id', 'id'] },
}
const CONTROL = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or'])

/** The embeds a select names, by the path a filter would use. */
export function embedPaths(select) {
  const paths = new Set()
  const visit = (nodes, prefix) => { for (const node of nodes) if (node.kind === 'embed') { const path = prefix + (node.alias ?? node.relation); paths.add(path); paths.add(prefix + node.relation); visit(node.children, `${path}.`) } }
  visit(parseSelect(select ?? '*'), '')
  return paths
}

const keyOf = (row, columns) => { const values = [columns].flat().map((column) => row[column]); return values.some((value) => value == null) ? null : values.join('|') }

/** Whether a row, with what was joined to it, meets an `or=(…)`: a join is null when nothing matched it. `matches` judges each part. */
function meets(row, { op, items, negate }, matches) {
  const one = (item) => {
    if (item.kind === 'group') return meets(row, item, matches)
    const value = row[item.column]
    return matches(Array.isArray(value) && !value.length ? null : value, `${item.negate ? 'not.' : ''}${item.op}.${item.value}`)
  }
  return (op === 'and' ? items.every(one) : items.some(one)) !== Boolean(negate)
}

/** `rows` of `table` with everything `params.select` joins to them. `matches(value, condition)` is the double's own filter. */
export function withEmbeds(store, table, rows, params, matches) {
  const expand = (own, source, nodes, prefix) => {
    let found = own
    for (const node of nodes) {
      if (node.kind !== 'embed') continue
      const link = LINKS[source]?.[node.relation]
      const name = node.alias ?? node.relation
      if (!link && own.some((row) => Object.hasOwn(row, name))) continue // the fixture's rows already carry it
      const path = prefix + name
      const [here, there, many] = link ?? ['id', 'missing', true]
      // As in the real PostgREST, a filter on the table's own name also reaches an aliased join of it (found on hosted data).
      const filters = [...params].flatMap(([key, value]) => {
        const at = key.lastIndexOf('.')
        const of = key.slice(0, at)
        return at > 0 && !CONTROL.has(key.slice(at + 1)) && (of === path || of === prefix + node.relation) ? [[key.slice(at + 1), value]] : []
      })
      const index = Map.groupBy(expand((store[node.relation] ?? []).filter((row) => filters.every(([key, value]) => matches(row[key], value))), node.relation, node.children, `${path}.`), (row) => keyOf(row, there))
      found = found.map((row) => { const key = keyOf(row, here), joined = key === null ? [] : index.get(key) ?? []; return { ...row, [name]: many ? joined : joined[0] ?? null } })
      if (node.inner) found = found.filter((row) => (many ? row[name].length > 0 : row[name] !== null))
    }
    return found
  }
  const either = params.getAll('or').map((value) => parseLogic('or', false, value))
  return expand(rows, table, parseSelect(params.get('select') ?? '*'), '').filter((row) => either.every((group) => meets(row, group, matches)))
}

/** The filters of PostgREST that the readers use, on one value. */
export function matches(actual, value) {
  const [, negated, op, arg] = /^(not\.)?(\w+)\.(.*)$/s.exec(value)
  const at = (text) => (Number.isNaN(Date.parse(text)) ? text : Date.parse(text))
  const found = {
    eq: () => String(actual) === arg, neq: () => String(actual) !== arg, is: () => (arg === 'null' ? actual == null : String(actual) === arg),
    in: () => arg.slice(1, -1).split(',').map((item) => item.replace(/^"|"$/g, '')).includes(String(actual)),
    gte: () => at(actual) >= at(arg), gt: () => at(actual) > at(arg), lte: () => at(actual) <= at(arg), lt: () => at(actual) < at(arg),
  }[op]
  if (!found) throw new Error(`joined reads: unsupported operator ${op}`)
  return negated ? !found() : found()
}

/** What a GET of `table` with these parameters answers over plain rows: its own filters, then the joins it names, each with theirs. */
export function selectRows(store, table, params) {
  const embeds = embedPaths(params.get('select'))
  const own = [...params].filter(([key]) => !CONTROL.has(key) && !(key.includes('.') && embeds.has(key.slice(0, key.lastIndexOf('.')))))
  return withEmbeds(store, table, (store[table] ?? []).filter((row) => own.every(([key, value]) => matches(row[key], value))), params, matches)
}
