// A show leaves the database through the recycling bin (FT-0304): the API roles cannot delete one directly. Database checks that
// need a show removed for good, as the administrator's permanent deletion does, use this helper: it recycles the show if it is
// still live, then purges it, both as the administrator and through the public functions. Synthetic data only.
import { dbSession } from './db-session.mjs'

/**
 * @param {import('@electric-sql/pglite').PGlite} db
 * @param {string} adminId the administrator's user id
 * @param {string | string[]} showIds
 * @returns {Promise<{ recycled: unknown, purged: any }>}
 */
export async function removeShowsPermanently(db, adminId, showIds) {
  const ids = Array.isArray(showIds) ? showIds : [showIds]
  const { as, q } = dbSession(db)
  const live = (await q('select id from public.shows where id = any($1) and recycled_at is null', [ids])).map((row) => row.id)
  let recycled = null
  if (live.length) recycled = await as('authenticated', adminId, async () => (await q('select public.recycle_shows($1::uuid[]) r', [live]))[0].r)
  const purged = await as('authenticated', adminId, async () => (await q('select public.purge_recycled_shows($1::uuid[]) r', [ids]))[0].r)
  return { recycled, purged }
}
