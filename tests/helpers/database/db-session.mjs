// Shared PGlite session helpers for the database check modules (`*-database.mjs`, `audit-log.mjs`, `badge-redesign.mjs`).
//
// `as(role, sub, fn)` runs `fn` as a database role with the JWT claims PostgREST would set for `sub`, then restores the
// connection owner and clears the claims, so a check can never leak a role into the next one. This is the primitive
// every RLS and privilege check stands on: change it here, once, never per module.
//
// `headers: true` also sets `request.headers` (the audit actor header), which the audit-log checks read. Without it the
// statements are exactly those the modules used before they shared this helper.

/** @param {import('@electric-sql/pglite').PGlite} db */
export function dbSession(db, { headers = false } = {}) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  const one = async (sql, params) => (await q(sql, params))[0]
  const as = headers
    ? async (role, sub, fn, requestHeaders) => {
        await db.exec(`set role ${role}`)
        await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false), set_config('request.headers', $3, false)",
          [sub ?? '', sub ? JSON.stringify({ sub, role }) : '{}', requestHeaders ? JSON.stringify(requestHeaders) : ''])
        try { return await fn() } finally {
          await db.exec('reset role')
          await db.query("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false), set_config('request.headers', '', false)")
        }
      }
    : async (role, sub, fn) => {
        await db.exec(`set role ${role}`)
        await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)",
          [sub ?? '', sub ? JSON.stringify({ sub, role }) : '{}'])
        try { return await fn() } finally {
          await db.exec('reset role')
          await db.query("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)")
        }
      }
  const member = (sub, fn, requestHeaders) => as('authenticated', sub, fn, requestHeaders)
  const server = (fn, requestHeaders) => as('service_role', null, fn, requestHeaders)
  /** Runs `fn`, returning the error it throws (after rolling back any open transaction) or null. */
  const failure = async (fn) => { try { await fn(); return null } catch (e) { await db.exec('rollback').catch(() => {}); return e } }
  return { q, one, as, member, server, failure }
}
