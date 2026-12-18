// The function bodies a migration file defines, for the hosted apply script's body check (DR-411).
//
// The apply script compares the MD5 of every function body in the migration file with the one the database stored. Until DR-411 the bodies
// were found with a pattern that only knew `$$`; a body quoted as `$function$` produced an empty query after the apply had already succeeded.
// This reader understands every dollar-quote tag, skips comments, string literals and DO blocks, and REFUSES (throws) when a definition's body
// cannot be read, so a function the reader does not understand can never be silently left out of the comparison.
//
//   node scripts/lib/migration-function-bodies.mjs <migration file>   prints {"schema.name": "<md5 of the body>"} or exits 1 with the reason
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const HEADER = /^create\s+(?:or\s+replace\s+)?function\s+"?([A-Za-z_]\w*)"?\s*\.\s*"?([A-Za-z_]\w*)"?\s*\(/i
const TAG = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/
const WORD_CHAR = /[A-Za-z0-9_$]/

/** @returns {{ schema: string, name: string, body: string }[]} one entry per CREATE FUNCTION, in file order. Throws when a body is not dollar-quoted. */
export function functionDefinitions(sql) {
  const found = []
  let pending = null
  let i = 0
  while (i < sql.length) {
    const c = sql[i]
    if (c === '-' && sql[i + 1] === '-') { const end = sql.indexOf('\n', i); i = end === -1 ? sql.length : end + 1; continue }
    if (c === '/' && sql[i + 1] === '*') { const end = sql.indexOf('*/', i + 2); i = end === -1 ? sql.length : end + 2; continue }
    if (c === "'") {
      i += 1
      while (i < sql.length) { if (sql[i] === "'") { if (sql[i + 1] === "'") { i += 2; continue } break } i += 1 }
      i += 1
      continue
    }
    if (c === '$' && !(i > 0 && WORD_CHAR.test(sql[i - 1]))) {
      const tag = TAG.exec(sql.slice(i, i + 80))
      if (tag) {
        const open = tag[0]
        const close = sql.indexOf(open, i + open.length)
        if (close === -1) throw new Error(`an unterminated ${open} quote at offset ${i}`)
        if (pending) { found.push({ ...pending, body: sql.slice(i + open.length, close) }); pending = null }
        i = close + open.length
        continue
      }
    }
    if (c === ';' && pending) throw new Error(`the body of ${pending.schema}.${pending.name} is not dollar-quoted, so it cannot be compared`)
    if (!pending && /[Cc]/.test(c) && !(i > 0 && WORD_CHAR.test(sql[i - 1]))) {
      const header = HEADER.exec(sql.slice(i, i + 300))
      if (header) { pending = { schema: header[1], name: header[2] }; i += header[0].length; continue }
    }
    i += 1
  }
  if (pending) throw new Error(`the body of ${pending.schema}.${pending.name} was not found`)
  return found
}

/** @returns {Record<string, string>} "schema.name" to the MD5 (hex) of the body exactly as written between the quotes; a name defined twice keeps the last. */
export function functionBodyHashes(sql) {
  return Object.fromEntries(functionDefinitions(sql).map(({ schema, name, body }) => [`${schema}.${name}`, crypto.createHash('md5').update(body).digest('hex')]))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.stdout.write(JSON.stringify(functionBodyHashes(readFileSync(process.argv[2], 'utf8'))))
  } catch (error) {
    process.stderr.write(`STOP: the function bodies of ${process.argv[2]} cannot be read: ${error.message}\n`)
    process.exit(1)
  }
}
