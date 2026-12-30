// The Journal's private photo store with the real Storage service of the throwaway local stack (V2.3.0, FT-0079, MIG-135 to MIG-137). Called by
// localreg.mjs with its helpers; not run on its own. tests/db/features/journal-database.mjs proves the database rules with a stand-in for Storage;
// this proves what only the real service can: its own checks for each file, signed addresses, who owns a file, and the removal of a member
// who sent files. Every picture is a few made-up bytes behind a JPEG header.
import crypto from 'node:crypto'
import { registerHooks } from 'node:module'
import { createClient } from '@supabase/supabase-js'
import '../helpers/app/load-app-typescript.mjs'

const jpeg = (bytes) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(bytes - 6), Buffer.from([0xff, 0xd9])])
const uuid = () => crypto.randomUUID()

let hooked = false

export async function journalStore({ rec, psql, rows, auth, rpc, API, PUB, SEC, invited, admin }) {
  if (!hooked) {
    hooked = true
    registerHooks({ resolve: (specifier, context, next) => (specifier === 'server-only' ? { shortCircuit: true, url: 'data:text/javascript,' } : next(specifier, context)) })
  }
  const store = (path, { token, key = PUB, method = 'GET', body, headers = {} } = {}) =>
    fetch(`${API}/storage/v1${path}`, { method, headers: { apikey: key, Authorization: `Bearer ${token ?? key}`, ...headers }, body })
  const json = async (r) => ({ status: r.status, json: await r.json().catch(() => null) })
  const post = (path, body, who) => store(path, { ...who, method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }).then(json)
  const add = (file, bytes, who, type = 'image/jpeg', more = {}) => store(`/object/journal/${file}.jpg`, { ...who, method: 'POST', body: bytes, headers: { 'Content-Type': type, 'x-upsert': 'false', ...more } }).then(json)
  const sign = (file, who) => post(`/object/sign/journal/${file}.jpg`, { expiresIn: 60 }, who)
  const read = (file, who) => store(`/object/authenticated/journal/${file}.jpg`, who).then((r) => r.status)

  const mia = await invited('journal-mia@example.test'), noa = await invited('journal-noa@example.test')
  const show = psql(`insert into public.shows (title, date_time, venue, city, time_local, poster_url) values ('Journal Fixture', now() - interval '4 days', 'Hall', 'Boston', '20:00', 'https://poster.invalid/one.jpg') returning id`).split('\n')[0]
  for (const m of [mia, noa]) psql(`insert into public.rsvps (show_id, user_id, name, status) values ('${show}', '${m.id}', '${m.id}', 'going')`)
  const reserve = async (m, card, kind, bytes) => { const photo = uuid(), r = (await rpc('reserve_journal_photo', { p_photo: photo, p_card: card, p_kind: kind, p_bytes: bytes }, m.token)).json; return { photo, ...r } }
  const confirm = (m, photo) => rpc('confirm_journal_photo', { p_photo: photo }, m.token).then((r) => r.json)
  const send = async (m, card, kind, bytes) => { const p = await reserve(m, card, kind, bytes); const up = await add(p.file, jpeg(bytes), m); return { ...p, up: up.status, done: await confirm(m, p.photo) } }
  const save = (m, card, base, preview, photos, more = {}) => rpc('save_journal_card', { p_save: uuid(), p_card: card, p_show: show, p_base: base, p_facts: { showName: 'Journal Fixture' }, p_layout: { format: 1 }, p_notes: '', p_preview: preview, p_photos: photos, ...more }, m.token)

  // Off, then on.
  const off = (await reserve(mia, uuid(), 'photo', 100)).status
  const refused = (await rpc('set_feature_enabled', { p_feature: 'journal', p_enabled: true }, mia.token)).status
  const early = (await rpc('set_feature_enabled', { p_feature: 'journal', p_enabled: true }, admin)).status // its four checks are open (V2.3.6)
  for (const code of ['S1', 'S2', 'S7', 'V4']) await rpc('record_feature_requirement', { p_feature: 'journal', p_code: code, p_passed: true, p_note: 'Seen in a test' }, admin)
  await rpc('set_feature_enabled', { p_feature: 'studio', p_enabled: true }, admin) // the Journal is a part of it
  await rpc('set_feature_enabled', { p_feature: 'journal', p_enabled: true }, admin)
  const bucket = rows(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'journal'`)[0]
  rec('LR-160', 'the Journal starts off and only an administrator turns it on; its store is private, JPEG only and 1 MB for a file',
    off === 'off' && refused >= 400 && early >= 400 && bucket?.public === false && Number(bucket.file_size_limit) === 1048576 && bucket.allowed_mime_types.join() === 'image/jpeg', `off ${off}, member ${refused}`)

  // Sending. Everything that must be refused is tried with the very file name that waits, so only the rule under test can refuse it.
  const card = uuid(), wait = await reserve(mia, card, 'photo', 5000)
  const bad = {
    nobody: (await add(wait.file, jpeg(5000), {})).status, other: (await add(wait.file, jpeg(5000), noa)).status, admin: (await add(wait.file, jpeg(5000), { token: admin })).status,
    anyName: (await add(uuid(), jpeg(5000), mia)).status, png: (await add(wait.file, jpeg(5000), mia, 'image/png')).status, large: (await add(wait.file, jpeg(1048577), mia)).status,
    early: (await confirm(mia, wait.photo)).status,
  }
  const sent = await add(wait.file, jpeg(6000), mia), twice = await add(wait.file, jpeg(7000), mia), over = await add(wait.file, jpeg(7000), mia, 'image/jpeg', { 'x-upsert': 'true' })
  const arrived = await confirm(mia, wait.photo), after = await add(wait.file, jpeg(7000), mia, 'image/jpeg', { 'x-upsert': 'true' })
  const owner = rows(`select owner, owner_id from storage.objects where name = '${wait.file}.jpg'`)[0]
  rec('LR-161', 'a photo is sent only by its member, only under the name that waits for it, as a JPEG of at most 1 MB, and never replaced; the size is the one the store holds and the file belongs to no account',
    [bad.nobody, bad.other, bad.admin, bad.anyName, bad.png, bad.large].every((s) => s >= 400) && bad.early === 'missing' && sent.status === 200 && twice.status >= 400 && over.status >= 400 && after.status >= 400 &&
    arrived.status === 'ok' && arrived.bytes === 6000 && owner.owner === null && owner.owner_id === null, JSON.stringify({ ...bad, sent: sent.status, twice: twice.status, over: over.status, after: after.status, arrived, owner }))

  const view = await send(mia, card, 'preview', 900), saved = (await save(mia, card, 0, view.photo, [wait.photo])).json
  // Reading. An address made for the member works for whoever holds it, for one minute; nobody else can have one made.
  const mine = await sign(wait.file, mia), theirs = await sign(wait.file, noa), admins = await sign(wait.file, { token: admin }), anon = await sign(wait.file, {})
  const opened = await fetch(`${API}/storage/v1${mine.json?.signedURL}`), bytes = Buffer.from(await opened.arrayBuffer())
  const changed = await fetch(`${API}/storage/v1${mine.json?.signedURL?.slice(0, -3)}xyz`), short = await post(`/object/sign/journal/${wait.file}.jpg`, { expiresIn: 1 }, mia)
  await new Promise((r) => setTimeout(r, 2500))
  const late = await fetch(`${API}/storage/v1${short.json?.signedURL}`)
  const many = await post('/object/sign/journal', { expiresIn: 60, paths: [`${wait.file}.jpg`, `${view.file}.jpg`] }, mia), manyTheirs = await post('/object/sign/journal', { expiresIn: 60, paths: [`${wait.file}.jpg`] }, noa)
  const direct = { mine: await read(wait.file, mia), theirs: await read(wait.file, noa), admin: await read(wait.file, { token: admin }), public: (await fetch(`${API}/storage/v1/object/public/journal/${wait.file}.jpg`)).status }
  const list = async (who) => ((await post('/object/list/journal', { prefix: '', limit: 100 }, who)).json ?? []).length
  const lists = { mine: await list(mia), theirs: await list(noa), admin: await list({ token: admin }), anon: await list({}) }
  rec('LR-162', 'only the member of a photo reads it or has an address made for it: not another member, not an administrator, not a visitor; an address that was changed or is over no longer opens',
    saved?.status === 'saved' && mine.status === 200 && opened.status === 200 && bytes.length === 6000 && [theirs, admins, anon].every((r) => r.status >= 400) && changed.status >= 400 && late.status >= 400 &&
    many.json?.length === 2 && many.json.every((r) => r.signedURL) && (manyTheirs.json ?? []).every?.((r) => !r.signedURL) !== false && direct.mine === 200 && direct.theirs >= 400 && direct.admin >= 400 && direct.public >= 400 &&
    lists.mine === 2 && lists.theirs + lists.admin + lists.anon === 0,
    JSON.stringify({ saved: saved?.status, mine: mine.status, opened: opened.status, cache: opened.headers.get('cache-control'), theirs: theirs.status, admins: admins.status, anon: anon.status, changed: changed.status, late: late.status, manyTheirs: manyTheirs.json, direct, lists }))

  // Nobody signed in changes, moves or deletes a file.
  const del = await json(await store(`/object/journal/${wait.file}.jpg`, { ...mia, method: 'DELETE' })), delMany = await json(await store('/object/journal', { ...mia, method: 'DELETE', body: JSON.stringify({ prefixes: [`${wait.file}.jpg`] }), headers: { 'Content-Type': 'application/json' } }))
  const move = await post('/object/move', { bucketId: 'journal', sourceKey: `${wait.file}.jpg`, destinationKey: `${uuid()}.jpg` }, mia), empty = await post('/bucket/journal/empty', {}, mia), still = await read(wait.file, mia)
  rec('LR-163', 'no signed-in person deletes, moves or empties anything in the store, not even their own files', still === 200 && move.status >= 400 && empty.status >= 400, JSON.stringify({ del: del.status, delMany: delMany.status, move: move.status, empty: empty.status, still }))

  // Two saves at once from two devices, and two accounts that both want the last free room.
  const v2 = await send(mia, card, 'preview', 901), v3 = await send(mia, card, 'preview', 902)
  const both = (await Promise.all([save(mia, card, 1, v2.photo, [wait.photo]), save(mia, card, 1, v3.photo, [wait.photo])])).map((r) => r.json?.status).sort().join()
  const race = uuid(), photo = uuid()
  const reserved = (await Promise.all([0, 1, 2].map(() => rpc('reserve_journal_photo', { p_photo: photo, p_card: race, p_kind: 'photo', p_bytes: 10 }, mia.token)))).map((r) => r.json?.file)
  rec('LR-164', 'of two saves at the same moment one is saved and the other is told that the card changed; the same photo asked for three times at once has one place', both === 'revision,saved' && new Set(reserved).size === 1 && !!reserved[0], `${both}, places ${new Set(reserved).size}`)

  // The removal of a member who sent files, saved ones and one that never belonged to a card.
  await send(mia, uuid(), 'photo', 3000)
  const halfWay = await reserve(mia, uuid(), 'photo', 3000); await add(halfWay.file, jpeg(3000), mia) // sent and never confirmed: the account still owns this one
  const files = rows(`select file from public.journal_photos where user_id = '${mia.id}'`).map((r) => r.file), owned = Number(psql(`select count(*) from storage.objects where owner_id = '${mia.id}'`))
  const name = `journal_${crypto.randomBytes(3).toString('hex')}`
  await rpc('set_my_username', { p_username: name }, mia.token)
  const digest = (await rpc('admin_member_removal_preview', { p_user: mia.id }, admin)).json?.digest
  const removed = await rpc('admin_remove_member', { p_user: mia.id, p_confirm: name, p_digest: digest }, admin)
  const gone = await auth(`/admin/users/${mia.id}`, { key: SEC, token: SEC })
  const left = rows(`select (select count(*) from public.journal_cards where user_id = '${mia.id}')::int cards, (select count(*) from public.journal_photos where user_id = '${mia.id}')::int photos,
    (select count(*) from private.journal_file_removals where file = any (array['${files.join("','")}']::uuid[]))::int listed, (select count(*) from auth.users where id = '${mia.id}')::int account`)[0]
  const oldAddress = await fetch(`${API}/storage/v1${mine.json?.signedURL}`)
  rec('LR-165', 'a member with files in the store can be removed: cards, notes and photo rows go at once and every file is on the list to delete',
    owned === 1 && removed.json?.status === 'removed' && gone.status === 404 && left.cards === 0 && left.photos === 0 && left.account === 0 && left.listed === files.length && files.length >= 5,
    JSON.stringify({ owned, removed: removed.json?.status, gone: gone.status, left, files: files.length, oldAddress: oldAddress.status }))

  // The tidying, by the application's own code and twice at the same moment.
  const { tidyJournalFiles } = await import('../../lib/journal/server/tidying.server.ts')
  const service = createClient(API, SEC, { auth: { persistSession: false, autoRefreshToken: false } })
  const listed = Number(psql('select count(*) from private.journal_file_removals'))
  psql(`update private.journal_file_removals set due_at = now() - interval '1 minute'`)
  const byMember = await rpc('take_journal_files_to_delete', { p_limit: 1 }, noa.token), keptOf = await send(noa, uuid(), 'photo', 2000)
  const ran = (await Promise.all([tidyJournalFiles(service), tidyJournalFiles(service)])).map((r) => r.deleted), objects = Number(psql(`select count(*) from storage.objects where bucket_id = 'journal' and name <> '${keptOf.file}.jpg'`)), waiting = Number(psql('select count(*) from private.journal_file_removals'))
  const keptFile = await read(keptOf.file, noa), totals = (await rpc('admin_journal_store', {}, admin)).json
  rec('LR-166', 'the tidying of the scheduled job deletes exactly the listed files from the store through its service and nothing else; a member cannot start it; administrators see totals only',
    byMember.status >= 400 && ran[0] + ran[1] === listed && listed >= files.length && objects === 0 && waiting === 0 && keptFile === 200 && totals.tidying.last_run && totals.used === 2000 &&
    !JSON.stringify(totals).match(/[0-9a-f]{8}-/), JSON.stringify({ byMember: byMember.status, ran, listed, objects, waiting, keptFile, totals }))

  // The limits, through the real API (where an update without a condition is refused), and what the application makes of a full Journal.
  const byMemberToo = await rpc('set_journal_limits', { p_member_mb: 5, p_store_mb: 1000 }, noa.token), limited = await rpc('set_journal_limits', { p_member_mb: 1, p_store_mb: 1000 }, admin)
  const { checkedPhoto, photoAddresses, sendPhoto } = await import('../../lib/journal/server/photos.server.ts')
  const { readCard, readCardOfShow, readJournal, readSave, saveCard } = await import('../../lib/journal/server/cards.server.ts')
  const own = createClient(API, PUB, { accessToken: async () => noa.token, auth: { persistSession: false } })
  const now = new Date(), noaCard = uuid(), sendTo = (kind, bytes, id = uuid()) => sendPhoto(own, { id, cardId: noaCard, kind, bytes: new Uint8Array(jpeg(bytes)) }).then((r) => ({ id, ...r }))
  const one = uuid(), first = await sendTo('photo', 700000, one), again = await sendTo('photo', 700000, one), second = await sendTo('photo', 700000), cover = await sendTo('preview', 40000)
  const layout = (ids) => ({ format: 1, design: null, colors: ['#ffffff', '#000000', '#ff0000', '#eeeeee'], pieces: ids.map((photo, i) => ({ id: `p${i}`, kind: 'photo', photo, x: 1, y: 1, w: 9, h: 9, rot: 0, zoom: 1, px: 0.5, py: 0.5 })) })
  const input = { saveId: uuid(), cardId: noaCard, showId: show, baseRevision: 0, layout: layout([one]), notes: 'Words', previewId: cover.id, photoIds: [one] }
  const tooMuch = await saveCard(own, noa.id, { ...input, saveId: uuid(), layout: layout([one, second.id]), photoIds: [one, second.id] })
  const before = await readJournal(own, noa.id, now), done = await saveCard(own, noa.id, input), repeated = await saveCard(own, noa.id, input), asked = await readSave(own, noa.id, input.saveId), never = await readSave(own, noa.id, uuid())
  const journal = await readJournal(own, noa.id, now), whole = await readCard(own, noa.id, noaCard), picture = await fetch(whole.photos[0].url), kept = Buffer.from(await picture.arrayBuffer())
  const [ofShow, ofNoShow] = [await readCardOfShow(own, noa.id, show), await readCardOfShow(own, noa.id, uuid())]
  const strangers = [await readCard(createClient(API, PUB, { accessToken: async () => admin, auth: { persistSession: false } }), noa.id, noaCard), (await photoAddresses(createClient(API, PUB, { accessToken: async () => admin, auth: { persistSession: false } }), [keptOf.file])).size]
  rec('LR-167', 'the application sends, saves and reads a card with the member\'s session: a photo sent twice is one photo, a save repeated is one save, and a full Journal refuses the save that would add a photo; an administrator sets the limit and still sees nothing',
    byMemberToo.status >= 400 && limited.json?.member_mb === 1 && first.bytes === 700000 && again.bytes === 700000 && second.bytes === 700000 && cover.bytes === 40000 && tooMuch.refused?.status === 'member_full' &&
    before.shows.length === 1 && before.cards.length === 0 && done.saved?.revision === 1 && JSON.stringify(repeated) === JSON.stringify(done) && JSON.stringify(asked) === JSON.stringify(done.saved) && never === null &&
    journal.cards.length === 1 && journal.shows.length === 0 && !!journal.cards[0].previewUrl && journal.storage.usedBytes === 700000 && whole.notes === 'Words' && whole.facts.showName === 'Journal Fixture' && whole.facts.code === 'BOS' &&
    whole.showFacts?.showName === 'Journal Fixture' && whole.posterUrl === 'https://poster.invalid/one.jpg' && ofShow?.id === noaCard && !!ofShow.previewUrl && ofNoShow === null && kept.length === 700000 && strangers[0] === null && strangers[1] === 0 && checkedPhoto(new Uint8Array([1, 2, 3]), 'image/jpeg').code === 'not_a_jpeg',
    JSON.stringify({ limited: limited.status, first, again, second: second.bytes, cover: cover.bytes, tooMuch, before: [before.shows.length, before.cards.length], done, asked, storage: journal.storage, facts: whole?.facts, headers: Object.fromEntries(picture.headers), kept: kept.length, strangers }))
  await rpc('set_feature_enabled', { p_feature: 'studio', p_enabled: false }, admin)
}
