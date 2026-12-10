// Parser for the COPY ... FROM stdin blocks of a pg_dump data file (plain format, text COPY).
// It reads text only and never executes anything. Values stay raw (string or null); typing is the contract's job.

const ESCAPES = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\' }

export function decodeCopyField(field) {
  if (field === '\\N') return null
  if (!field.includes('\\')) return field
  let out = ''
  for (let i = 0; i < field.length; i++) {
    const ch = field[i]
    if (ch !== '\\') { out += ch; continue }
    const next = field[++i]
    if (next === undefined) throw new Error('COPY field ends with a lone backslash')
    if (next in ESCAPES) { out += ESCAPES[next]; continue }
    if (next === 'x') {
      const m = /^[0-9a-fA-F]{1,2}/.exec(field.slice(i + 1))
      if (!m) { out += 'x'; continue }
      out += String.fromCharCode(parseInt(m[0], 16)); i += m[0].length; continue
    }
    if (/[0-7]/.test(next)) {
      const m = /^[0-7]{1,3}/.exec(field.slice(i))
      out += String.fromCharCode(parseInt(m[0], 8)); i += m[0].length - 1; continue
    }
    out += next // any other escaped character stands for itself
  }
  return out
}

const HEADER = /^COPY "?([A-Za-z0-9_]+)"?\."?([A-Za-z0-9_]+)"? \((.+)\) FROM stdin;$/

/**
 * @param {string} text  full contents of data.sql
 * @returns {Map<string, { schema: string, table: string, columns: string[], rows: (string|null)[][] }>}
 */
export function parseCopyBlocks(text) {
  const blocks = new Map()
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const header = HEADER.exec(lines[i])
    if (!header) {
      // A COPY statement in any other shape (options, a column-less form) is not understood: stop instead of skipping its rows.
      if (/^COPY\b/i.test(lines[i])) throw new Error('a COPY statement is not in the accepted pg_dump form')
      continue
    }
    const [, schema, table, columnList] = header
    const columns = columnList.split(',').map((c) => c.trim().replace(/^"|"$/g, ''))
    const rows = []
    let closed = false
    for (i++; i < lines.length; i++) {
      if (lines[i] === '\\.') { closed = true; break }
      const fields = lines[i].split('\t')
      if (fields.length !== columns.length) {
        throw new Error(`COPY ${schema}.${table}: row ${rows.length + 1} has ${fields.length} fields, expected ${columns.length}`)
      }
      rows.push(fields.map(decodeCopyField))
    }
    if (!closed) throw new Error(`COPY ${schema}.${table}: block is not terminated`)
    const key = `${schema}.${table}`
    if (blocks.has(key)) throw new Error(`COPY ${key} appears twice`)
    blocks.set(key, { schema, table, columns, rows })
  }
  return blocks
}

// PostgreSQL text-array literal ({a,"b c",NULL}) to a JS array of strings/null (one dimension; that is all V1 uses).
export function parsePgTextArray(literal) {
  if (literal === null) return null
  if (!/^\{.*\}$/s.test(literal)) throw new Error('not a PostgreSQL array literal')
  const body = literal.slice(1, -1)
  if (body === '') return []
  const items = []
  let i = 0
  while (i <= body.length) {
    if (body[i] === '"') {
      let value = ''
      for (i++; i < body.length && body[i] !== '"'; i++) {
        if (body[i] === '\\') i++
        value += body[i]
      }
      i++ // closing quote
      items.push(value)
    } else {
      let j = i
      while (j < body.length && body[j] !== ',') j++
      const raw = body.slice(i, j)
      items.push(raw === 'NULL' ? null : raw)
      i = j
    }
    if (body[i] === ',') i++
    else break
  }
  return items
}
