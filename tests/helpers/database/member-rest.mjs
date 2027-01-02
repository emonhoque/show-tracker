// A signed-in member's Supabase client over PGlite that also writes, for tests of whole requests: supabase-js builds the request, Demo Mode's
// PostgREST translator turns it into SQL, and PostgreSQL enforces the grants, column rights and policies the migrations made. One transaction
// per request, committed like the real one. NOT PostgREST or GoTrue; the real ones are covered by tests/local-auth.
import { createClient } from '@supabase/supabase-js'
import { INTROSPECT_SQL } from '../../../demo/database.mjs'
import { PostgrestError, statusForPgError, Translator } from '../../../lib/demo/postgrest.ts'

/** `role`: `service_role`, with no member, for what the server does with its own key. */
export async function memberRest(db, userId, role = 'authenticated') {
  const translator = new Translator((await db.query(INTROSPECT_SQL)).rows[0].schema)
  let queue = Promise.resolve()
  const answer = (status, body) => Response.json(body, { status })
  const run = async (input, init = {}) => {
    const url = new URL(input), method = init.method ?? 'GET'
    let statement
    try { statement = translator.translate(method, url, new Headers(init.headers), init.body ? JSON.parse(init.body) : undefined) } catch (error) {
      if (error instanceof PostgrestError) return answer(error.status, error.body())
      throw error
    }
    try {
      const rows = await db.transaction(async (tx) => {
        await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true), set_config('request.headers', $3, true)",
          [userId ?? '', JSON.stringify({ sub: userId ?? undefined, role }), JSON.stringify(Object.fromEntries(new Headers(init.headers)))])
        await tx.exec(`set local role ${role}`)
        return (await tx.query(statement.sql, statement.params)).rows
      })
      const { shape, status } = statement
      if (shape.kind === 'void' || shape.kind === 'minimal') return new Response(null, { status: status === 200 ? 204 : status })
      if (shape.kind === 'scalar') return answer(200, rows[0]?.body ?? null)
      const body = rows[0]?.body ?? []
      if (!shape.single) return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'content-range': `*/${rows[0]?.total ?? '*'}` } })
      if (!shape.composite && body.length !== 1) return answer(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: null, hint: null })
      return answer(status, body[0] ?? null)
    } catch (error) {
      if (!error.code) throw error
      return answer(statusForPgError(error.code, true), { code: error.code, message: error.message, details: error.detail ?? null, hint: error.hint ?? null })
    }
  }
  return createClient('http://localhost:54321', 'synthetic', { auth: { persistSession: false }, global: { fetch: (input, init) => {
    const task = queue.then(() => run(input, init))
    queue = task.catch(() => {})
    return task
  } } })
}
