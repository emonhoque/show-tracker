// Demo Mode only (TD-01b). A PostgREST-compatible translator: it turns the requests supabase-js builds into SQL for the
// visitor's private PGlite database, so the application's own queries, RLS policies, grants, triggers and functions run
// unchanged. It covers the PostgREST subset the application uses (select with embedding, filters, ordering, ranges, counts,
// insert, upsert, update, delete, RPC). Anything outside that subset fails loudly with PGRST100 instead of guessing.
//
// Self-contained (no local imports) so Node can load it directly in tests. Never used outside Demo Mode.

export interface ColumnInfo { name: string; type: string; generated: boolean; identity: 'a' | 'd' | '' }
export interface RelationInfo {
  name: string
  columns: ColumnInfo[]
  pk: string[]
  /** Column sets with a unique constraint or unique index (the primary key included). */
  unique: string[][]
}
export interface ForeignKey { name: string; table: string; columns: string[]; refTable: string; refColumns: string[] }
export interface FunctionArg { name: string; type: string; hasDefault: boolean }
export interface FunctionInfo {
  name: string
  args: FunctionArg[]
  /** 'set' returns a set of rows; 'composite' one row; 'scalar' a base value; 'void' nothing. */
  returns: 'set' | 'composite' | 'scalar' | 'void'
  /** For 'set' and 'composite' functions that return a table's row type, that table (enables embedding). */
  returnTable: string | null
  /** Non-table 'set' or 'composite' results: the output column names. */
  outColumns: string[]
}
export interface SchemaCache {
  relations: Record<string, RelationInfo>
  foreignKeys: ForeignKey[]
  functions: Record<string, FunctionInfo>
}

export type ResultShape =
  | { kind: 'rows'; single: boolean; countAll: boolean; composite?: boolean } // json array in column "body"; optional "total"
  | { kind: 'scalar' }
  | { kind: 'void' }
  | { kind: 'minimal' }

export interface Statement { sql: string; params: unknown[]; shape: ResultShape; status: number; mutation: boolean }

export class PostgrestError extends Error {
  status: number
  code: string
  details: string | null
  hint: string | null
  constructor(status: number, code: string, message: string, details: string | null = null, hint: string | null = null) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
    this.hint = hint
  }
  body() { return { code: this.code, details: this.details, hint: this.hint, message: this.message } }
}

const unsupported = (what: string) => new PostgrestError(400, 'PGRST100', `Demo Mode does not support ${what}`)

export const quoteIdent = (name: string) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new PostgrestError(400, 'PGRST100', `Invalid identifier: ${name}`)
  return `"${name}"`
}

// ---------------------------------------------------------------------------------------------------------------------
// Select grammar
// ---------------------------------------------------------------------------------------------------------------------

export interface FieldNode { kind: 'field'; column: string; jsonPath: JsonStep[]; alias: string | null; cast: string | null; aggregate: string | null }
export interface EmbedNode {
  kind: 'embed'
  relation: string
  alias: string | null
  hint: string | null
  inner: boolean
  spread: boolean
  children: SelectNode[]
}
export interface CountNode { kind: 'count'; alias: string | null }
export interface StarNode { kind: 'star' }
export type SelectNode = FieldNode | EmbedNode | CountNode | StarNode
export interface JsonStep { op: '->' | '->>'; key: string }

/** Splits on commas at depth zero (parentheses and double quotes respected). */
export function splitTopLevel(input: string, separator = ','): string[] {
  const parts: string[] = []
  let depth = 0
  let quoted = false
  let current = ''
  for (let i = 0; i < input.length; i++) {
    const c = input[i]
    if (c === '"' && input[i - 1] !== '\\') quoted = !quoted
    if (!quoted) {
      if (c === '(') depth++
      else if (c === ')') depth--
      else if (c === separator && depth === 0) { parts.push(current); current = ''; continue }
    }
    current += c
  }
  if (current.length) parts.push(current)
  return parts
}

function parseJsonPath(raw: string): { column: string; path: JsonStep[] } {
  const steps: JsonStep[] = []
  const match = /^([A-Za-z_][A-Za-z0-9_]*)(.*)$/.exec(raw)
  if (!match) throw unsupported(`the column reference "${raw}"`)
  let rest = match[2]
  while (rest.length) {
    const step = /^(->>|->)([A-Za-z0-9_]+)/.exec(rest)
    if (!step) throw unsupported(`the column reference "${raw}"`)
    steps.push({ op: step[1] as '->' | '->>', key: step[2] })
    rest = rest.slice(step[0].length)
  }
  return { column: match[1], path: steps }
}

export function parseSelect(select: string): SelectNode[] {
  const cleaned = select.replace(/\s+(?=(?:[^"]*"[^"]*")*[^"]*$)/g, '')
  if (!cleaned) return [{ kind: 'star' }]
  return splitTopLevel(cleaned).map(parseSelectItem)
}

function parseSelectItem(item: string): SelectNode {
  if (item === '*') return { kind: 'star' }
  const open = item.indexOf('(')
  if (open !== -1 && item.endsWith(')')) {
    let head = item.slice(0, open)
    const body = item.slice(open + 1, -1)
    let spread = false
    if (head.startsWith('...')) { spread = true; head = head.slice(3) }
    let alias: string | null = null
    const colon = head.indexOf(':')
    if (colon !== -1) { alias = head.slice(0, colon); head = head.slice(colon + 1) }
    if (head === 'count' && body === '') return { kind: 'count', alias }
    const [relation, ...modifiers] = head.split('!')
    let inner = false
    let hint: string | null = null
    for (const modifier of modifiers) {
      if (modifier === 'inner') inner = true
      else if (modifier === 'left') inner = false
      else hint = modifier
    }
    // Inside an embed a bare `count` (or `alias:count`) is the aggregate, as in `shows(count)`.
    const children = body === '' ? [{ kind: 'star' } as StarNode] : splitTopLevel(body).map((child) => {
      const bare = /^(?:([A-Za-z_][A-Za-z0-9_]*):)?count$/.exec(child)
      return bare ? { kind: 'count', alias: bare[1] ?? null } as CountNode : parseSelectItem(child)
    })
    return { kind: 'embed', relation, alias, hint, inner, spread, children }
  }
  let alias: string | null = null
  let rest = item
  // alias:column, but not the :: of a cast
  const aliasMatch = /^([A-Za-z_][A-Za-z0-9_]*):(?!:)(.*)$/.exec(rest)
  if (aliasMatch) { alias = aliasMatch[1]; rest = aliasMatch[2] }
  let cast: string | null = null
  const castIndex = rest.indexOf('::')
  if (castIndex !== -1) { cast = rest.slice(castIndex + 2); rest = rest.slice(0, castIndex) }
  let aggregate: string | null = null
  const agg = /^(.*)\.(count|sum|avg|min|max)\(\)$/.exec(rest)
  if (agg) { aggregate = agg[2]; rest = agg[1] }
  if (cast && !/^[a-z_][a-z0-9_ ]*(\[\])?$/.test(cast)) throw unsupported(`the cast "${cast}"`)
  const { column, path } = parseJsonPath(rest)
  return { kind: 'field', column, jsonPath: path, alias, cast, aggregate }
}

// ---------------------------------------------------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------------------------------------------------

export interface Condition { kind: 'cond'; column: string; jsonPath: JsonStep[]; negate: boolean; op: string; modifier: string | null; value: string }
export interface Group { kind: 'group'; op: 'and' | 'or'; negate: boolean; items: Filter[] }
export type Filter = Condition | Group

const OPERATORS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'match', 'imatch', 'is', 'isdistinct', 'in', 'cs', 'cd', 'ov', 'sl', 'sr', 'nxr', 'nxl', 'adj', 'fts', 'plfts', 'phfts', 'wfts'])

/** `op.value`, `not.op.value`, `op(any).{a,b}` */
export function parseOperation(column: string, raw: string): Condition {
  let rest = raw
  let negate = false
  if (rest.startsWith('not.')) { negate = true; rest = rest.slice(4) }
  const dot = rest.indexOf('.')
  if (dot === -1) throw unsupported(`the filter "${raw}"`)
  let op = rest.slice(0, dot)
  const value = rest.slice(dot + 1)
  let modifier: string | null = null
  const mod = /^(\w+)\((any|all)\)$/.exec(op)
  if (mod) { op = mod[1]; modifier = mod[2] }
  const fts = /^(fts|plfts|phfts|wfts)\((\w+)\)$/.exec(op)
  if (fts) { op = fts[1]; modifier = fts[2] }
  if (!OPERATORS.has(op)) throw unsupported(`the operator "${op}"`)
  const { column: col, path } = parseJsonPath(column)
  return { kind: 'cond', column: col, jsonPath: path, negate, op, modifier, value }
}

/** `or=(a.eq.1,and(b.gt.2,c.is.null))` → Group */
export function parseLogic(op: 'and' | 'or', negate: boolean, raw: string): Group {
  if (!raw.startsWith('(') || !raw.endsWith(')')) throw unsupported(`the logical filter "${raw}"`)
  const items = splitTopLevel(raw.slice(1, -1)).map((part): Filter => {
    const logic = /^(not\.)?(and|or)(\(.*\))$/.exec(part)
    if (logic) return parseLogic(logic[2] as 'and' | 'or', Boolean(logic[1]), logic[3])
    // column.op.value (column may carry a json path)
    const match = /^([A-Za-z_][A-Za-z0-9_]*(?:->>?[A-Za-z0-9_]+)*)\.(.*)$/.exec(part)
    if (!match) throw unsupported(`the logical filter part "${part}"`)
    return parseOperation(match[1], match[2])
  })
  return { kind: 'group', op, negate, items }
}

// ---------------------------------------------------------------------------------------------------------------------
// Query parameters split by embedded path
// ---------------------------------------------------------------------------------------------------------------------

interface Scoped { filters: Filter[]; order: string | null; limit: number | null; offset: number | null }
const emptyScope = (): Scoped => ({ filters: [], order: null, limit: null, offset: null })
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'and', 'or', 'not.and', 'not.or'])

/** Groups query parameters by the embedded path they target ('' = top level, 'rsvps', 'shows.rsvps', …). */
function scopeParams(params: URLSearchParams, embedPaths: Set<string>): Map<string, Scoped> {
  const scopes = new Map<string, Scoped>()
  const get = (path: string) => { let s = scopes.get(path); if (!s) { s = emptyScope(); scopes.set(path, s) }; return s }
  get('')
  for (const [key, value] of params) {
    if (key === 'select' || key === 'on_conflict' || key === 'columns') continue
    // find the longest embed path prefix
    let path = ''
    let rest = key
    const segments = key.split('.')
    for (let i = segments.length - 1; i >= 1; i--) {
      const candidate = segments.slice(0, i).join('.')
      if (embedPaths.has(candidate)) { path = candidate; rest = segments.slice(i).join('.'); break }
    }
    const scope = get(path)
    if (rest === 'order') scope.order = value
    else if (rest === 'limit') scope.limit = Number(value)
    else if (rest === 'offset') scope.offset = Number(value)
    else if (rest === 'or' || rest === 'and' || rest === 'not.or' || rest === 'not.and') {
      const negate = rest.startsWith('not.')
      scope.filters.push(parseLogic(rest.replace('not.', '') as 'and' | 'or', negate, value))
    } else if (!RESERVED.has(rest)) {
      scope.filters.push(parseOperation(rest, value))
    }
  }
  return scopes
}

// ---------------------------------------------------------------------------------------------------------------------
// SQL builder
// ---------------------------------------------------------------------------------------------------------------------

class Params {
  values: unknown[] = []
  add(value: unknown): string { this.values.push(value); return `$${this.values.length}` }
}

interface Source {
  /** SQL alias of the row source. */
  alias: string
  /** Table name used for column types and relationships; null for an untyped function result. */
  table: string | null
  /** Known column names (for '*' on untyped function results). */
  columns: string[]
}

let aliasCounter = 0
const nextAlias = () => `t${++aliasCounter}`

export class Translator {
  private schema: SchemaCache
  constructor(schema: SchemaCache) { this.schema = schema }

  relation(name: string): RelationInfo {
    const rel = this.schema.relations[name]
    if (!rel) throw new PostgrestError(404, 'PGRST205', `Could not find the table 'public.${name}' in the schema cache`)
    return rel
  }

  private columnType(table: string | null, column: string): string | null {
    if (!table) return null
    return this.schema.relations[table]?.columns.find((c) => c.name === column)?.type ?? null
  }

  private columnRef(source: Source, column: string, path: JsonStep[] = []): string {
    if (source.table) {
      const rel = this.schema.relations[source.table]
      if (rel && !rel.columns.some((c) => c.name === column)) {
        throw new PostgrestError(400, '42703', `column ${source.table}.${column} does not exist`)
      }
    }
    let ref = `${source.alias}.${quoteIdent(column)}`
    for (const step of path) ref = `(${ref} ${step.op} '${step.key.replace(/'/g, "''")}')`
    return ref
  }

  // --- filters ----------------------------------------------------------------------------------------------------

  private literal(params: Params, value: string, type: string | null): string {
    const placeholder = params.add(value)
    return type ? `${placeholder}::${type}` : placeholder
  }

  private listValues(raw: string): string[] {
    if (!raw.startsWith('(') || !raw.endsWith(')')) throw unsupported(`the list "${raw}"`)
    const body = raw.slice(1, -1)
    if (body === '') return []
    return splitTopLevel(body).map((v) => (v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1).replace(/\\"/g, '"') : v))
  }

  condition(source: Source, cond: Condition, params: Params, embedResolver?: (name: string) => string | null): string {
    // `embedded=is.null` / `embedded=not.is.null`: filter top-level rows by the presence of an embedded resource.
    if (embedResolver && cond.op === 'is' && cond.jsonPath.length === 0) {
      const exists = embedResolver(cond.column)
      if (exists) {
        if (cond.value !== 'null') throw unsupported(`the embedded filter "${cond.value}"`)
        return cond.negate ? exists : `not ${exists}`
      }
    }
    const ref = this.columnRef(source, cond.column, cond.jsonPath)
    const baseType = cond.jsonPath.length ? (cond.jsonPath.at(-1)!.op === '->>' ? 'text' : 'jsonb') : this.columnType(source.table, cond.column)
    const type = baseType
    const v = cond.value
    let sql: string
    const like = (val: string) => val.replace(/\*/g, '%')
    switch (cond.op) {
      case 'eq': case 'neq': case 'gt': case 'gte': case 'lt': case 'lte': {
        const op = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[cond.op]
        if (cond.modifier) {
          const list = this.listValues(v.startsWith('{') ? `(${v.slice(1, -1)})` : v)
          sql = `${ref} ${op} ${cond.modifier}(${params.add(list)}::${type ?? 'text'}[])`
        } else sql = `${ref} ${op} ${this.literal(params, v, type)}`
        break
      }
      case 'like': case 'ilike': {
        const op = cond.op === 'like' ? 'like' : 'ilike'
        if (cond.modifier) {
          const list = this.listValues(v.startsWith('{') ? `(${v.slice(1, -1)})` : v).map(like)
          sql = `${ref}::text ${op} ${cond.modifier}(${params.add(list)}::text[])`
        } else sql = `${ref}::text ${op} ${params.add(like(v))}`
        break
      }
      case 'match': sql = `${ref}::text ~ ${params.add(v)}`; break
      case 'imatch': sql = `${ref}::text ~* ${params.add(v)}`; break
      case 'is': {
        const value = v.toLowerCase()
        if (!['null', 'true', 'false', 'unknown', 'not_null'].includes(value)) throw unsupported(`is.${v}`)
        sql = value === 'not_null' ? `${ref} is not null` : `${ref} is ${value}`
        break
      }
      case 'isdistinct': sql = `${ref} is distinct from ${this.literal(params, v, type)}`; break
      case 'in': {
        const list = this.listValues(v)
        sql = list.length ? `${ref} = any(${params.add(list)}::${type && !type.endsWith('[]') ? type : 'text'}[])` : 'false'
        break
      }
      case 'cs': case 'cd': case 'ov': {
        const op = { cs: '@>', cd: '<@', ov: '&&' }[cond.op]
        let value = v
        if (type && type.endsWith('[]') && v.startsWith('(')) value = `{${v.slice(1, -1)}}`
        sql = `${ref} ${op} ${this.literal(params, value, type)}`
        break
      }
      case 'fts': case 'plfts': case 'phfts': case 'wfts': {
        const fn = { fts: 'to_tsquery', plfts: 'plainto_tsquery', phfts: 'phraseto_tsquery', wfts: 'websearch_to_tsquery' }[cond.op]
        const config = cond.modifier ? `${params.add(cond.modifier)}::regconfig, ` : ''
        sql = `${ref} @@ ${fn}(${config}${params.add(v)})`
        break
      }
      default: throw unsupported(`the operator "${cond.op}"`)
    }
    return cond.negate ? `not (${sql})` : sql
  }

  filterSql(source: Source, filter: Filter, params: Params, embedResolver?: (name: string) => string | null): string {
    if (filter.kind === 'cond') return this.condition(source, filter, params, embedResolver)
    const inner = filter.items.map((item) => this.filterSql(source, item, params, embedResolver))
    const joined = inner.length ? `(${inner.join(filter.op === 'and' ? ' and ' : ' or ')})` : (filter.op === 'and' ? 'true' : 'false')
    return filter.negate ? `not ${joined}` : joined
  }

  orderSql(source: Source, order: string | null): string {
    if (!order) return ''
    const items = splitTopLevel(order).map((item) => {
      const parts = item.split('.')
      let column = parts.shift()!
      // json paths in order: col->key
      const path = parseJsonPath(column)
      column = path.column
      let direction = ''
      let nulls = ''
      for (const part of parts) {
        if (part === 'asc' || part === 'desc') direction = part
        else if (part === 'nullsfirst') nulls = 'nulls first'
        else if (part === 'nullslast') nulls = 'nulls last'
        else throw unsupported(`the order "${item}"`)
      }
      return [this.columnRef(source, column, path.path), direction, nulls].filter(Boolean).join(' ')
    })
    return ` order by ${items.join(', ')}`
  }

  // --- relationships ----------------------------------------------------------------------------------------------

  /** Resolves `relation` (optionally with a hint) embedded from `parent`. */
  resolveEmbed(parent: string, relation: string, hint: string | null): { table: string; fk: ForeignKey; toOne: boolean; parentIsReferencing: boolean } {
    const target = this.schema.relations[relation] ? relation : null
    const candidates: Array<{ table: string; fk: ForeignKey; toOne: boolean; parentIsReferencing: boolean }> = []
    for (const fk of this.schema.foreignKeys) {
      // many-to-one: parent references the target
      if (fk.table === parent) {
        const matchesTarget = target ? fk.refTable === target : (fk.name === relation || (fk.columns.length === 1 && fk.columns[0] === relation))
        if (matchesTarget) candidates.push({ table: fk.refTable, fk, toOne: true, parentIsReferencing: true })
      }
      // one-to-many (or one-to-one): the target references the parent
      if (fk.refTable === parent && target && fk.table === target) {
        const targetRel = this.schema.relations[target]
        const unique = targetRel.unique.some((cols) => cols.length === fk.columns.length && cols.every((c) => fk.columns.includes(c)))
        candidates.push({ table: target, fk, toOne: unique, parentIsReferencing: false })
      }
    }
    let matches = candidates
    if (hint) {
      matches = candidates.filter((c) => c.fk.name === hint || c.fk.columns.join(',') === hint || (c.fk.columns.length === 1 && c.fk.columns[0] === hint) || c.table === hint)
    }
    if (matches.length === 0) {
      throw new PostgrestError(400, 'PGRST200', `Could not find a relationship between '${parent}' and '${relation}' in the schema cache`)
    }
    if (matches.length > 1) {
      throw new PostgrestError(300, 'PGRST201', `Could not embed because more than one relationship was found for '${parent}' and '${relation}'`)
    }
    return matches[0]
  }

  private joinCondition(parent: Source, child: Source, link: { fk: ForeignKey; parentIsReferencing: boolean }): string {
    const { fk } = link
    return fk.columns.map((col, i) => link.parentIsReferencing
      ? `${child.alias}.${quoteIdent(fk.refColumns[i])} = ${parent.alias}.${quoteIdent(col)}`
      : `${child.alias}.${quoteIdent(col)} = ${parent.alias}.${quoteIdent(fk.refColumns[i])}`).join(' and ')
  }

  // --- projection -------------------------------------------------------------------------------------------------

  /** Builds `select <projection>` items (as `expr as "name"` strings) plus embedded subqueries. */
  private projection(source: Source, nodes: SelectNode[], scopes: Map<string, Scoped>, path: string, params: Params): { items: string[]; innerConditions: string[] } {
    const items: string[] = []
    const innerConditions: string[] = []
    const aggregates = nodes.some((n) => n.kind === 'field' && n.aggregate)
    for (const node of nodes) {
      if (node.kind === 'star') {
        const columns = source.table ? this.relation(source.table).columns.map((c) => c.name) : source.columns
        if (source.table) for (const c of columns) items.push(`${source.alias}.${quoteIdent(c)} as ${quoteIdent(c)}`)
        else items.push(`${source.alias}.*`)
      } else if (node.kind === 'field') {
        let expr = this.columnRef(source, node.column, node.jsonPath)
        if (node.aggregate) expr = `${node.aggregate}(${expr})`
        if (node.cast) expr = `(${expr})::${node.cast}`
        const name = node.alias ?? (node.aggregate ? node.aggregate : node.jsonPath.length ? node.jsonPath.at(-1)!.key : node.column)
        items.push(`${expr} as ${quoteIdent(name)}`)
      } else if (node.kind === 'count') {
        items.push(`count(*) as ${quoteIdent(node.alias ?? 'count')}`)
      } else {
        if (!source.table) throw unsupported('embedding from an untyped function result')
        const link = this.resolveEmbed(source.table, node.relation, node.hint)
        const child: Source = { alias: nextAlias(), table: link.table, columns: [] }
        const childPath = path ? `${path}.${node.alias ?? node.relation}` : (node.alias ?? node.relation)
        const scope = scopes.get(childPath) ?? scopes.get(path ? `${path}.${node.relation}` : node.relation) ?? emptyScope()
        const join = this.joinCondition(source, child, link)
        const sub = this.projection(child, node.children, scopes, childPath, params)
        const where = [join, ...scope.filters.map((f) => this.filterSql(child, f, params)), ...sub.innerConditions]
        const whereSql = ` where ${where.join(' and ')}`
        const name = node.alias ?? node.relation
        const onlyCount = node.children.length === 1 && node.children[0].kind === 'count'
        if (node.inner || scope.filters.length && node.inner) {
          innerConditions.push(`exists (select 1 from public.${quoteIdent(link.table)} ${child.alias}${whereSql})`)
        }
        if (onlyCount) {
          // `rel(count)`: PostgREST returns [{ count: n }] for to-many and { count: n } for to-one.
          const countName = (node.children[0] as CountNode).alias ?? 'count'
          const countSql = `(select count(*) from public.${quoteIdent(link.table)} ${child.alias}${whereSql})`
          items.push(link.toOne
            ? `json_build_object(${quoteLiteral(countName)}, ${countSql}) as ${quoteIdent(name)}`
            : `json_build_array(json_build_object(${quoteLiteral(countName)}, ${countSql})) as ${quoteIdent(name)}`)
          continue
        }
        const order = this.orderSql(child, scope.order)
        const limit = scope.limit != null ? ` limit ${Math.max(0, Math.floor(scope.limit))}` : ''
        const offset = scope.offset != null ? ` offset ${Math.max(0, Math.floor(scope.offset))}` : ''
        const inner = `select ${sub.items.join(', ')} from public.${quoteIdent(link.table)} ${child.alias}${whereSql}${order}${limit}${offset}`
        if (node.spread) {
          if (!link.toOne) throw unsupported('spreading a to-many embed')
          // `...rel(cols)`: the embedded columns become top-level columns.
          for (const childNode of node.children) {
            if (childNode.kind !== 'field') throw unsupported('a spread embed with nested items')
            const colName = childNode.alias ?? childNode.column
            items.push(`(select x.${quoteIdent(colName)} from (${inner}) x) as ${quoteIdent(colName)}`)
          }
          continue
        }
        if (link.toOne) items.push(`(select row_to_json(x) from (${inner}) x) as ${quoteIdent(name)}`)
        else items.push(`(select coalesce(json_agg(row_to_json(x)), '[]'::json) from (${inner}) x) as ${quoteIdent(name)}`)
      }
    }
    if (aggregates) {
      // Aggregates group by every non-aggregate field (PostgREST's behaviour).
      const groupBy = nodes.filter((n): n is FieldNode => n.kind === 'field' && !n.aggregate).map((n) => this.columnRef(source, n.column, n.jsonPath))
      ;(items as string[] & { groupBy?: string[] }).groupBy = groupBy
    }
    return { items, innerConditions }
  }

  private embedPaths(nodes: SelectNode[], prefix = '', paths = new Set<string>()): Set<string> {
    for (const node of nodes) {
      if (node.kind !== 'embed') continue
      const name = prefix ? `${prefix}.${node.alias ?? node.relation}` : (node.alias ?? node.relation)
      paths.add(name)
      if (node.alias) paths.add(prefix ? `${prefix}.${node.relation}` : node.relation)
      this.embedPaths(node.children, name, paths)
    }
    return paths
  }

  /** `rel=is.null` resolution for top-level filters: an EXISTS over the embedded relation (with its own filters). */
  private embedExists(source: Source, nodes: SelectNode[], scopes: Map<string, Scoped>, params: Params) {
    return (name: string): string | null => {
      const node = nodes.find((n): n is EmbedNode => n.kind === 'embed' && (n.alias ?? n.relation) === name)
      if (!node || !source.table) return null
      const link = this.resolveEmbed(source.table, node.relation, node.hint)
      const child: Source = { alias: nextAlias(), table: link.table, columns: [] }
      const scope = scopes.get(name) ?? emptyScope()
      const where = [this.joinCondition(source, child, link), ...scope.filters.map((f) => this.filterSql(child, f, params))]
      return `exists (select 1 from public.${quoteIdent(link.table)} ${child.alias} where ${where.join(' and ')})`
    }
  }

  /** The body of a read over `fromSql` (a table or a function call), returning one row: body json [, total bigint]. */
  private readBody(fromSql: string, source: Source, url: URL, single: boolean, countAll: boolean, params: Params, rangeHeader?: string | null): string {
    const nodes = parseSelect(url.searchParams.get('select') ?? '*')
    const scopes = scopeParams(url.searchParams, this.embedPaths(nodes))
    const top = scopes.get('')!
    const { items, innerConditions } = this.projection(source, nodes, scopes, '', params)
    const resolver = this.embedExists(source, nodes, scopes, params)
    const where = [...top.filters.map((f) => this.filterSql(source, f, params, resolver)), ...innerConditions]
    const whereSql = where.length ? ` where ${where.join(' and ')}` : ''
    const groupBy = (items as string[] & { groupBy?: string[] }).groupBy
    const groupSql = groupBy?.length ? ` group by ${groupBy.join(', ')}` : ''
    let limit = top.limit
    let offset = top.offset
    if (rangeHeader && limit == null) {
      const m = /^(\d+)-(\d*)$/.exec(rangeHeader.trim())
      if (m) { offset = Number(m[1]); if (m[2] !== '') limit = Number(m[2]) - Number(m[1]) + 1 }
    }
    const limitSql = limit != null ? ` limit ${Math.max(0, Math.floor(limit))}` : ''
    const offsetSql = offset != null ? ` offset ${Math.max(0, Math.floor(offset))}` : ''
    const order = this.orderSql(source, top.order)
    const selected = `select ${items.join(', ')} from ${fromSql} ${source.alias}${whereSql}${groupSql}`
    const total = countAll ? `, (select count(*) from (${selected}) c) as total` : ''
    return `select coalesce(json_agg(row_to_json(r)), '[]'::json) as body${total} from (${selected}${order}${limitSql}${offsetSql}) r`
  }

  // --- entry point ------------------------------------------------------------------------------------------------

  translate(method: string, url: URL, headers: Headers, body: unknown): Statement {
    aliasCounter = 0
    const prefer = (headers.get('prefer') ?? '').split(',').map((s) => s.trim())
    const accept = headers.get('accept') ?? ''
    const single = accept.includes('vnd.pgrst.object')
    const countAll = prefer.includes('count=exact') || prefer.includes('count=planned') || prefer.includes('count=estimated')
    const representation = prefer.includes('return=representation')
    const segments = url.pathname.split('/').filter(Boolean) // rest, v1, <table> | rpc, <fn>
    if (segments[0] !== 'rest' || segments[1] !== 'v1') throw new PostgrestError(404, 'PGRST000', 'Unknown REST path')
    const profile = headers.get('accept-profile') ?? headers.get('content-profile')
    if (profile && profile !== 'public') throw new PostgrestError(406, 'PGRST106', 'The schema must be one of the following: public')
    const params = new Params()

    if (segments[2] === 'rpc') return this.rpc(segments[3], method, url, headers, body, params, single, countAll)

    const table = segments[2]
    const rel = this.relation(table)
    const source: Source = { alias: 't0', table, columns: [] }
    const from = `public.${quoteIdent(table)}`

    if (method === 'GET' || method === 'HEAD') {
      const sql = this.readBody(from, source, url, single, countAll, params, headers.get('range'))
      return { sql, params: params.values, shape: { kind: 'rows', single, countAll }, status: 200, mutation: false }
    }

    if (method === 'POST') {
      const rows = Array.isArray(body) ? body : [body]
      if (!rows.length || rows.some((r) => !r || typeof r !== 'object' || Array.isArray(r))) throw new PostgrestError(400, 'PGRST102', 'Empty or invalid json')
      const columnsParam = url.searchParams.get('columns')
      const columns = columnsParam
        ? columnsParam.split(',').map((c) => c.replace(/^"|"$/g, ''))
        : Object.keys(rows[0] as object)
      for (const c of columns) if (!rel.columns.some((col) => col.name === c)) throw new PostgrestError(400, 'PGRST204', `Could not find the '${c}' column of '${table}' in the schema cache`)
      const missingDefault = prefer.includes('missing=default')
      const cols = columns.map(quoteIdent).join(', ')
      if (missingDefault && rows.some((r) => columns.some((c) => !(c in (r as object))))) throw unsupported('missing=default inserts with absent keys')
      const payload = params.add(JSON.stringify(rows))
      const values = `(${cols}) select ${cols} from json_populate_recordset(null::public.${quoteIdent(table)}, ${payload}::json)`
      const resolution = prefer.find((p) => p.startsWith('resolution='))
      let conflict = ''
      if (resolution) {
        const onConflict = url.searchParams.get('on_conflict')?.split(',').map((c) => c.trim()) ?? rel.pk
        if (!onConflict.length) throw unsupported('an upsert without a primary key')
        if (resolution === 'resolution=ignore-duplicates') conflict = ` on conflict (${onConflict.map(quoteIdent).join(', ')}) do nothing`
        else {
          // PostgREST sets every column of the payload, the conflict key included, so the caller needs UPDATE on all of them.
          // Leaving the key out here once hid a refused save (festival colour, explored guides) from the Demo and its tests.
          conflict = ` on conflict (${onConflict.map(quoteIdent).join(', ')}) do update set ${columns.map((c) => `${quoteIdent(c)} = excluded.${quoteIdent(c)}`).join(', ')}`
        }
      }
      const insert = `insert into ${from} ${values}${conflict}`
      return this.mutationStatement(insert, source, url, representation, single, countAll, params, 201)
    }

    if (method === 'PATCH') {
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PostgrestError(400, 'PGRST102', 'Empty or invalid json')
      const columns = Object.keys(body as object)
      if (!columns.length) throw new PostgrestError(400, 'PGRST102', 'Empty or invalid json')
      for (const c of columns) if (!rel.columns.some((col) => col.name === c)) throw new PostgrestError(400, 'PGRST204', `Could not find the '${c}' column of '${table}' in the schema cache`)
      const payload = params.add(JSON.stringify(body))
      const filters = this.mutationFilters(source, url, params)
      const set = `(${columns.map(quoteIdent).join(', ')}) = (select ${columns.map(quoteIdent).join(', ')} from json_populate_record(null::public.${quoteIdent(table)}, ${payload}::json))`
      const update = `update ${from} t0 set ${columns.length === 1 ? `${quoteIdent(columns[0])} = (select ${quoteIdent(columns[0])} from json_populate_record(null::public.${quoteIdent(table)}, ${payload}::json))` : set}${filters}`
      return this.mutationStatement(update, source, url, representation, single, countAll, params, 200)
    }

    if (method === 'DELETE') {
      const filters = this.mutationFilters(source, url, params)
      const del = `delete from ${from} t0${filters}`
      return this.mutationStatement(del, source, url, representation, single, countAll, params, 200)
    }

    throw new PostgrestError(405, 'PGRST000', `Method ${method} is not supported`)
  }

  private mutationFilters(source: Source, url: URL, params: Params): string {
    const scopes = scopeParams(url.searchParams, new Set())
    const top = scopes.get('')!
    const where = top.filters.map((f) => this.filterSql(source, f, params))
    return where.length ? ` where ${where.join(' and ')}` : ''
  }

  private mutationStatement(mutation: string, source: Source, url: URL, representation: boolean, single: boolean, countAll: boolean, params: Params, okStatus: number): Statement {
    if (!representation) {
      // return=minimal: no RETURNING, so a write that RLS lets through but does not let the writer read still succeeds.
      const sql = countAll ? `with m as (${mutation} returning 1) select count(*) as total from m` : mutation
      return { sql, params: params.values, shape: { kind: 'minimal' }, status: okStatus === 201 ? 201 : 204, mutation: true }
    }
    const nodes = parseSelect(url.searchParams.get('select') ?? '*')
    const scopes = scopeParams(new URLSearchParams([...url.searchParams].filter(([k]) => k.includes('.') && !['on_conflict', 'columns'].includes(k))), this.embedPaths(nodes))
    const cte: Source = { alias: 'm0', table: source.table, columns: [] }
    const { items } = this.projection(cte, nodes, scopes, '', params)
    const sql = `with m as (${mutation} returning *) select coalesce(json_agg(row_to_json(r)), '[]'::json) as body, (select count(*) from m) as total from (select ${items.join(', ')} from m m0) r`
    return { sql, params: params.values, shape: { kind: 'rows', single, countAll }, status: okStatus, mutation: true }
  }

  private rpc(name: string, method: string, url: URL, headers: Headers, body: unknown, params: Params, single: boolean, countAll: boolean): Statement {
    const fn = this.schema.functions[name]
    if (!fn) throw new PostgrestError(404, 'PGRST202', `Could not find the function public.${name} in the schema cache`)
    let args: Record<string, unknown> = {}
    if (method === 'POST') {
      if (body != null && (typeof body !== 'object' || Array.isArray(body))) throw unsupported('positional RPC arguments')
      args = (body ?? {}) as Record<string, unknown>
    } else if (method === 'GET' || method === 'HEAD') {
      for (const arg of fn.args) { const v = url.searchParams.get(arg.name); if (v != null) args[arg.name] = v }
    } else throw new PostgrestError(405, 'PGRST101', 'Only GET and POST are allowed for RPC')
    const named: string[] = []
    for (const [key, value] of Object.entries(args)) {
      const arg = fn.args.find((a) => a.name === key)
      if (!arg) throw new PostgrestError(404, 'PGRST202', `Could not find the function public.${name}(${Object.keys(args).join(', ')}) in the schema cache`)
      named.push(`${quoteIdent(key)} => ${params.add(toPgText(value, arg.type))}::${arg.type}`)
    }
    for (const arg of fn.args) {
      if (!(arg.name in args) && !arg.hasDefault) {
        throw new PostgrestError(404, 'PGRST202', `Could not find the function public.${name}(${Object.keys(args).join(', ')}) in the schema cache`)
      }
    }
    const call = `public.${quoteIdent(name)}(${named.join(', ')})`
    const mutation = true // functions may write; the journal decides from captured changes
    if (fn.returns === 'void') return { sql: `select ${call}`, params: params.values, shape: { kind: 'void' }, status: 200, mutation }
    if (fn.returns === 'scalar') return { sql: `select to_json(${call}) as body`, params: params.values, shape: { kind: 'scalar' }, status: 200, mutation }
    // `returns setof integer` and the like: a list of bare values, not of rows. The one use reads it whole.
    if (fn.returns === 'set' && !fn.returnTable && fn.outColumns.length === 0) {
      return { sql: `select coalesce(json_agg(t0), '[]'::json) as body from ${call} t0`, params: params.values, shape: { kind: 'scalar' }, status: 200, mutation }
    }
    const source: Source = { alias: 't0', table: fn.returnTable, columns: fn.outColumns }
    if (fn.returns === 'composite') {
      // One row: PostgREST returns the object itself (or null when every column is null for a function returning a row).
      const sql = this.readBody(`${call}`, source, url, true, false, params)
      return { sql, params: params.values, shape: { kind: 'rows', single: true, countAll: false, composite: true }, status: 200, mutation }
    }
    const sql = this.readBody(`${call}`, source, url, single, countAll, params, headers.get('range'))
    return { sql, params: params.values, shape: { kind: 'rows', single, countAll }, status: 200, mutation }
  }
}

function quoteLiteral(value: string) { return `'${value.replace(/'/g, "''")}'` }

/** A JSON argument value as PostgreSQL input text for a parameter cast to `type`. */
export function toPgText(value: unknown, type: string): string | null {
  if (value === null || value === undefined) return null
  if (type === 'json' || type === 'jsonb') return JSON.stringify(value)
  if (type.endsWith('[]')) {
    if (!Array.isArray(value)) return String(value)
    const element = (v: unknown): string => {
      if (v === null || v === undefined) return 'NULL'
      if (Array.isArray(v)) return `{${v.map(element).join(',')}}`
      const text = typeof v === 'object' ? JSON.stringify(v) : String(v)
      return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
    }
    return `{${value.map(element).join(',')}}`
  }
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

/** Maps a PostgreSQL error to PostgREST's HTTP status (https://postgrest.org/en/stable/references/errors.html). */
export function statusForPgError(code: string | undefined, authenticated: boolean): number {
  if (!code) return 500
  if (code === '42501') return authenticated ? 403 : 401
  if (code === '23505' || code === '23503') return 409
  if (code === '25006') return 405
  if (code === 'P0001') return 400
  if (code.startsWith('08')) return 503
  if (code.startsWith('09') || code.startsWith('0L') || code.startsWith('0P')) return 500
  if (code === '42883' || code === '42P01') return 404
  if (code === '53400' || code === '54000') return 500
  if (code.startsWith('22') || code.startsWith('23') || code.startsWith('42')) return 400
  if (code.startsWith('PT')) return Number(code.slice(2)) || 400
  return 400
}
