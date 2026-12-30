// Studio's ticket stubs and dream festivals through the real API (V2.3.5, FT-0390 and FT-0395). Called by localreg.mjs with its helpers; not run on its
// own. tests/db/features/studio-database.mjs proves the database rules one session at a time; this proves what only a real server can: saves that
// arrive at the same moment, the table as the API shows it, and the application's own code on a member's session.
import crypto from 'node:crypto'
import { registerHooks } from 'node:module'
import { createClient } from '@supabase/supabase-js'
import '../helpers/app/load-app-typescript.mjs'

const uuid = () => crypto.randomUUID()
let hooked = false

export async function studioStore({ rec, psql, rows, rest, rpc, API, PUB, invited, admin }) {
  if (!hooked) {
    hooked = true
    const stubs = { 'server-only': 'data:text/javascript,', 'next/navigation': 'data:text/javascript,export function notFound() { throw new Error("NEXT_NOT_FOUND") } export function redirect(path) { throw Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT", location: String(path) }) }' }
    registerHooks({ resolve: (specifier, context, next) => (stubs[specifier] ? { shortCircuit: true, url: stubs[specifier] } : next(specifier, context)) })
  }
  const { keepCreation, readStudio, readStubOfShow, countCreations } = await import('../../lib/studio/server/creations.server.ts')
  const { readStudioAccess } = await import('../../lib/studio/server/access.server.ts')
  const { newFestival, addAct } = await import('../../lib/studio/festival.ts')

  const eva = await invited('studio-eva@example.test'), ben = await invited('studio-ben@example.test')
  const night = (title, days) => psql(`insert into public.shows (title, date_time, venue, city, time_local, poster_url) values ('${title}', now() - interval '${days} days', 'Hall', 'Boston', '20:00', 'https://poster.invalid/one.jpg') returning id`).split('\n')[0]
  const [first, second, third] = [night('Studio One', 9), night('Studio Two', 5), night('Studio Three', 2)]
  for (const show of [first, second]) psql(`insert into public.rsvps (show_id, user_id, name, status) values ('${show}', '${eva.id}', 'Eva', 'going')`)
  const own = (who) => createClient(API, PUB, { accessToken: async () => who.token, auth: { persistSession: false } }), db = own(eva), now = new Date()
  const document = { format: 1, design: 'club', color: 2, note: 'Row C', printed: ['#120b0e', '#fff1f1', '#ff5a6e', '#2c1b21'] }
  const stub = (showId, more = {}) => ({ saveId: uuid(), id: uuid(), baseRevision: 0, kind: 'stub', showId, document, ...more })
  const festival = (name, more = {}) => ({ saveId: uuid(), id: uuid(), baseRevision: 0, kind: 'festival', document: addAct({ ...newFestival(), name }, { name: 'Fen' }, 0), ...more })
  const keep = (request, who = eva) => keepCreation(own(who), who.id, request, now)
  const said = (answer) => answer.refused?.status ?? `saved ${answer.revision}`

  // Off, then on: only an administrator, and the Journal's switch is another one.
  const off = [await readStudioAccess(db), said(await keep(stub(first)))], refused = (await rpc('set_feature_enabled', { p_feature: 'studio', p_enabled: true }, eva.token)).status
  const journal = psql(`select enabled from private.feature_settings where feature = 'journal'`)
  await rpc('set_feature_enabled', { p_feature: 'studio', p_enabled: true }, admin)
  // A session client belongs to one request, which asks once; the next request is another one.
  const on = await readStudioAccess(own(eva)), journalAfter = psql(`select enabled from private.feature_settings where feature = 'journal'`), visitor = await rest('/studio_creations?select=id', {}), anonymous = await rpc('studio_access', { p_preview: true })
  rec('LR-170', 'Studio starts off and only an administrator turns it on, without touching the Journal; a visitor reads nothing',
    off.join() === 'off,off' && refused >= 400 && on === 'on' && journal === journalAfter && visitor.status >= 400 && anonymous.status >= 400, JSON.stringify({ off, refused, on, journal, journalAfter, visitor: visitor.status, anonymous: anonymous.status }))

  // Torn at the same moment on two devices, and the same save sent three times at once.
  const torn = stub(second), three = (await Promise.all([keep(torn), keep(torn), keep(torn)])).map(said), two = (await Promise.all([keep(stub(first)), keep(stub(first))])).map(said).sort().join()
  const stored = rows(`select show_id, facts, revision from public.studio_creations where user_id = '${eva.id}' and kind = 'stub'`), never = said(await keep(stub(third))), foreign = said(await keep({ ...torn, saveId: uuid() }, ben))
  rec('LR-171', 'a show has one stub however many devices tear at once, and the same save sent three times at once is one; a show the member did not go to has none',
    three.join() === 'saved 1,saved 1,saved 1' && two === 'exists,saved 1' && stored.length === 2 && never === 'not_attended' && foreign === 'not_attended', JSON.stringify({ three, two, stored: stored.length, never, foreign }))

  // What the stub says is read by the server, and stays when everything about the show changes and when it is gone.
  const before = await readStubOfShow(db, eva.id, second)
  psql(`update public.shows set title = 'Renamed', venue = 'Elsewhere', poster_url = null where id = '${second}'`)
  const noted = await keep({ ...torn, saveId: uuid(), baseRevision: 1, document: { ...document, design: 'press', color: 0, note: 'Balcony' } })
  const stale = await keep({ ...torn, saveId: uuid(), baseRevision: 1 }), races = (await Promise.all([1, 2].map((n) => keep({ ...torn, saveId: uuid(), baseRevision: 2, document: { ...document, note: `device ${n}` } })))).map(said).sort().join()
  const after = await readStubOfShow(db, eva.id, second), studio = await readStudio(db, eva.id, now)
  const printed = ({ facts, posterUrl, document: { design, color, printed: colors } }) => JSON.stringify([facts, posterUrl, design, color, colors])
  rec('LR-172', 'a stub keeps the show, the visit, the poster and the design of the day it was torn; later only its note is written, and of two notes at once one is told about the other',
    before.facts.showName === 'Studio Two' && before.facts.no === 2 && before.facts.visit === 2 && before.posterUrl === 'https://poster.invalid/one.jpg' && said(noted) === 'saved 2' && said(stale) === 'revision' && stale.refused.revision === 2 && races === 'revision,saved 3' &&
    printed(before) === printed(after) && after.document.note.startsWith('device') && studio.stubs.length === 2 && studio.shows.length === 2 && studio.shows.find(({ showId }) => showId === second).facts.showName === 'Renamed',
    JSON.stringify({ before, noted, stale, races, after }))

  // Festivals: many at once stop at the limit, and two devices on one festival.
  const limit = 50, many = (await Promise.all(Array.from({ length: limit + 3 }, (_, i) => keep(festival(`Night ${i}`))))).map(said), full = many.filter((one) => one === 'full').length
  const mine = (await readStudio(db, eva.id, now)).festivals, one = mine[0], both = (await Promise.all([1, 2].map((n) => keep(festival(`Both ${n}`, { id: one.id, baseRevision: 1 }))))).map(said).sort().join(), counts = await countCreations(db, eva.id)
  const same = { ...newFestival(), name: 'Only Fen', location: 'An old quarry', locationAt: 'bottom', acts: Array.from({ length: 100 }, (_, i) => ({ id: i + 1, artists: i ? [{ name: 'Fen' }] : [{ name: 'Fen' }, { name: 'Umber' }], ...(!i && { label: 'Sunrise Set' }), tier: i % 3, day: 0 })) }, wrote = said(await keep(festival('', { id: one.id, baseRevision: 2, document: same }))), kept = (await readStudio(db, eva.id, now)).festivals.find(({ id }) => id === one.id).document, whole = kept.acts
  const often = wrote === 'saved 3' && kept.location === same.location && kept.locationAt === 'bottom' && whole.length === 100 && JSON.stringify(whole.map(({ id, artists, label }) => [id, artists.map(({ name }) => name).join(' b2b '), label ?? ''])) === JSON.stringify(same.acts.map(({ id, artists, label }) => [id, artists.map(({ name }) => name).join(' b2b '), label ?? '']))
  rec('LR-173', 'festivals sent at the same moment never pass the limit, of two saves on one festival one is told about the other, and one artist may be on a bill a hundred times, also back to back and with a set label', often && full === 3 && mine.length === limit && both === 'revision,saved 2' && counts.festivals === limit && counts.stubs === 2, JSON.stringify({ full, mine: mine.length, both, counts, wrote, whole: whole.length }))

  // One part off (MIG-158): the page's own answer leaves it out, nothing is saved there, and the rest goes on.
  const audience = async (feature, to) => rpc('apply_feature_changes', { p_revision: (await rpc('admin_features', {}, admin)).json.revision, p_changes: [{ feature, audience: to }] }, admin)
  await audience('dream_festivals', 'nobody')
  const parted = { saved: said(await keep(festival('Not now'))), noted: said(await keep({ ...torn, saveId: uuid(), baseRevision: 3, document: { ...document, note: 'Still here' } })), kept: (await readStudio(db, eva.id, now)).festivals.length, states: (await rpc('my_features', {}, eva.token)).json }
  await audience('dream_festivals', 'everyone')
  rec('LR-182', 'festivals are turned off by themselves: none is saved, all are kept, and stubs go on', parted.saved === 'off' && parted.noted === 'saved 4' && parted.kept === limit && parted.states.dream_festivals === 'off' && parted.states.ticket_stubs === 'on' && parted.states.studio === 'on', JSON.stringify(parted))

  // The table itself: own rows to read, nobody else's, and no writing around the functions.
  const at = `/studio_creations?id=eq.${torn.id}`, read = await rest('/studio_creations?select=id', { token: eva.token }), others = [await rest('/studio_creations?select=id', { token: ben.token }), await rest('/studio_creations?select=id', { token: admin })].map((r) => r.json?.length)
  const direct = [await rest(at, { token: eva.token, method: 'PATCH', body: { document } }), await rest(at, { token: eva.token, method: 'DELETE' }), await rest('/studio_creations', { token: eva.token, method: 'POST', body: { id: uuid(), user_id: eva.id, kind: 'festival', document: {}, last_save: uuid() } })].map((r) => r.status)
  const deleted = [await rpc('delete_studio_creation', { p_creation: torn.id, p_revision: 3 }, ben.token), await rpc('delete_studio_creation', { p_creation: torn.id, p_revision: 1 }, eva.token), await rpc('delete_studio_creation', { p_creation: torn.id, p_revision: 4 }, eva.token)].map((r) => r.json?.status)
  rec('LR-174', 'a member reads their own creations only, an administrator reads none of them, nobody writes to the table directly, and only its member deletes one',
    read.json?.length === limit + 2 && others.join() === '0,0' && direct.every((status) => status >= 400) && deleted.join() === 'not_found,revision,deleted', JSON.stringify({ read: read.json?.length, others, direct, deleted }))

  // The member goes, and with them all of it.
  const name = `studio_${crypto.randomBytes(3).toString('hex')}`
  await rpc('set_my_username', { p_username: name }, eva.token)
  const digest = (await rpc('admin_member_removal_preview', { p_user: eva.id }, admin)).json?.digest, removed = (await rpc('admin_remove_member', { p_user: eva.id, p_confirm: name, p_digest: digest }, admin)).json?.status
  const left = Number(psql(`select count(*) from public.studio_creations where user_id = '${eva.id}'`))
  await rpc('set_feature_enabled', { p_feature: 'studio', p_enabled: false }, admin)
  rec('LR-175', 'removing a member removes what they made in Studio', removed === 'removed' && left === 0, JSON.stringify({ removed, left }))
}
