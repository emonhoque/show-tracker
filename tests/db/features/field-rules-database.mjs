import { dbSession } from '../../helpers/database/db-session.mjs'
// MIG-181: the lengths and formats of a show, a member's own records and a timetable hold for every write by a signed-in person, whichever way it
// comes. An older record that does not meet a rule keeps its value and stays editable. Synthetic data only.

const id = (n) => `f1600000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad)
const BEN = id(1)
const OLD = id(0x100)
const NOW = id(0x101)
const HOUR = 3_600_000

export async function fieldRulesChecks(db, ok) {
  const { q, one, member, server, failure } = dbSession(db)
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, email, name] of [[ADA, 'fr0@example.test', 'Ada Admin'], [BEN, 'fr1@example.test', 'Ben Member']]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, email, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])

  // As an old import left them: written with nobody signed in, and outside every rule.
  const long = { title: 'T'.repeat(300), venue: 'V'.repeat(300), city: 'C'.repeat(150), notes: 'n'.repeat(900) }
  await db.query(`insert into public.shows (id, title, date_time, venue, city, time_local, notes, ticket_url) values ($1, $2, '1998-05-01T00:00:00Z', $3, $4, '20:00:00', $5, 'tickets.example.test')`,
    [OLD, long.title, long.venue, long.city, long.notes])
  await db.query(`insert into public.show_schedule_items (show_id, kind, label, starts_at) values ($1, 'set', 'Left behind', now())`, [OLD])
  await db.query(`insert into public.shows (id, title, date_time, venue, city, time_local) values ($1, 'Synthetic Night', now() + interval '1 day', 'Hall', 'Boston', '20:00')`, [NOW])
  ok('field rules: a write with nobody signed in is let through (a restore, an import by the owner)', (await one('select char_length(title) n from public.shows where id = $1', [OLD])).n === 300)

  const set = (show, column, value) => failure(() => member(BEN, () => q(`update public.shows set ${column} = $2 where id = $1`, [show, value])))
  const refused = (error) => error?.code === '22023' && error?.hint === 'field_rules'

  ok('field rules: an older show outside the rules is edited in another field', (await set(OLD, 'google_photos_url', 'https://photos.example.test/a')) === null)
  ok('... and a save that sends its old values back unchanged goes through',
    (await failure(() => member(BEN, () => q('update public.shows set title = $2, venue = $3, city = $4, notes = $5, time_local = $6, date_time = date_time where id = $1',
      [OLD, long.title, long.venue, long.city, long.notes, '20:00:00'])))) === null)
  ok('... but a value that changes has to meet its rule', refused(await set(OLD, 'title', 'T'.repeat(299))))
  ok('... and the old values are still there', JSON.stringify(await one('select title, venue, city, notes from public.shows where id = $1', [OLD])) === JSON.stringify(long))

  for (const [column, value] of [
    ['title', 'x'.repeat(101)], ['title', '   '], ['venue', 'x'.repeat(201)], ['venue', ''], ['city', 'x'.repeat(101)], ['notes', 'x'.repeat(501)],
    ['time_local', 'abc'], ['time_local', '24:00'], ['date_time', 'infinity'], ['date_time', '-infinity'], ['date_time', '9999-01-01'], ['date_time', '1999-01-01'],
    ['ticket_url', 'javascript:alert(1)'], ['ticket_url', 'tickets.example.test'], ['poster_url', `https://a.example.test/${'x'.repeat(500)}`],
    ['poster_url', '/demo-art/posters/p01.webp'], ['poster_url', '//a.example.test/p01.webp'], // only the demo's own database takes its pictures (demo/database.mjs)
    ['google_photos_url', 'https://a.example.test/\nb'], ['spotify_url', 'data:text/plain,x'], ['apple_music_url', 'ftp://a.example.test/'],
  ]) {
    const error = await set(NOW, column, value)
    ok(`field rules: ${column} refuses ${JSON.stringify(value.length > 40 ? `${value.slice(0, 12)}… (${value.length})` : value)}`, refused(error), JSON.stringify(error))
  }
  for (const [column, value] of [
    ['title', 'é'.repeat(100)], ['venue', 'x'.repeat(200)], ['city', 'x'.repeat(100)], ['notes', 'x'.repeat(500)], ['notes', null], ['time_local', '8:30'], ['time_local', '23:59'],
    ['date_time', '1999-12-31T15:00:00Z'], ['ticket_url', 'https://tickets.example.test/a b?c=d#e'], ['ticket_url', 'HTTP://tickets.example.test'], ['ticket_url', null],
  ]) ok(`field rules: ${column} takes ${JSON.stringify(value && value.length > 40 ? `${value.slice(0, 6)}… (${value.length})` : value)}`, (await set(NOW, column, value)) === null)
  await db.query("update public.shows set date_time = now() + interval '1 day', title = 'Synthetic Night', venue = 'Hall', city = 'Boston' where id = $1", [NOW])

  const added = await failure(() => member(BEN, () => q(`insert into public.shows (title, date_time, venue, city, time_local) values ($1, now(), 'Hall', 'Boston', '20:00')`, ['x'.repeat(101)])))
  ok('field rules: a new show is held to them as well', refused(added), JSON.stringify(added))
  const saved = await failure(() => member(BEN, () => q('select public.save_show($1, $2, null, null)', [NOW, JSON.stringify({ notes: 'x'.repeat(501) })])))
  ok('field rules: ... and so is a save through save_show, which answers with the rule', refused(saved) && saved.message === 'Notes must be 500 characters or fewer.', JSON.stringify(saved))

  // Own records.
  const cost = (note) => failure(() => member(BEN, () => q(`insert into public.show_costs (show_id, user_id, category, amount_minor, note) values ($1, $2, 'food_drink', 100, $3)`, [NOW, BEN, note])))
  ok('field rules: an expense note of 200 characters is kept, a longer one refused', (await cost('x'.repeat(200))) === null && refused(await cost('x'.repeat(201))))
  const item = (fields) => failure(() => member(BEN, () => q(`insert into public.merch_items (user_id, artist_name, name, category, variant, notes) values ($1, $2, $3, 'shirt', $4, $5)`,
    [BEN, fields.artist ?? 'Artist', fields.name ?? 'Shirt', fields.variant ?? null, fields.notes ?? null])))
  ok('field rules: a merchandise item at the greatest lengths is kept', (await item({ artist: 'x'.repeat(100), name: 'x'.repeat(150), variant: 'x'.repeat(100), notes: 'x'.repeat(500) })) === null)
  for (const [field, size] of [['artist', 101], ['name', 151], ['variant', 101], ['notes', 501]]) ok(`field rules: merchandise refuses ${field} of ${size}`, refused(await item({ [field]: 'x'.repeat(size) })))
  const merch = (await q('select id from public.merch_items where user_id = $1', [BEN]))[0].id
  const picture = (url) => failure(() => member(BEN, () => q('insert into public.merch_item_images (merch_item_id, image_url, display_order) values ($1, $2, 0)', [merch, url])))
  ok('field rules: the address of a merchandise picture has a greatest length', (await picture('https://a.example.test/a.jpg')) === null && refused(await picture(`https://a.example.test/${'x'.repeat(500)}`)))

  // Timetable times.
  const start = new Date((await one('select date_time from public.shows where id = $1', [NOW])).date_time).getTime()
  const at = (hours) => new Date(start + hours * HOUR).toISOString()
  const entry = (starts, ends = null, who = BEN) => failure(() => member(who, () => q(`insert into public.show_schedule_items (show_id, kind, label, starts_at, ends_at) values ($1, 'set', 'Set', $2, $3)`, [NOW, starts, ends])))
  ok('field rules: timetable entries from a day before to a day and a half after the show are kept', (await entry(at(-24))) === null && (await entry(at(36), at(60))) === null)
  for (const [name, starts] of [['at an endless time', 'infinity'], ['at an endless time before', '-infinity'], ['in 2099', '2099-01-01'], ['an hour too early', at(-25)], ['an hour too late', at(37)]]) {
    const error = await entry(starts)
    ok(`field rules: an entry ${name} is refused`, refused(error), JSON.stringify(error))
  }
  ok('field rules: an entry without a real end is refused', !!(await entry(at(1), 'infinity')))
  ok('field rules: an administrator adds none far away either', refused(await entry('2099-01-01', null, ADA)))
  const both = await failure(() => member(BEN, async () => {
    await db.exec('begin')
    await q("update public.show_schedule_items set starts_at = starts_at + interval '30 days', ends_at = ends_at + interval '30 days' where show_id = $1", [NOW])
    await q("update public.shows set date_time = date_time + interval '30 days' where id = $1", [NOW])
    await db.exec('commit')
  }))
  ok('field rules: a show and its timetable move together in one transaction, the timetable first', both === null, JSON.stringify(both))
  const alone = await failure(() => member(BEN, () => q("update public.show_schedule_items set starts_at = starts_at + interval '30 days', ends_at = ends_at + interval '30 days' where show_id = $1", [NOW])))
  ok('field rules: ... the timetable alone does not', refused(alone), JSON.stringify(alone))
  ok('field rules: an entry left behind on another date keeps its times when its name changes',
    (await failure(() => member(BEN, () => q("update public.show_schedule_items set label = 'Renamed' where show_id = $1", [OLD])))) === null)
  ok('field rules: ... a member cannot move it to another far time', refused(await failure(() => member(BEN, () => q("update public.show_schedule_items set starts_at = starts_at + interval '3 hours' where show_id = $1", [OLD])))))
  ok('field rules: ... an administrator who corrects the clock of its venue can', (await failure(() => member(ADA, () => q("update public.show_schedule_items set starts_at = starts_at + interval '3 hours' where show_id = $1", [OLD])))) === null)

  const callable = await q(`select p.proname, r.rolname from pg_proc p join pg_namespace n on n.oid = p.pronamespace, (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
    where n.nspname = 'private' and p.proname in ('check_show_fields', 'check_own_record_fields', 'check_schedule_times') and has_function_privilege(r.rolname, p.oid, 'execute')`)
  ok('field rules: no API role can call the three functions', callable.length === 0, JSON.stringify(callable))
  ok('field rules: the server key still writes for the application', (await failure(() => server(() => q('select 1 from public.shows limit 1')))) === null)
}
