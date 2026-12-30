// Baseline generator (DR-150; docs: supabase/README.md, "Rolling baseline convention"). Pure: turns the catalog that
// supabase/diagnostics/baseline-catalog.sql prints into the three files of a baseline revision (schema, logic, security), and writes nothing.
//
// The catalog is read from a database that holds the previous revision plus every incremental migration, so the files are the final state of
// that schema, with superseded definitions and intermediate steps gone. Function bodies are the database's own text, byte for byte. The
// generator refuses (GeneratorError, with every reason) rather than leave out anything it cannot write, and the test of this file proves the
// round trip: the files install a database whose catalog is the one they were generated from.
//
// The catalog does not hold the notes that authors wrote above a definition (why a function runs as its owner, which lock comes first), so
// they are read from the migration files (authoredNotesOf) and written above the same definition. Area headings and the introduction of each
// migration are not carried over: they live in the files the archive keeps. What is generated is mechanical and deterministic.

export class GeneratorError extends Error {
  constructor(reasons) { super(`the baseline cannot be generated:\n- ${reasons.join('\n- ')}`); this.reasons = reasons }
}

const API_ROLES = 'public, anon, authenticated, service_role'
const q = (text) => `'${String(text).replace(/'/g, "''")}'`
const qualified = (o) => `${o.schema}.${o.name}`
const signature = (f) => `${f.schema}.${f.name}(${f.arguments})`
const bar = (title) => `-- ${'='.repeat(116)}\n-- ${title}\n-- ${'='.repeat(116)}`
const comment = (kind, target, text) => `comment on ${kind} ${target} is\n  ${q(text)};`
const list = (items, indent = '  ') => items.join(`,\n${indent}`)
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/** The initialization rows of a revision: the `insert into` lines of its schema file, per table. One statement per line, ending with a semicolon. */
export function initializationOf(schemaText) {
  const inserts = schemaText.split('\n').filter((l) => /^insert into /i.test(l))
  for (const l of inserts) if (!l.endsWith(';')) throw new GeneratorError([`an initialization statement spans several lines: ${l.slice(0, 60)}`])
  return inserts
}
/**
 * The initialization rows that migrations after the revision add, one line each: a settings row with nothing but its table's defaults, or one row of constants that
 * says what happens when it exists already (`on conflict`). Other inserts of a migration work on existing data. The rows of a table that a later one drops go with it.
 */
export const initializationAfter = (texts) => texts.flatMap((t, i) => {
  const dropped = new Set(texts.slice(i).flatMap((later) => [...later.matchAll(/^drop table (private\.\w+);/gm)].map(([, name]) => name)))
  return t.split('\n').map((l) => l.trimEnd()).filter((l) => /^insert into private\.\w+ (?:default values|\([\w, ]+\) values \(.*\) on conflict \([\w, ]+\) do (?:nothing|update set .+));$/.test(l) && !dropped.has(/^insert into (private\.\w+)/.exec(l)[1]))
})

/** The `create extension` statements of a revision's schema file, verbatim: the application's own extensions, not whatever else a platform installs. */
export const extensionsOf = (schemaText) => schemaText.split('\n').filter((l) => /^create extension /i.test(l))

/**
 * CHECK constraints that were written with BETWEEN, by constraint name, as authored. The catalog stores BETWEEN as a nested AND and prints it with
 * explicit parentheses, which PostgreSQL parses back into a flat AND, so only the authored text installs the same expression. The files given
 * are read in order (the previous revision, then each incremental) and the last text of a constraint wins; a later text without BETWEEN removes it.
 * @param {string[]} texts the SQL text of each file
 * @returns {Map<string, string>} name -> `check (...)`
 */
export function authoredChecksOf(texts) {
  const found = new Map()
  for (const raw of texts) {
    const text = raw.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n')
    for (const m of text.matchAll(/constraint\s+(\w+)\s+check\s*\(/gi)) {
      let depth = 1, quoted = false, i = m.index + m[0].length
      for (; i < text.length && depth; i++) {
        const c = text[i]
        if (c === "'") quoted = !quoted
        else if (!quoted && c === '(') depth++
        else if (!quoted && c === ')') depth--
      }
      const body = text.slice(m.index + m[0].length - 1, i).replace(/\s+/g, ' ')
      if (/\bbetween\b/i.test(body)) found.set(m[1], `check ${body}`); else found.delete(m[1])
    }
  }
  return found
}

const NOTED = [
  ['function', /^create (?:or replace )?function ([\w.]+)/i], ['view', /^create (?:or replace )?view ([\w.]+)/i], ['table', /^create table (?:if not exists )?([\w.]+)/i],
  ['type', /^create type ([\w.]+)/i], ['index', /^create (?:unique )?index (?:if not exists )?(\w+)/i],
  ['trigger', /^create (?:or replace )?(?:constraint )?trigger (\w+)\s[^;]*?\son ([\w.]+)/i], ['policy', /^create policy "?([\w ]+?)"?\s+on ([\w.]+)/i],
  ['function', /^grant execute on function ([\w.]+)\s*\([^)]*\)\s+to /i], ['table', /^grant [\w\s,()]+?\son table ([\w.]+)\s+to /i],
]
const DROPPED = /^drop (function|view|table|type|index|trigger|policy) (?:if exists )?"?([\w.]+)"?(?:\s*\([^)]*\))?(?:\s+on ([\w.]+))?/i
const BAR = /[=-]{10,}\s*$/
const AUTH_TRIGGERS = '-- On the platform tables auth.users and auth.identities (the application owns these triggers).'
const noteKey = (kind, name, table) => `${kind} ${name.toLowerCase()}${table ? ` on ${table.toLowerCase()}` : ''}`

/**
 * The notes authors wrote above a definition, which the catalog does not hold: the comment lines directly above the statement that creates a function,
 * view, table, type, index, trigger or policy (a blank line or a ruled heading ends a note), those inside a table, under the name of the column or
 * constraint they stand above, and those above a grant on one function or one table. A later definition of the same object adds its note after the
 * earlier ones; dropping the object drops its notes. A note from an incremental migration starts with that file's version, so a reader finds the file
 * in the archive and sees which of two notes is the later. Notes above anything else (a grant on several objects, a block of statements) stay there.
 * @param {{ name: string, text: string }[]} files the previous revision, then each incremental migration, in order
 * @returns {Map<string, string[]>} object -> comment lines
 */
export function authoredNotesOf(files) {
  const notes = new Map()
  for (const { name, text } of files) {
    const version = /_baseline_r\d+_/.test(name) ? '' : `${name.slice(0, 14)}: `
    const add = (key, lines) => { if (lines.length) notes.set(key, [...(notes.get(key) ?? []), ...lines.map((l, i) => (i || !version ? l : l.replace(/^--\s?/, `-- ${version}`)))]) }
    const lines = text.split('\n')
    let body = null, table = null, above = []
    lines.forEach((line, i) => {
      if (body) { if (line.includes(body)) body = null; above = []; return }
      const opened = /\$\w*\$/.exec(line)?.[0]
      if (opened && line.split(opened).length === 2) body = opened
      const remark = /^\s*(--.*?)\s*$/.exec(line)?.[1]
      if (remark !== undefined) { above = BAR.test(remark) || remark === AUTH_TRIGGERS ? [] : [...above, remark]; return }
      const found = above
      above = []
      if (table) {
        const member = /^\s+(?:constraint\s+)?"?(\w+)/i.exec(line)?.[1]
        if (found.length && member) add(table, [found[0].replace(/^--\s?/, `-- ${member}: `), ...found.slice(1)])
        if (/^\)/.test(line)) table = null
        return
      }
      if (!/^\w/.test(line)) return
      const statement = lines.slice(i, i + 12).join('\n')
      const dropped = DROPPED.exec(statement)
      if (dropped) { notes.delete(noteKey(dropped[1].toLowerCase(), dropped[2], dropped[3])); above = found; return } // dropped to be created again: the note is about the new one
      for (const [kind, form] of NOTED) {
        const m = form.exec(statement)
        if (!m) continue
        add(noteKey(kind, m[1], m[2]), found)
        if (/^create table/i.test(line) && !/;\s*$/.test(line)) table = noteKey(kind, m[1])
      }
    })
  }
  return notes
}

/** The three versions of a revision: the first, and one and two minutes later (as revision r1 did). */
export function revisionVersions(version) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(version)
  if (!m) throw new GeneratorError([`the version ${version} is not 14 digits`])
  const at = (extra) => new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5] + extra, +m[6])).toISOString().replace(/\D/g, '').slice(0, 14)
  return [version, at(1), at(2)]
}

function check(catalog, previous) {
  const bad = []
  const { owner } = catalog
  for (const u of catalog.unsupported) bad.push(`unsupported object: ${u}`)
  const aclProblems = (what, acl) => { for (const a of acl ?? []) if (a.grantable || a.grantor !== owner) bad.push(`${what}: a privilege with a grant option or from another grantor (${a.grantee})`) }
  const tables = catalog.relations.filter((r) => r.kind === 'r')
  const sequences = catalog.relations.filter((r) => r.kind === 'S')
  for (const r of catalog.relations) {
    if (!['r', 'v', 'S'].includes(r.kind)) bad.push(`${qualified(r)} is a relation of kind ${r.kind} (only tables, views and identity sequences are supported)`)
    if (r.owner !== owner) bad.push(`${qualified(r)} is owned by ${r.owner}, not ${owner}`)
    aclProblems(qualified(r), r.acl)
    if (r.kind !== 'r' && r.kind !== 'v') continue
    if (r.persistence !== 'p' || (r.kind === 'r' && r.options) || r.rules > 0) bad.push(`${qualified(r)} is unlogged, has storage options or has rules`)
    for (const c of r.columns) {
      if (c.generated && (c.generated !== 's' || c.default === null)) bad.push(`${qualified(r)}.${c.name} is a generated column that is not stored`)
      if (r.kind === 'r' && c.collation) bad.push(`${qualified(r)}.${c.name} has a collation of its own`)
      if (r.kind === 'v' && c.default !== null) bad.push(`${qualified(r)}.${c.name} is a view column with a default`)
      aclProblems(`${qualified(r)}.${c.name}`, c.acl)
    }
    for (const t of r.triggers) if (t.enabled !== 'O') bad.push(`trigger ${t.name} on ${qualified(r)} is not enabled`)
  }
  for (const s of sequences) {
    const owned = tables.some((t) => s.schema === t.schema && t.columns.some((c) => c.identity && s.name === `${t.name}_${c.name}_seq`))
    if (!owned) bad.push(`${qualified(s)} is a sequence that no identity column owns`)
    if ((s.acl ?? []).some((a) => a.grantee !== owner)) bad.push(`${qualified(s)} has a privilege for a role other than its owner`)
  }
  for (const t of catalog.types) if (t.acl) bad.push(`type ${t.schema}.${t.name} has privileges of its own`)
  for (const t of catalog.authTriggers) if (t.enabled !== 'O') bad.push(`trigger ${t.name} on ${t.table} is not enabled`)
  for (const f of catalog.functions) {
    if (f.kind !== 'f') bad.push(`${signature(f)} is not an ordinary function`)
    if (f.owner !== owner) bad.push(`${signature(f)} is owned by ${f.owner}`)
    if (f.acl === null) bad.push(`${signature(f)} keeps the default privileges (PUBLIC may execute it)`)
    aclProblems(signature(f), f.acl)
    if (!/^CREATE OR REPLACE FUNCTION /.test(f.definition)) bad.push(`${signature(f)}: the definition has an unexpected form`)
  }
  for (const statement of previous.extensions) {
    const m = /^create extension if not exists "?([\w-]+)"? with schema (\w+);$/i.exec(statement)
    if (!m) bad.push(`an extension statement has an unexpected form: ${statement.slice(0, 60)}`)
    else if (!catalog.extensions.some((e) => e.name === m[1] && e.schema === m[2])) bad.push(`the extension ${m[1]} is not installed in schema ${m[2]} of the source database`)
  }
  const priv = catalog.schemas.find((s) => s.name === 'private')
  if (!priv) bad.push('the private schema does not exist')
  else { if (priv.owner !== owner) bad.push('the private schema is owned by another role'); aclProblems('schema private', priv.acl) }
  // The initialization rows come from the previous revision and the migrations after it; the database must hold exactly those.
  const wanted = {}
  for (const l of previous.initialization) { const t = /^insert into ([\w.]+)/i.exec(l)?.[1]; wanted[t] = (wanted[t] ?? 0) + 1 }
  for (const t of tables) if ((t.rows ?? 0) !== (wanted[qualified(t)] ?? 0)) bad.push(`${qualified(t)} holds ${t.rows} rows, the initialization statements write ${wanted[qualified(t)] ?? 0}`)
  for (const name of Object.keys(wanted)) if (!tables.some((t) => qualified(t) === name)) bad.push(`an initialization statement writes ${name}, which is not a table`)
  if (bad.length) throw new GeneratorError(bad)
}

/** Grants by grantee, in the order the database stores them (the order they were first granted in), for everything except the owner's own privileges. */
const grantsOf = (acl, owner) => {
  const by = new Map()
  for (const a of acl ?? []) if (a.grantee !== owner) by.set(a.grantee, [...(by.get(a.grantee) ?? []), a.privilege.toLowerCase()])
  return [...by].map(([grantee, privileges]) => [grantee, privileges.sort()])
}

function tableDdl(r, authored) {
  const width = Math.min(Math.max(...r.columns.map((c) => c.name.length)), 30)
  const columns = r.columns.map((c) => {
    let s = `${c.name.padEnd(width)} ${c.type}`
    if (c.identity) s += c.identity === 'a' ? ' generated always as identity' : ' generated by default as identity'
    else if (c.generated) s += ` generated always as (${c.default}) stored`
    else if (c.default !== null) s += ` default ${c.default}`
    if (c.notnull) s += ' not null'
    return s
  })
  const constraints = r.constraints.filter((c) => ['p', 'u', 'c', 'x'].includes(c.type)).map((c) => `constraint ${c.name} ${(c.type === 'c' && authored.get(c.name)) || c.definition.replace(/ NOT VALID$/, '')}`)
  return `create table ${qualified(r)} (\n${[...columns, ...constraints].map((l) => `  ${l}`).join(',\n')}\n);`
}

/** `schema.name` references in SQL text; `called` keeps only those followed by a parenthesis. */
const references = (text, called) => [...text.matchAll(called ? /\b([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s*\(/gi : /\b([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\b/gi)].map((m) => m[1].toLowerCase())
const isView = (o) => o.kind === 'v'
const bodyOf = (f) => f.definition.slice(f.definition.indexOf('$function$'))

/**
 * Orders functions and views so that each follows what it needs when it is created: a view the functions and views its query names, any
 * function the views it names (a return type, or a language sql body), and a language sql function the functions its body calls (it is
 * validated when it is created). Anything else keeps the order of the names. A cycle (only a false match on text) is broken at the second visit.
 */
function ordered(objects) {
  const functions = new Map(objects.filter((o) => !isView(o)).map((f) => [`${f.schema}.${f.name}`, f]))
  const views = new Map(objects.filter(isView).map((v) => [qualified(v), v]))
  const needs = (o) => {
    const wanted = isView(o)
      ? [...references(o.definition, true).map((n) => functions.get(n)), ...references(o.definition, false).map((n) => views.get(n))]
      : [...references(o.definition, false).map((n) => views.get(n)), ...(o.language === 'sql' ? references(bodyOf(o), true).map((n) => functions.get(n)) : [])]
    return [...new Set(wanted.filter((x) => x && x !== o))]
  }
  const out = [], seen = new Set()
  const visit = (o) => { if (seen.has(o)) return; seen.add(o); for (const n of needs(o)) visit(n); out.push(o) }
  const key = (o) => (isView(o) ? qualified(o) : signature(o))
  for (const o of [...objects].sort((a, b) => byName(key(a), key(b)))) visit(o)
  return out
}

/** The functions that must exist before the tables: those a constraint, default or index calls, and what their bodies call. */
function earlyFunctions(functions) {
  const early = new Set(functions.filter((f) => f.early))
  const names = new Map(functions.map((f) => [`${f.schema}.${f.name}`, f]))
  for (let grew = true; grew;) {
    grew = false
    for (const f of [...early]) if (f.language === 'sql') for (const n of references(bodyOf(f), true)) {
      const callee = names.get(n)
      if (callee && !early.has(callee)) { early.add(callee); grew = true }
    }
  }
  return ordered([...early])
}

const functionDdl = (f) => {
  const lines = [f.definition.replace(/^CREATE OR REPLACE FUNCTION /, 'create function ').replace(/\s*$/, ';')]
  if (f.comment) lines.push(comment('function', signature(f), f.comment))
  return lines.join('\n')
}

const viewDdl = (v) => {
  const options = v.options ? ` with (${v.options.map((o) => o.replace('=', ' = ')).join(', ')})` : ''
  return [`create view ${qualified(v)}${options} as\n${v.definition.replace(/;?\s*$/, ';')}`,
    ...(v.comment ? [comment('view', qualified(v), v.comment)] : []),
    ...v.columns.filter((c) => c.comment).map((c) => comment('column', `${qualified(v)}.${c.name}`, c.comment))].join('\n')
}

const policyDdl = (p) => {
  const parts = [`create policy ${p.name}\n  on ${p.table}`, `  as ${p.permissive ? 'permissive' : 'restrictive'}`, `  for ${{ r: 'select', a: 'insert', w: 'update', d: 'delete', '*': 'all' }[p.command]}`, `  to ${p.roles.join(', ')}`]
  if (p.using !== null) parts.push(`  using (${p.using})`)
  if (p.check !== null) parts.push(`  with check (${p.check})`)
  const lines = [`${parts.join('\n')};`]
  if (p.comment) lines.push(comment('policy', `${p.name} on ${p.table}`, p.comment))
  return lines.join('\n')
}

/**
 * @param {object} catalog    what supabase/diagnostics/baseline-catalog.sql printed, parsed
 * @param {object} options
 * @param {string} options.revision        'r2'
 * @param {string} options.version         the version of the first file (the others follow at one and two minutes)
 * @param {string} options.previousRevision 'r1'
 * @param {string} options.previousLineage 'baseline-r1': the lineage whose archive keeps the superseded files
 * @param {string[]} options.initialization the `insert into` statements of the previous revision's schema file (initializationOf) and of the migrations after it (initializationAfter)
 * @param {string[]} options.extensions the `create extension` statements of the previous revision's schema file (extensionsOf)
 * @param {Map<string, string>} [options.authoredChecks] authoredChecksOf the previous revision and the incrementals
 * @param {Map<string, string[]>} [options.authoredNotes] authoredNotesOf the previous revision and the incrementals
 * @returns {{ files: { name: string, text: string }[], notices: string[] }}
 */
export function renderBaseline(catalog, { revision, version, previousRevision, previousLineage, initialization, extensions, authoredChecks = new Map(), authoredNotes = new Map() }) {
  if (!/^r\d+$/.test(revision)) throw new GeneratorError([`the revision ${revision} is not r<number>`])
  check(catalog, { initialization, extensions })
  const versions = revisionVersions(version)
  const names = ['schema', 'logic', 'security'].map((part, i) => `${versions[i]}_baseline_${revision}_${part}.sql`)
  const owner = catalog.owner
  const tables = catalog.relations.filter((r) => r.kind === 'r').sort((a, b) => byName(qualified(a), qualified(b)))
  const sequences = catalog.relations.filter((r) => r.kind === 'S').sort((a, b) => byName(qualified(a), qualified(b)))
  const views = catalog.relations.filter((r) => r.kind === 'v').sort((a, b) => byName(qualified(a), qualified(b)))
  // Tables and views share their privilege statements.
  const granted = [...tables, ...views].sort((a, b) => byName(qualified(a), qualified(b)))
  const early = earlyFunctions(catalog.functions)
  const earlySet = new Set(early)
  const objects = ordered([...catalog.functions.filter((f) => !earlySet.has(f)), ...views])
  const later = objects.filter((o) => !isView(o))
  const notices = []
  for (const t of tables) for (const c of t.constraints) if (!c.validated) notices.push(`${qualified(t)}.${c.name} is NOT VALID in the source and is validated in ${revision} (an empty installation); name it in the equivalence policy`)
  const written = new Set()
  const noted = (kind, name, table) => { const key = noteKey(kind, name, table); written.add(key); return authoredNotes.get(key) ?? [] }

  const header = (n, title, lines) => [`-- Show Tracker V2 · baseline revision ${revision} · file ${n} of 3: ${title}`, '--', ...lines.map((l) => (l ? `-- ${l}` : '--')), ''].join('\n')
  const filesList = names.map((f, i) => `${f}  ${['structure', 'functions, RPCs and triggers', 'privileges and row-level security policies'][i]}`)
  const intro = [
    `Revision ${revision} of the consolidated baseline: the final state of revision ${previousRevision} plus every incremental migration folded into it.`,
    '',
    'Files, in order (apply all three before the application connects):', ...filesList, '',
    `This revision replaces ${previousRevision} and the incremental migrations folded into it for NEW databases. Those files, their checksums and a manifest are`,
    `archived unchanged in supabase/migration-archive/${previousLineage}/. A database built from ${previousRevision} does not run these files (this one refuses); it receives`,
    'incremental migrations only, the archived ones included. See supabase/README.md.', '',
    'Generated by scripts/generate-baseline.mjs from the catalog of that database (supabase/diagnostics/baseline-catalog.sql). Function bodies are the',
    'database\'s own text. The notes above a definition are its authors\', oldest first. One that starts with a version comes from that incremental migration,',
    'which the archive holds, and speaks of that file ("above", "below", "as before"); where two notes differ, the later one holds.',
  ]

  // ---- file 1: schema -------------------------------------------------------------------------------------------------------
  const f1 = [header(1, 'structure', ['Installs an EMPTY database: extensions, the private schema, types, tables with their keys, foreign keys, indexes and the initialization rows.',
    'Row-level security is switched on together with each table, so a table is never readable between this file and the security file.', '', ...intro]),
  'begin;', '',
  '-- Refuse anything but an empty database: the private schema, or any relation in public (tables, views, sequences), means it is not.',
  `do $$\nbegin\n  if to_regnamespace('private') is not null\n     or exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')) then\n    raise exception 'This database already holds the Show Tracker schema or other application objects. The baseline installs an empty database only.';\n  end if;\nend\n$$;\n`,
  bar('Extensions and schemas'),
  ...extensions,
  '', 'create schema private;',
  ...(catalog.schemas.find((s) => s.name === 'private').comment ? [comment('schema', 'private', catalog.schemas.find((s) => s.name === 'private').comment)] : []),
  '-- No API role may reach the private schema, whatever default privileges the platform applies to a new schema. The security file grants usage.',
  `revoke all on schema private from ${API_ROLES};`, '',
  bar('Types'),
  ...catalog.types.flatMap((t) => [...noted('type', `${t.schema}.${t.name}`), `create type ${t.schema}.${t.name} as enum (${t.labels.map(q).join(', ')});`, ...(t.comment ? [comment('type', `${t.schema}.${t.name}`, t.comment)] : [])]),
  '',
  ...(early.length ? [bar('Functions that table constraints, defaults and indexes call'), ...early.flatMap((f) => [...noted('function', `${f.schema}.${f.name}`), functionDdl(f), '']) ] : []),
  bar('Tables'),
  ...tables.flatMap((r) => [...noted('table', qualified(r)), tableDdl(r, authoredChecks),
    ...(r.rls ? [`alter table ${qualified(r)} enable row level security;`] : []), ...(r.force ? [`alter table ${qualified(r)} force row level security;`] : []),
    ...(r.comment ? [comment('table', qualified(r), r.comment)] : []),
    ...r.columns.filter((c) => c.comment).map((c) => comment('column', `${qualified(r)}.${c.name}`, c.comment)),
    ...r.constraints.filter((c) => c.comment).map((c) => comment('constraint', `${c.name} on ${qualified(r)}`, c.comment)), '']),
  bar('Foreign keys'),
  ...tables.flatMap((r) => r.constraints.filter((c) => c.type === 'f').flatMap((c) => [`alter table ${qualified(r)}\n  add constraint ${c.name} ${c.definition.replace(/ NOT VALID$/, '')};`,
    ...(c.comment ? [comment('constraint', `${c.name} on ${qualified(r)}`, c.comment)] : [])])),
  '', bar('Indexes'),
  ...tables.flatMap((r) => r.indexes.flatMap((i) => [...noted('index', i.name), `${i.definition};`, ...(i.comment ? [comment('index', `${r.schema}.${i.name}`, i.comment)] : [])])),
  '', bar('Fail closed until the security file'),
  '-- Objects created in a schema receive the platform\'s default privileges: on a hosted project the API roles get TRUNCATE, REFERENCES and TRIGGER on every',
  '-- table, on a local stack every privilege on tables, sequences and functions, and PUBLIC may execute any function. Row-level security does not restrict',
  '-- TRUNCATE, REFERENCES or TRIGGER and the service role bypasses it, so an installation that stops after this file must not depend on it: every privilege on',
  '-- every object this file created is revoked now, by name, so a platform object in public is never touched (this file refuses a database that holds any',
  '-- relation in public). The security file grants exactly what each object needs. Nothing is granted here.',
  `revoke all on table ${list(tables.map(qualified))}\n  from ${API_ROLES};`,
  ...(sequences.length ? [`revoke all on sequence ${list(sequences.map(qualified))}\n  from ${API_ROLES};`] : []),
  ...(early.length ? [`revoke all on function ${list(early.map((f) => `${f.schema}.${f.name}(${f.arguments})`))}\n  from ${API_ROLES};`] : []),
  '', bar('Initialization records'),
  '-- Exactly the rows the previous revision wrote, and nothing else is seeded: no member, administrator, invitation, identity, token or deployment marker',
  '-- (the deployment identity row is written once by the reviewed production setup step).',
  ...initialization, '', 'commit;', ''].join('\n')

  // ---- file 2: logic --------------------------------------------------------------------------------------------------------
  const f2 = [header(2, 'functions and triggers', ['Every function, RPC and trigger of the application. A language sql function is created after the functions it calls (it is validated when created);',
    'triggers come last. Execute privileges are granted in the security file, never here; this file grants nothing, and its last section revokes every',
    'function from every API role so that nothing is callable until the security file has run.']),
  'begin;', '',
  `do $$\nbegin\n  if to_regprocedure('private.is_member()') is not null then\n    raise exception 'The baseline functions are already installed.';\n  end if;\nend\n$$;\n`,
  bar(views.length ? 'Functions and views' : 'Functions'),
  ...objects.flatMap((o) => [...noted(isView(o) ? 'view' : 'function', qualified(o)), isView(o) ? viewDdl(o) : functionDdl(o), '']),
  bar('Triggers'),
  '-- After every function, because a trigger may call a function of another area.', '',
  ...(catalog.authTriggers.length ? [AUTH_TRIGGERS,
    ...catalog.authTriggers.flatMap((t) => [...noted('trigger', t.name, t.table), `${t.definition};`, ...(t.comment ? [comment('trigger', `${t.name} on ${t.table}`, t.comment)] : [])]), ''] : []),
  ...granted.flatMap((r) => r.triggers.flatMap((t) => [...noted('trigger', t.name, qualified(r)), `${t.definition};`, ...(t.comment ? [comment('trigger', `${t.name} on ${qualified(r)}`, t.comment)] : [])])),
  '', bar('Fail closed until the security file'),
  '-- The functions above were created with the platform\'s default execute privileges (PUBLIC at least, the API roles on some platforms). Until the',
  '-- security file grants exactly what each function needs, none may be callable through the API, so every function of this file is revoked now',
  '-- (public ones by name, so a platform function in public is never touched). The security file repeats the revoke and grants. Nothing is granted here.',
  ...(later.some((f) => f.schema === 'public') ? [`revoke all on function ${list(later.filter((f) => f.schema === 'public').map((f) => `public.${f.name}(${f.arguments})`))}\n  from ${API_ROLES};`] : []),
  `revoke all on all functions in schema private from ${API_ROLES};`,
  ...(views.length ? ['-- A view runs with its owner\'s rights unless it says otherwise, so no API role may reach one until the security file grants it.',
    `revoke all on table ${list(views.map(qualified))}\n  from ${API_ROLES};`] : []),
  '', 'commit;', ''].join('\n')

  // ---- file 3: security -----------------------------------------------------------------------------------------------------
  // A new grantee goes to the end of an object's privilege list. The statements for the first grantee of every object come first, then those for the
  // second, and so on: the installed lists are then equal to the source's in order too, not only in content.
  const tableGrant = new Map(), execGrant = new Map()
  const add = (map, key, name) => map.set(key, [...(map.get(key) ?? []), name])
  for (const r of granted) for (const [i, [grantee, privileges]] of grantsOf(r.acl, owner).entries()) add(tableGrant, `${i}|${grantee}|${privileges.join(',')}`, qualified(r))
  const columnGrants = granted.flatMap((r) => {
    const byGrantee = new Map()
    for (const c of r.columns) for (const [grantee, privileges] of grantsOf(c.acl, owner)) for (const p of privileges) {
      const m = byGrantee.get(grantee) ?? new Map(); m.set(p, [...(m.get(p) ?? []), c.name]); byGrantee.set(grantee, m)
    }
    // One statement for each grantee; the one that some column lists first comes first.
    const first = (x, y) => r.columns.some((c) => { const names = grantsOf(c.acl, owner).map(([grantee]) => grantee); return names.includes(x) && names.indexOf(x) < names.indexOf(y) })
    return [...byGrantee].sort(([x], [y]) => (first(x, y) ? -1 : first(y, x) ? 1 : byName(x, y))).map(([grantee, m]) => `grant ${[...m].sort(([x], [y]) => byName(x, y)).map(([p, cols]) => `${p} (${cols.join(', ')})`).join(', ')}\n  on table ${qualified(r)} to ${grantee};`)
  })
  for (const f of catalog.functions) for (const [i, [grantee, privileges]] of grantsOf(f.acl, owner).entries()) {
    if (privileges.join() !== 'execute') throw new GeneratorError([`${signature(f)} holds a privilege other than execute`])
    add(execGrant, `${i}|${grantee}`, signature(f))
  }
  const schemaGrants = grantsOf(catalog.schemas.find((s) => s.name === 'private').acl, owner)
  // Two rules of the application, stated only while the catalog bears them out.
  const signedOutReads = granted.some((r) => [r.acl, ...r.columns.map((c) => c.acl)].some((acl) => (acl ?? []).some((a) => ['anon', 'public'].includes(a.grantee))))
  const membersOnly = catalog.policies.filter((p) => p.permissive).every((p) => /private\.is_(member|admin)\(\)/.test(`${p.using} ${p.check}`))
  const f3 = [header(3, 'security: privileges and row-level security', ['Privileges and row-level security. Local and hosted Supabase differ in their default privileges, so nothing relies on a default:',
    'every table, sequence and function is first revoked from PUBLIC, anon, authenticated and service_role, then granted exactly what it needs.',
    '- No role holds TRUNCATE, REFERENCES, TRIGGER or MAINTAIN on any table. Members write through column-level grants.',
    '- A table with no grant to authenticated is reached only through functions or the service role.',
    ...(signedOutReads ? [] : ['- anon holds nothing except what is listed under Function privileges.']),
    ...(membersOnly ? ['- Every permissive policy requires private.is_member() or private.is_admin(); a user that never passed the registration policy has no profile and sees nothing.'] : []),
    '- An accepted file never changes. A new object comes in a migration of its own, with its revoke, its grants and its policies, and its privileges are',
    '  added to the allowlist in tests/local-auth/localreg.mjs.']),
  'begin;', '',
  bar('Schema access'),
  ...schemaGrants.map(([grantee, privileges]) => `grant ${privileges.join(', ')} on schema private to ${grantee};`), '',
  bar('Table, column and sequence privileges'),
  `revoke all on table ${list(granted.map(qualified))}\n  from ${API_ROLES};`,
  ...[...tableGrant].sort(([x], [y]) => byName(x, y)).map(([key, ts]) => { const [, grantee, privileges] = key.split('|'); return `grant ${privileges.split(',').join(', ')} on table ${list(ts)}\n  to ${grantee};` }),
  ...columnGrants,
  ...(sequences.length ? [`revoke all on sequence ${list(sequences.map(qualified))}\n  from ${API_ROLES};`] : []),
  '', bar('Function privileges'),
  `revoke all on function ${list(catalog.functions.map(signature))}\n  from ${API_ROLES};`,
  ...[...execGrant].sort(([x], [y]) => byName(x, y)).map(([key, fns]) => `grant execute on function ${list(fns)}\n  to ${key.split('|')[1]};`),
  '', bar('Row-level security policies'),
  ...catalog.policies.flatMap((p) => [...noted('policy', p.name, p.table), policyDdl(p)]), '', 'commit;', ''].join('\n')

  for (const key of authoredNotes.keys()) if (!written.has(key)) notices.push(`a note is about ${key}, which the source does not hold; it is not carried over`)
  return { files: [f1, f2, f3].map((text, i) => ({ name: names[i], text })), notices }
}
