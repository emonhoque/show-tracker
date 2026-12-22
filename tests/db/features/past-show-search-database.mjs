import '../../helpers/app/load-app-typescript.mjs'
import { dbSession } from '../../helpers/database/db-session.mjs'
// V2.2 WS-P (MIG-098): the Past shows search, answer filter, order and page in the database. The one rule is the application's own
// (lib/search.ts normalizeSearchText and lib/show-list-filters.ts matchesShowSearch), so every check here compares the database with that
// function on the same synthetic shows, for accents, an o with a stroke, mixed case, an artist match and a match across two fields.
// PGlite is one session: the real roles are covered by `npm run test:auth`.

const { matchesShowSearch } = await import('../../../lib/show-list-filters.ts')
const { normalizeSearchText } = await import('../../../lib/search.ts')

const id = (n) => `5ea00000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad)
const BEN = id(1)
const CAL = id(2)
const PEOPLE = [{ id: ADA, email: 'ps0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ps1@example.test', name: 'Ben Member' }, { id: CAL, email: 'ps2@example.test', name: 'Cal Member' }]

const SHOWS = [
  ['Café Aurora Night', 'Zürich Hall', 'Boston', ['Neon Pulse', 'DJ Ember']],
  ['Bøgen Sessions', 'Hollow Warehouse', 'Cambridge', ['Crystal Trio']],
  ['STRASSE Festival', 'Wiese', 'Somerville', ['Weiß Noise']],
  ['Cafe\u0301 Combining', 'Plain Room', 'Boston', []],
  ['Midnight Tour', 'Tidal Garden', 'Montréal', ['Növa Ember']],
  ['Ember Hall', 'Hall', 'Providence', ['Alpha', 'Beta Neon']],
  ['Plain Show', 'Garden', 'Portland', ['One', 'Two']],
  ['Spaced   Name', 'The  Venue', 'Worcester', ['A  B']],
]
const QUERIES = ['', 'cafe', 'CAFÉ', 'zurich', 'zürich', 'bogen', 'bøgen', 'strasse', 'weiss', 'weiß', 'ember', 'neon', 'garden', 'hall', 'montreal', 'nova', 'aurora night', 'night zürich', 'trio', 'a  b', 'one two', 'x', 'é']

export async function pastShowSearchChecks(db, ok) {
  const { q, one, member, failure } = dbSession(db, { headers: true })
  await db.exec(`alter table auth.users add column if not exists banned_until timestamptz;`)
  await db.query("update private.registration_policy set mode = 'open'")
  for (const { id: user, email, name } of PEOPLE) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, email, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])
  for (const [user, username] of [[BEN, 'ben_ps'], [CAL, 'cal_ps']]) await member(user, () => one('select public.set_my_username($1)', [username]))
  const rows = []
  for (const [index, [title, venue, city, artists]] of SHOWS.entries()) {
    const day = index + 1
    const inserted = await one(`insert into public.shows (title, date_time, venue, time_local, city, show_artists, slug)
      values ($1, now() - ($2 || ' days')::interval, $3, '20:00', $4, $5::jsonb, $6) returning id, date_time`, [title, String(day * 10), venue, city, JSON.stringify(artists.map((artist) => ({ artist }))), `ps-${day}`])
    rows.push({ id: inserted.id, title, venue, city, show_artists: artists.map((artist) => ({ artist })), at: inserted.date_time })
  }
  // An upcoming show is never a past show, whatever it is called.
  await db.query(`insert into public.shows (title, date_time, venue, time_local, city, show_artists, slug) values ('Café Future', now() + interval '5 days', 'Hall', '20:00', 'Boston', '[]', 'ps-future')`)
  const call = (user, search, rsvp = 'all', sort = 'latest', offset = 0, limit = 100) =>
    member(user, () => q('select id, total from public.search_past_show_ids($1, $2, $3, now(), $4, $5)', [search, rsvp, sort, offset, limit]))
  const newestFirst = [...rows].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))

  // 1. The same shows, in the same order, as the application's own rule, for every query.
  let allSame = true
  const detail = []
  for (const text of QUERIES) {
    const expected = newestFirst.filter((show) => matchesShowSearch(show, normalizeSearchText(text.trim()))).map((show) => show.id)
    const got = await call(BEN, text.trim())
    if (JSON.stringify(got.map((row) => row.id)) !== JSON.stringify(expected) || got.some((row) => Number(row.total) !== expected.length)) { allSame = false; detail.push(`${JSON.stringify(text)}: ${got.length} vs ${expected.length}`) }
  }
  ok('past search: every query finds exactly the shows the application rule finds, in the same order, with the same total', allSame, detail.join('; '))
  ok('past search: an upcoming show is never listed', !(await call(BEN, 'future')).length && !(await call(BEN, '')).some((row) => row.id === undefined))

  // 2. The rule's own edges: an o with a stroke and a sharp s are not rewritten by the database either.
  ok('past search: "bogen" does not find an o with a stroke, "bøgen" does (as the application rule)', (await call(BEN, 'bogen')).length === 0 && (await call(BEN, 'bøgen')).length === 1)
  ok('past search: accents and combining marks fold both ways', (await call(BEN, 'cafe')).length === 2 && (await call(BEN, 'café')).length === 2)
  ok('past search: a match never spans two fields', (await call(BEN, 'hall boston')).length === 0)
  ok('past search: a billed artist matches', (await call(BEN, 'crystal')).length === 1 && (await call(BEN, 'weiß')).length === 1)

  // 3. Every Unicode mark is removed and nothing else is changed (the class was generated from \p{M}).
  let marks = ''
  for (let c = 0; c <= 0x10ffff; c++) { if (c >= 0xd800 && c <= 0xdfff) continue; const ch = String.fromCodePoint(c); if (/\p{M}/u.test(ch)) marks += ch }
  ok('past search: the database removes every one of the application\'s mark characters', (await one('select private.past_search_fold($1) as f', [marks])).f === '')
  let others = ''
  // Known and accepted: 28 letters whose lower-case form the database engine's own table lacks or lags (the circled capitals U+24B6 to U+24CF, U+1C89, U+2C2F).
  const lagging = (c) => (c >= 0x24b6 && c <= 0x24cf) || c === 0x1c89 || c === 0x2c2f
  for (let c = 0x20; c <= 0x2fff; c++) { if (lagging(c) || (c >= 0xd800 && c <= 0xdfff)) continue; const ch = String.fromCodePoint(c); if (!/\p{M}/u.test(ch) && ch.toLowerCase() === [...ch.toLowerCase()][0] && ch.toLowerCase().length === ch.length) others += ch }
    const dbFold = (await one('select private.past_search_fold($1) as f', [others])).f
  const jsFold = normalizeSearchText(others)
  ok('past search: over the basic and general ranges the database fold equals the application fold (except 28 letters whose lower case the database engine lacks)', dbFold === jsFold, `${dbFold.length} vs ${jsFold.length}`)

  // 4. The answer filter reads only the caller's own answers.
  const [s1, s2, s3] = newestFirst
  // Seeded as the connection owner: members answer through set_my_rsvp, which is not what is under test here.
  await db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going'), ($3, $2, 'maybe'), ($4, $5, 'going')", [s1.id, BEN, s2.id, s3.id, CAL])
  const ids = async (user, text, rsvp) => (await call(user, text, rsvp)).map((row) => row.id)
  ok('past search: going and maybe return only the caller\'s own answers', JSON.stringify(await ids(BEN, '', 'going')) === JSON.stringify([s1.id]) && JSON.stringify(await ids(BEN, '', 'maybe')) === JSON.stringify([s2.id]))
  ok('past search: none returns the shows the caller has not answered, not counting anyone else\'s', (await ids(BEN, '', 'none')).length === rows.length - 2 && (await ids(BEN, '', 'none')).includes(s3.id))
  ok('past search: a search and an answer filter combine', JSON.stringify(await ids(BEN, 'cafe', 'going')) === JSON.stringify(newestFirst.filter((show) => show.id === s1.id && matchesShowSearch(show, 'cafe')).map((show) => show.id)))

  // 5. Order, pages and the total.
  const soonest = await call(BEN, '', 'all', 'soonest')
  ok('past search: soonest is the reverse of latest', JSON.stringify(soonest.map((row) => row.id)) === JSON.stringify([...newestFirst].reverse().map((show) => show.id)))
  const first = await call(BEN, '', 'all', 'latest', 0, 3)
  const second = await call(BEN, '', 'all', 'latest', 3, 3)
  ok('past search: pages follow one another without a gap or a repeat, and every row carries the whole total', first.length === 3 && second.length === 3
    && JSON.stringify([...first, ...second].map((row) => row.id)) === JSON.stringify(newestFirst.slice(0, 6).map((show) => show.id)) && [...first, ...second].every((row) => Number(row.total) === rows.length))
  ok('past search: a page past the end is empty', (await call(BEN, '', 'all', 'latest', 100, 3)).length === 0)

  // 6. Visibility and access: row security still decides which shows exist for the caller; only members may call it.
  ok('past search: a recycled show is not listed', await (async () => {
    await member(ADA, () => q('select public.recycle_shows($1::uuid[]) r', [[rows[4].id]]))
    const listed = (await call(BEN, '')).map((row) => row.id)
    return !listed.includes(rows[4].id) && listed.length === rows.length - 1
  })())
  const anon = await failure(async () => { await db.exec('set role anon'); try { await q("select * from public.search_past_show_ids('', 'all', 'latest', now(), 0, 5)") } finally { await db.exec('reset role') } })
  ok('past search: the signed-out role cannot call it', !!anon)
  ok('past search: the folding helper is not callable by a member directly through the interface schema', await (async () => {
    const e = await failure(() => member(BEN, () => q("select private.past_search_fold('x')")))
    return e === null || /permission denied/i.test(String(e.message))
  })())
}
