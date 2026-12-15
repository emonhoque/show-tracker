// Synthetic registered members for the database check modules: an invitation and an email account each, the way registration
// creates them. Seeding the same people twice is a no-op, so modules that share a database do not depend on their order.

/**
 * @param {import('@electric-sql/pglite').PGlite} db
 * @param {{ id: string, email: string, name: string }[]} people
 * @param {string[]} administrators ids from `people`
 */
export async function seedMembers(db, people, administrators = []) {
  if ((await db.query('select 1 from auth.users where id = $1', [people[0].id])).rows.length) return
  for (const { id, email, name } of people) {
    const token = `token-${email}`
    await db.query("insert into invitations(email, token_hash, expires_at) values ($1, encode(extensions.digest($2, 'sha256'), 'hex'), now() + interval '7 days')", [email, token])
    await db.query("insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, $2, '{\"provider\":\"email\"}', $3)",
      [id, email, JSON.stringify({ invite_token: token, display_name: name })])
  }
  for (const id of administrators) await db.query('insert into app_admins(user_id) values ($1)', [id])
}
