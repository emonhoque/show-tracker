// Synthetic Demo Mode dataset (TD-01b). Everything here is fictional: people, artists, venues, shows, purchases and
// releases. Adapted and expanded from the README capture kit (D:\Development\Code\show-tracker-readme-kit, not part of the
// repository) and the first TD-01b implementation. No production data, credentials or real member information.
//
// Dates are written relative to REFERENCE_DAY. demo/build-snapshot.mjs moves every date in the finished database forward
// by whole weeks so the snapshot is current on the day it is built, and the running demo keeps moving it weekly
// (lib/demo/engine.ts), so upcoming shows stay upcoming however long a release stays online.
//
// Shows, lineups and groups are created through the application's own database functions as the administrator, so slugs,
// lineup rows, audit events and triggers come from the real implementation.

export const REFERENCE_DAY = '2026-12-13' // a Sunday; offsets below keep shows on realistic weekdays
export const ZONE = 'America/New_York'

const PEOPLE = {
  avery: ['Avery Lin', null, 'system', 'Front row for anything with a synth. Keeper of the group spreadsheet, retired.'],
  jordan: ['Jordan Reyes', null, 'system', 'Festival planner, merch line veteran, will absolutely be at the barricade.'],
  sam: ['Sam Okafor', 'lemonade', 'light', 'Here for the openers.'],
  priya: ['Priya Nair', 'monochrome', 'system', 'Vinyl first, questions later.', 'she/her'],
  casey: ['Casey Morgan', 'prism', 'dark', null],
  theo: ['Theo Park', 'monochrome', 'dark', 'Bass in the chest or it did not happen.', 'he/him'],
  maya: ['Maya Castillo', 'prism', 'light', 'Photographer of blurry encores.', 'she/they'],
  devon: ['Devon Brooks', 'crimson', 'system', null],
  lena: ['Lena Hoffmann', 'lemonade', 'dark', 'Travels for B2B sets.', 'they/them'],
  omar: ['Omar Haddad', 'blacklight', 'system', 'Always knows the after-show spot.'],
}
/**
 * Stable identities. The demo signs visitors in as Jordan (member) or Avery (administrator). Those two start without a
 * chosen theme and without the setup flag `appearance_step`, so a visitor's first visit opens the application's own
 * introduction with "Choose your look" (owner correction D-02); the other members keep the looks they chose.
 */
const VISITOR_ACCOUNTS = new Set(['avery', 'jordan'])
export const USERS = Object.fromEntries(Object.keys(PEOPLE).map((key, i) => [key, `12300000-0000-4000-8000-${String(i).padStart(12, '0')}`]))
export const DEMO_ACCOUNTS = { member: USERS.jordan, admin: USERS.avery }

export const VENUES = {
  harbor: ['Harborline Hall', 'Boston', '18 Wharf Row'],
  echo: ['Echo Warehouse', 'Boston', '400 Foundry Street'],
  lantern: ['The Lantern Room', 'Cambridge', '9 Brattle Lane'],
  granite: ['Granite Theatre', 'Providence', '120 Weybosset Way'],
  pavilion: ['Riverside Pavilion', 'Boston', '1 Esplanade Drive'],
  oldnorth: ['Old North Concert Hall', 'Boston', '75 Salem Court'],
  brick: ['Brick & Tide', 'Brooklyn', '230 Kent Terrace'],
  foundry: ['Foundry Social', 'Somerville', '55 Union Yard'],
  seaport: ['Seaport Amphitheater', 'Boston', '2 Pier Plaza'],
}

export const ARTISTS = {
  aurora: ['Aurora Vale', '{synthpop,indie}'], static: ['Static Bloom', '{shoegaze,indie}'], glass: ['Glass Pilots', '{indie rock}'],
  mira: ['Mira Solenne', '{art pop}'], night: ['Night Bureau', '{house,techno}'], hollow: ['Hollow Coast', '{folk,americana}'],
  paper: ['Paper Satellites', '{dream pop}'], kestrel: ['Kestrel', '{techno}'], lumen: ['Lumen Drift', '{melodic house}'],
  coral: ['Coral Arcade', '{electropop}'], saltwater: ['Saltwater Choir', '{indie folk}'], neon: ['Neon Orchard', '{nu disco}'],
  quiet: ['The Quiet Fires', '{post-rock}'], juniper: ['Juniper & Ash', '{alt country}'], ferry: ['Midnight Ferry', '{trance}'],
  lowtide: ['Lowtide Kids', null], // a local band without a music-service identity (not trackable)
}

export const GROUPS = {
  solstice: ['Solstice Weekend', 'festival', 'Two days by the river with the whole crew.'],
  hollowrun: ['Hollow Coast Winter Run', 'tour', 'The winter dates we are catching.'],
  bloom: ['Spring Bloom Festival', 'festival', 'Three stages, one very long Saturday.'],
  ferryrun: ['Midnight Ferry: Harbor Nights', 'other', 'A monthly late-night series at the warehouse.'],
}

// [key, title, day offset from REFERENCE_DAY, local time, venue, lineup [[artist, billing]], poster, group, notes]
// poster: true for a generated poster (demo/art/posters/<key>.webp); null for the few shows left without one on purpose,
// so the application's poster fallback stays visible.
export const SHOWS = [
  // upcoming
  ['u01', 'Glass Pilots', 5, '20:00', 'harbor', [['glass', 'Headliner'], ['lowtide', 'Support']], true],
  ['u02', 'Night Bureau: Midnight Session', 18, '21:00', 'echo', [['night', 'Headliner'], ['kestrel', 'Support'], ['lumen', 'Support']], true, null, 'Doors 9 PM. Coat check cash only.'],
  ['u03', 'Hollow Coast', 27, '19:30', 'lantern', [['hollow', 'Headliner'], ['saltwater', 'Support']], true, 'hollowrun'],
  ['u04', 'Hollow Coast', 33, '20:00', 'brick', [['hollow', 'Headliner'], ['mira', 'Support']], true, 'hollowrun'],
  ['u05', 'Paper Satellites: Album Release Show', 41, '20:00', 'granite', [['paper', 'Headliner'], ['lowtide', 'Local']], true],
  ['u06', 'Midnight Ferry: Harbor Nights', 47, '22:00', 'echo', [['ferry', 'Headliner'], ['neon', 'Support']], true, 'ferryrun'],
  ['u07', 'Mira Solenne', 61, '19:00', 'oldnorth', [['mira', 'Headliner']], true],
  ['u08', 'Coral Arcade', 75, '20:00', 'foundry', [['coral', 'Headliner'], ['neon', 'Support']], null],
  ['u09', 'Spring Bloom Festival: Saturday', 124, '13:00', 'seaport', [['aurora', 'Headliner'], ['quiet', 'Support'], ['juniper', 'Support'], ['coral', 'Support'], ['lowtide', 'Local']], true, 'bloom'],
  ['u10', 'Spring Bloom Festival: Sunday', 125, '13:00', 'seaport', [['static', 'Headliner'], ['saltwater', 'Support'], ['glass', 'Support']], true, 'bloom'],
  // past: this year and last
  ['p01', 'Aurora Vale: Northern Lights Tour', -22, '20:00', 'harbor', [['aurora', 'Headliner'], ['paper', 'Support']], true],
  ['p02', 'Midnight Ferry: Harbor Nights', -15, '22:00', 'echo', [['ferry', 'Headliner']], true, 'ferryrun'],
  ['p03', 'Kestrel b2b Lumen Drift', -43, '22:00', 'echo', [['kestrel', 'Headliner'], ['lumen', 'Headliner']], true],
  ['p04', 'Static Bloom', -71, '20:00', 'lantern', [['static', 'Headliner'], ['quiet', 'Support']], true],
  ['p05', 'Mira Solenne', -92, '19:30', 'oldnorth', [['mira', 'Headliner']], null],
  ['p06', 'Neon Orchard', -106, '21:00', 'foundry', [['neon', 'Headliner'], ['coral', 'Support']], true],
  ['p07', 'Lowtide Kids: Hometown Show', -121, '20:00', 'granite', [['lowtide', 'Headliner']], true],
  ['p08', 'Static Bloom', -141, '18:30', 'pavilion', [['static', 'Headliner'], ['glass', 'Support']], true],
  ['p09', 'Solstice Weekend: Day One', -176, '14:00', 'pavilion', [['aurora', 'Headliner'], ['glass', 'Support'], ['mira', 'Support'], ['kestrel', 'Support'], ['lowtide', 'Local']], true, 'solstice'],
  ['p10', 'Solstice Weekend: Day Two', -175, '14:00', 'pavilion', [['night', 'Headliner'], ['lumen', 'Support'], ['static', 'Support'], ['paper', 'Support']], true, 'solstice'],
  ['p11', 'Juniper & Ash', -197, '20:00', 'lantern', [['juniper', 'Headliner'], ['saltwater', 'Support']], true],
  ['p12', 'Glass Pilots', -218, '20:00', 'brick', [['glass', 'Headliner']], true],
  ['p13', 'Spring Bloom Festival: Saturday', -239, '13:00', 'seaport', [['coral', 'Headliner'], ['juniper', 'Support'], ['quiet', 'Support']], true, 'bloom'],
  ['p14', 'Lumen Drift: All Night Long', -239 + 7, '22:00', 'echo', [['lumen', 'Headliner']], true],
  ['p15', 'The Quiet Fires', -253, '20:00', 'oldnorth', [['quiet', 'Headliner']], null],
  ['p16', 'Night Bureau', -281, '21:00', 'harbor', [['night', 'Headliner'], ['kestrel', 'Support']], true],
  ['p17', 'Saltwater Choir', -295, '19:30', 'lantern', [['saltwater', 'Headliner'], ['hollow', 'Support']], true],
  ['p18', 'Paper Satellites', -309, '20:00', 'lantern', [['paper', 'Headliner']], true],
  ['p19', 'Night Bureau: Midnight Session', -348, '21:00', 'echo', [['night', 'Headliner']], true],
  ['p20', 'Aurora Vale', -400, '20:00', 'harbor', [['aurora', 'Headliner']], true],
  ['p21', 'Coral Arcade', -428, '20:00', 'foundry', [['coral', 'Headliner']], null],
  ['p22', 'Solstice Weekend: Day One', -540, '14:00', 'pavilion', [['hollow', 'Headliner'], ['juniper', 'Support'], ['saltwater', 'Support']], true, 'solstice'],
  ['p23', 'Kestrel', -449, '22:00', 'echo', [['kestrel', 'Headliner']], true],
  ['p24', 'Hollow Coast', -575, '19:30', 'lantern', [['hollow', 'Headliner']], null],
  ['p25', 'Midnight Ferry', -610, '22:00', 'echo', [['ferry', 'Headliner'], ['night', 'Support']], true],
  ['p26', 'Glass Pilots', -651, '20:00', 'harbor', [['glass', 'Headliner'], ['paper', 'Support']], true],
]

// RSVPs: "going" on a past show is attendance.
const GOING = {
  avery: ['u01', 'u02', 'u03', 'u05', 'u07', 'u09', 'u10', 'p01', 'p02', 'p03', 'p04', 'p05', 'p07', 'p09', 'p10', 'p12', 'p14', 'p16', 'p18', 'p19', 'p20', 'p23', 'p24', 'p26'],
  jordan: ['u01', 'u02', 'u04', 'u06', 'u09', 'p01', 'p02', 'p03', 'p06', 'p09', 'p10', 'p13', 'p14', 'p16', 'p19', 'p21', 'p23', 'p25'],
  sam: ['u02', 'u05', 'u08', 'p01', 'p04', 'p07', 'p08', 'p09', 'p10', 'p15', 'p18'],
  priya: ['u01', 'u07', 'u10', 'p05', 'p08', 'p09', 'p11', 'p12', 'p17', 'p20', 'p24'],
  casey: ['u02', 'u03', 'u06', 'p03', 'p10', 'p14', 'p25'],
  theo: ['u02', 'p01', 'p02', 'p09', 'p10', 'p16', 'p19'],
  maya: ['u08', 'u09', 'p06', 'p11', 'p13', 'p21', 'p22'],
  devon: ['u05', 'p07', 'p12', 'p15', 'p26'],
  lena: ['u02', 'u06', 'p02', 'p03', 'p14', 'p23', 'p25'],
  omar: ['u01', 'u09', 'p01', 'p04', 'p17', 'p22'],
}
const MAYBE = { sam: ['u01'], priya: ['u02'], theo: ['u05', 'u09'], casey: ['u07'], maya: ['u02'], devon: ['u09'], omar: ['u03'] }
const NOT_GOING = { jordan: ['u07'], lena: ['u08'] }
const TICKETS = [
  ['avery', 'u01', 'secured'], ['avery', 'u02', 'secured'], ['avery', 'u03', 'secured'], ['avery', 'u05', 'not_yet'], ['avery', 'u09', 'secured'],
  ['jordan', 'u01', 'secured'], ['jordan', 'u02', 'secured'], ['jordan', 'u04', 'not_yet'], ['jordan', 'u09', 'secured'],
  ['priya', 'u01', 'not_yet'], ['sam', 'u02', 'secured'], ['casey', 'u02', 'not_yet'], ['lena', 'u06', 'secured'], ['maya', 'u09', 'secured'],
]

// Spending in minor units (cents).
const COSTS = {
  avery: {
    p01: [['ticket', 6500], ['food_drink', 2400], ['merch', 3500]], p02: [['ticket', 3000], ['rideshare', 2200]], p03: [['ticket', 4000], ['rideshare', 2850]],
    p04: [['ticket', 3800], ['food_drink', 1600]], p05: [['ticket', 7200]], p07: [['ticket', 2500], ['travel', 3100], ['parking', 1500]],
    p09: [['ticket', 18900], ['food_drink', 4200], ['merch', 4000]], p10: [['food_drink', 3800], ['rideshare', 3400]],
    p12: [['ticket', 4500], ['travel', 9800], ['lodging', 16500]], p14: [['ticket', 3500], ['merch', 2800]], p16: [['ticket', 5500]],
    p18: [['ticket', 3000], ['food_drink', 1900]], p19: [['ticket', 6000]], p20: [['ticket', 5800]], u01: [['ticket', 5200]], u02: [['ticket', 8500]], u03: [['ticket', 4200]],
  },
  jordan: {
    p01: [['ticket', 6500], ['merch', 4500]], p02: [['ticket', 3000]], p03: [['ticket', 4000], ['food_drink', 2100]], p06: [['ticket', 3600], ['rideshare', 1900]],
    p09: [['ticket', 18900], ['lodging', 12000], ['food_drink', 5200]], p10: [['merch', 3800]], p13: [['ticket', 9500], ['parking', 2500]],
    p14: [['ticket', 3500]], p16: [['ticket', 5500], ['rideshare', 2600]], p19: [['ticket', 6000]], p21: [['ticket', 4200]], p23: [['ticket', 3300]],
    p25: [['ticket', 4000], ['travel', 1800]], u01: [['ticket', 5200]], u02: [['ticket', 8500]], u09: [['ticket', 14500]],
  },
  sam: { p01: [['ticket', 6500]], p04: [['ticket', 3800]], p08: [['ticket', 5000], ['food_drink', 2000]], u02: [['ticket', 8500]] },
  priya: { p05: [['ticket', 7200]], p11: [['ticket', 3900]], p12: [['ticket', 4500], ['travel', 9800]] },
}

// [owner, artist, show, name, category, variant, price, source, signed, limited, day offset, image (demo/art/merch/<image>.webp)]
export const MERCH = [
  ['avery', 'aurora', 'p01', 'Northern Lights tour tee', 'shirt', 'Black, M', 3500, 'concert', false, false, -22, 'aurora-tour-tee-black'],
  ['avery', 'static', 'p04', 'Static Bloom on vinyl', 'vinyl', 'Rose splatter', 3200, 'concert', true, true, -71, 'static-bloom-vinyl-rose'],
  ['avery', 'aurora', 'p09', 'Solstice Weekend screen print', 'poster', '18 × 24, numbered', 4000, 'concert', false, true, -176, 'solstice-screen-print'],
  ['avery', 'lumen', 'p14', 'All Night Long hoodie', 'hoodie', 'Charcoal, L', 2800, 'concert', false, false, -232, 'lumen-all-night-hoodie'],
  ['avery', 'paper', null, 'Paper Satellites enamel pin', 'pin', null, 1200, 'online', false, false, -310, 'paper-satellites-pin'],
  ['avery', 'glass', null, 'Glass Pilots tour cap', 'hat', null, 3000, 'online', false, false, -227, 'glass-pilots-cap'],
  ['jordan', 'aurora', 'p01', 'Northern Lights tour tee', 'shirt', 'Bone, L', 3500, 'concert', false, false, -22, 'aurora-tour-tee-bone'],
  ['jordan', 'aurora', 'p09', 'Solstice Weekend screen print', 'poster', '18 × 24, numbered', 4000, 'concert', false, true, -176, 'solstice-screen-print'],
  ['jordan', 'night', 'p10', 'Night Bureau reflective jacket', 'jacket', 'Size M', 3800, 'concert', false, true, -175, 'night-bureau-jacket'],
  ['jordan', 'kestrel', null, 'Kestrel warehouse flag', 'flag', '3 × 5 ft', 2600, 'online', false, false, -60, 'kestrel-flag'],
  ['jordan', 'paper', null, 'Low Orbit on cassette', 'other', 'Limited cassette', 1400, 'resale', false, true, -38, 'low-orbit-cassette'],
  ['jordan', 'lumen', 'p14', 'Lumen Drift sticker pack', 'sticker', null, 600, 'concert', false, false, -232, 'lumen-drift-stickers'],
]

// [artist, name, type, day offset, tracks]
export const RELEASES = [
  ['aurora', 'Afterglow Season', 'album', -2, 11], ['night', 'Countdown (Extended Mix)', 'single', -8, 1], ['mira', 'Paper Lanterns', 'ep', -15, 5],
  ['glass', 'Altitude', 'single', -23, 1], ['lumen', 'Slow Bloom', 'single', -29, 2], ['paper', 'Low Orbit', 'album', -44, 12],
  ['static', 'Pressure', 'single', -58, 1], ['coral', 'Pixel Tide', 'ep', -6, 4], ['saltwater', 'Harbor Hymns', 'album', -71, 10],
  ['neon', 'Orchard Lights (Remixes)', 'compilation', -86, 8], ['quiet', 'Embers', 'single', -1, 1], ['juniper', 'Long Road Home', 'single', -12, 1],
  ['ferry', 'Night Crossing', 'single', -19, 2], ['kestrel', 'Raptor', 'ep', -33, 4], ['hollow', 'Winter Run', 'single', -5, 1],
  // Older catalogue, so artist pages have a discography (appended: earlier rows keep their identifiers).
  ['aurora', 'Northern Lights', 'album', -420, 12], ['static', 'Soft Focus', 'album', -380, 10], ['glass', 'Runway Lights', 'ep', -300, 5],
  ['night', 'Bureau Hours', 'album', -262, 9], ['mira', 'Gilded Hours', 'album', -333, 11], ['hollow', 'Driftwood', 'album', -520, 10],
]

/** Where the generated artwork is served (demo/art, copied to public/demo-art by demo/prepare.mjs in demo builds). */
export const art = {
  poster: (showKey) => `/demo-art/posters/${showKey}.webp`,
  cover: (artistKey, releaseName) => `/demo-art/covers/${artistKey}-${slugify(releaseName)}.webp`,
  artist: (artistKey) => `/demo-art/artists/${artistKey}.webp`,
  merch: (image) => `/demo-art/merch/${image}.webp`,
}
export function slugify(value) { return value.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') }

const q = (s) => (s == null ? 'null' : `'${String(s).replaceAll("'", "''")}'`)
const j = (o) => `${q(JSON.stringify(o))}::jsonb`
const sid = (s) => `${s}Demo0000000000000000000`.slice(0, 22)

/** Local date (YYYY-MM-DD) `offset` days from the reference day. */
export function referenceDate(offset) {
  const d = new Date(`${REFERENCE_DAY}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}

/** UTC instant of a local wall-clock time in ZONE (DST-aware, no dependencies). */
export function zonedInstant(date, time) {
  const guess = new Date(`${date}T${time}:00Z`)
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(guess).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {})
  const asZone = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`)
  return new Date(guess.getTime() - (asZone - guess.getTime())).toISOString()
}

/** The seed SQL, run by the snapshot builder as the database owner after the migrations. */
export function seedSql() {
  const sql = []
  const U = USERS
  const as = (user, body) => sql.push(`begin; set local role authenticated;
    select set_config('request.jwt.claims', ${q(JSON.stringify({ sub: U[user], role: 'authenticated', amr: [{ method: 'password', timestamp: 1 }] }))}, true);
    select set_config('request.jwt.claim.sub', ${q(U[user])}, true);
    ${body}
    commit;`)

  // Accounts: registration is opened for the inserts only (the Before User Created rules), then set back to invite only.
  sql.push("update private.registration_policy set mode = 'open';")
  for (const [key, [name]] of Object.entries(PEOPLE)) {
    const metadata = { display_name: name, profile_setup_complete: true, ...(VISITOR_ACCOUNTS.has(key) ? {} : { appearance_step: true }) }
    sql.push(`insert into auth.users (id, email, email_confirmed_at, last_sign_in_at, created_at, raw_app_meta_data, raw_user_meta_data)
      values (${q(U[key])}, ${q(`${key}@example.test`)}, now() - interval '400 days', now() - interval '1 day', now() - interval '400 days',
        '{"provider":"email","providers":["email"]}', ${j(metadata)});`)
  }
  sql.push("update private.registration_policy set mode = 'invite_only';")
  // Optional pronouns (V2.1 Task 8) on a few fictional members; the two visitor accounts (Avery, Jordan) start without, to try adding.
  for (const [u, [, theme, mode, bio, pronouns = null]] of Object.entries(PEOPLE)) {
    sql.push(`insert into public.member_usernames (username, user_id, claim_number) values (${q(u)}, ${q(U[u])}, 1);`)
    sql.push(`update public.profiles set username = ${q(u)}, theme_id = ${q(theme)}, appearance_mode = ${q(mode)}, bio = ${q(bio)}, pronouns = ${q(pronouns)} where id = ${q(U[u])};`)
    // The other members have seen the one-time introduction; both visitor accounts see it on a visitor's first visit.
    // The administrator's earlier badges count as already announced (as before).
    if (u === 'avery') sql.push(`insert into public.member_preferences (user_id, badges_acknowledged_through) values (${q(U[u])}, now())
      on conflict (user_id) do update set badges_acknowledged_through = now();`)
    else if (u !== 'jordan') sql.push(`insert into public.member_preferences (user_id, introduction_claimed_at, badges_acknowledged_through) values (${q(U[u])}, now(), now())
      on conflict (user_id) do update set introduction_claimed_at = now(), badges_acknowledged_through = now();`)
  }
  sql.push(`insert into public.app_admins (user_id, note) values (${q(U.avery)}, 'Demo administrator (fictional)');`)

  for (const [name, city, address] of Object.values(VENUES)) sql.push(`insert into public.venues (name, city, address) values (${q(name)}, ${q(city)}, ${q(address)});`)
  for (const [k, [name, genres]] of Object.entries(ARTISTS)) {
    if (!genres) sql.push(`insert into public.artists (artist_name, is_active, created_by, image_url) values (${q(name)}, false, 'demo', ${q(art.artist(k))});`)
    else sql.push(`insert into public.artists (artist_name, spotify_id, created_by, genres, image_url) values (${q(name)}, ${q(sid(k))}, 'demo', ${q(genres)}, ${q(art.artist(k))});`)
  }
  for (const [name, type, description] of Object.values(GROUPS)) sql.push(`insert into public.show_series (name, type, description) values (${q(name)}, ${q(type)}, ${q(description)});`)

  const V = (k) => `(select id from public.venues where name = ${q(VENUES[k][0])})`
  const A = (k) => `(select id from public.artists where artist_name = ${q(ARTISTS[k][0])})`
  const G = (k) => `(select id from public.show_series where name = ${q(GROUPS[k][0])})`

  for (const [key, title, offset, time, v, lineup, poster, group, notes] of SHOWS) {
    const upcoming = offset > 0
    const show = {
      title, date_time: zonedInstant(referenceDate(offset), time), time_local: time, venue: VENUES[v][0], city: VENUES[v][1],
      poster_url: poster ? art.poster(key) : null,
      ticket_provider: upcoming ? ['ticketmaster', 'axs', 'dice', 'eventbrite'][Number(key.slice(1)) % 4] : null,
      ticket_url: upcoming ? ['https://www.ticketmaster.com/', 'https://www.axs.com/', 'https://dice.fm/', 'https://www.eventbrite.com/'][Number(key.slice(1)) % 4] : null,
      notes: notes ?? null,
    }
    // V2.1 Task 6: the one show named for a back-to-back set is one joint performance (the two headliners share a group).
    const b2b = key === 'p03' ? ", 'b2b_group', 1" : ''
    const lineupSql = `jsonb_build_array(${lineup.map(([a, billing]) => `jsonb_build_object('name', ${q(ARTISTS[a][0])}, 'position', ${q(billing)}, 'artist_id', ${A(a)}${b2b})`).join(', ')})`
    as('avery', `select public.save_show(null, ${j(show)} || jsonb_build_object('venue_id', ${V(v)}${group ? `, 'series_id', ${G(group)}` : ''}), ${lineupSql});`)
  }
  as('avery', `select public.add_venue_alias(${V('echo')}, 'The Warehouse');`)
  const S = Object.fromEntries(SHOWS.map(([key, title, offset, time]) => [key,
    `(select id from public.shows where title = ${q(title)} and date_time = ${q(zonedInstant(referenceDate(offset), time))}::timestamptz)`]))

  for (const [u, list] of Object.entries(GOING)) for (const k of list) sql.push(`insert into public.rsvps (show_id, user_id, status) values (${S[k]}, ${q(U[u])}, 'going');`)
  for (const [u, list] of Object.entries(MAYBE)) for (const k of list) sql.push(`insert into public.rsvps (show_id, user_id, status) values (${S[k]}, ${q(U[u])}, 'maybe');`)
  for (const [u, list] of Object.entries(NOT_GOING)) for (const k of list) sql.push(`insert into public.rsvps (show_id, user_id, status) values (${S[k]}, ${q(U[u])}, 'not_going');`)
  for (const [u, k, s] of TICKETS) sql.push(`insert into public.show_ticket_status (show_id, user_id, status) values (${S[k]}, ${q(U[u])}, ${q(s)});`)
  for (const [u, shows] of Object.entries(COSTS)) {
    for (const [k, list] of Object.entries(shows)) for (const [c, amount] of list) {
      sql.push(`insert into public.show_costs (show_id, user_id, category, amount_minor) values (${S[k]}, ${q(U[u])}, ${q(c)}, ${amount});`)
    }
  }
  for (const [owner, a, show, name, cat, variant, price, source, signed, limited, offset, img] of MERCH) {
    sql.push(`with m as (insert into public.merch_items (artist_name, artist_id, show_id, name, category, variant, purchase_price_minor, purchase_source, is_signed, is_limited_edition, purchase_date, user_id)
      values (${q(ARTISTS[a][0])}, ${A(a)}, ${show ? S[show] : 'null'}, ${q(name)}, ${q(cat)}, ${q(variant)}, ${price}, ${q(source)}, ${signed}, ${limited}, ${q(referenceDate(offset))}, ${q(U[owner])}) returning id)
      insert into public.merch_item_images (merch_item_id, image_url) select id, ${q(art.merch(img))} from m;`)
  }
  // Event Companion (FT-0171 to FT-0174): published timetables, day-of information and a few planned sets, through the real
  // administrator function and the members' own sessions. [kind, artist key or label, stage, start, end]; a time before 06:00
  // is the next morning. Avery's and Jordan's checklists start empty so a visitor sees the built-in reminders unticked.
  const TIMETABLES = {
    u01: [['doors', 'Doors', null, '19:00', null], ['set', 'lowtide', null, '20:00', '20:45'], ['set', 'glass', null, '21:15', '23:00']],
    u09: [['doors', 'Gates open', null, '12:00', null],
      ['set', 'lowtide', 'Harbor Stage', '13:00', '13:45'], ['set', 'juniper', 'Pier Tent', '14:00', '15:00'], ['set', 'coral', 'Harbor Stage', '15:15', '16:30'],
      ['set', 'quiet', 'Pier Tent', '16:00', '17:15'], ['other', 'Golden hour fireworks', 'Harbor Stage', '19:45', '20:00'], ['set', 'aurora', 'Harbor Stage', '20:00', '22:00']],
    u10: [['doors', 'Gates open', null, '12:00', null],
      ['set', 'glass', 'Pier Tent', '14:00', '15:15'], ['set', 'saltwater', 'Harbor Stage', '16:00', '17:30'], ['set', 'static', 'Harbor Stage', '20:30', '22:30']],
  }
  const DAY_OF = {
    u01: 'Box office opens at 6:30 PM. Clear bags only; coat check is cash only.',
    u09: 'Enter at the Seaport Boulevard gate. Re-entry until 6 PM with your wristband. Water refills by the Pier Tent.',
    u10: 'Same gate and wristband as Saturday. Last ferry back leaves at 11:15 PM.',
  }
  for (const [key, entries] of Object.entries(TIMETABLES)) {
    const [, , offset, , , lineup] = SHOWS.find(([k]) => k === key)
    const items = entries.map(([kind, who, stage, start, end]) => {
      const at = (clock) => zonedInstant(referenceDate(offset + (clock < '06:00' ? 1 : 0)), clock)
      const label = kind === 'set' ? ARTISTS[who][0] : who
      return `jsonb_build_object('kind', ${q(kind)}, 'label', ${q(label)}, 'stage', ${q(stage)}, 'starts_at', ${q(at(start))}, 'ends_at', ${end ? q(at(end)) : 'null'},
        'entry_id', ${kind === 'set' && lineup.some(([a]) => a === who) ? `(select id from public.show_lineup where show_id = ${S[key]} and billed_name = ${q(label)})` : 'null'})`
    })
    as('avery', `select public.save_show_schedule(${S[key]}, jsonb_build_array(${items.join(', ')}));
      select public.save_show_companion(${S[key]}, ${q(DAY_OF[key])}, false);`)
  }
  // Festival information and branding (FT-0174, MIG-091): reference entries for the Spring Bloom Festival, written by the administrator.
  const BLOOM_INFO = [
    ['announcement', 'Gates open an hour early on Saturday', 'Doors are at 12:00. Bring the wristband you picked up on Friday.', null, 0],
    ['map', 'Festival grounds map', 'Both stages, water refills and the first-aid tent.', 'https://example.com/spring-bloom/map', 1],
    ['transport', 'Ferry and shuttle', 'The ferry runs every 20 minutes; the last boat back leaves at 11:15 PM on Sunday.', null, 2],
    ['facility', 'Water refills and first aid', 'Refill stations by the Pier Tent. First aid is behind the Harbor Stage.', null, 3],
    ['policy', 'Bags and re-entry', 'Clear bags only. Re-entry until 6 PM with your wristband.', null, 4],
  ]
  for (const [kind, title, body, url, order] of BLOOM_INFO) {
    as('avery', `insert into public.festival_info_items (series_id, kind, title, body, url, sort_order) values (${G('bloom')}, ${q(kind)}, ${q(title)}, ${q(body)}, ${url ? q(url) : 'null'}, ${order});`)
  }
  as('avery', `insert into public.festival_branding (series_id, accent) values (${G('bloom')}, '#2f9e6f');`)
  const pick = (key, artist) => `(select i.id from public.show_schedule_items i where i.show_id = ${S[key]} and i.kind = 'set' and i.label = ${q(ARTISTS[artist][0])})`
  const PLANS = { jordan: [['u09', 'juniper'], ['u09', 'quiet'], ['u09', 'aurora']], maya: [['u09', 'coral'], ['u09', 'aurora']], omar: [['u09', 'lowtide'], ['u09', 'aurora']], priya: [['u10', 'saltwater'], ['u10', 'static']] }
  for (const [u, list] of Object.entries(PLANS)) {
    as(u, list.map(([key, artist]) => `insert into public.companion_set_picks (user_id, item_id) values (${q(U[u])}, ${pick(key, artist)});`).join('\n'))
  }

  // Guest attendance (FT-0315): a few Going members bring guests, through the member's own function like the app. Counts only.
  // Guests go on the festival days (months ahead), not on u01: a show a few days after REFERENCE_DAY is in the past once the calendar moves on, and guest counts are refused for a past show.
  const GUESTS = { jordan: [['u09', 1]], maya: [['u09', 2]], omar: [['u09', 1]], priya: [['u10', 3]] }
  for (const [u, list] of Object.entries(GUESTS)) as(u, list.map(([key, count]) => `select public.set_my_guests(${S[key]}, ${count});`).join('\n'))

  // Followed artists (release radar) for most members.
  const follows = { avery: Object.keys(ARTISTS), jordan: ['aurora', 'night', 'kestrel', 'lumen', 'ferry', 'coral', 'neon', 'glass'], priya: ['mira', 'hollow', 'saltwater', 'juniper'], sam: ['static', 'quiet', 'paper'] }
  for (const [u, list] of Object.entries(follows)) for (const a of list) {
    if (ARTISTS[a][1]) sql.push(`insert into public.user_artists (artist_id, user_id) values (${A(a)}, ${q(U[u])}) on conflict do nothing;`)
  }
  RELEASES.forEach(([a, name, type, offset, tracks], i) => sql.push(`insert into public.releases (artist_id, spotify_id, name, release_type, release_date, total_tracks, artists, image_url)
    values (${A(a)}, ${q(sid(`rel${i}${a}`))}, ${q(name)}, ${q(type)}, ${q(referenceDate(offset))}, ${tracks}, ${j([{ name: ARTISTS[a][0], id: sid(a) }])}, ${q(art.cover(a, name))});`))

  // Discord administration (FT-0317): a fictional server, destinations and delivery history, so Integrations & Jobs shows every
  // state. The ids are made up. The configuration goes through the real administrator functions (audit events included); the
  // ledger rows are what a bot would have left. Nothing in Demo Mode calls Discord.
  const DISCORD = { guild: '900000000000000001', shows: '900000000000000011', releases: '900000000000000012', birthdays: '900000000000000013', showsRole: '900000000000000021', presalesRole: '900000000000000022' }
  as('avery', `select public.admin_set_discord_server(${q(DISCORD.guild)}, ${q(ZONE)});
    select public.admin_set_discord_destination('shows', ${q(DISCORD.shows)}, ${q(DISCORD.showsRole)});
    select public.admin_set_discord_destination('presales', null, ${q(DISCORD.presalesRole)});
    select public.admin_set_discord_destination('releases', ${q(DISCORD.releases)}, null, null, null);
    select public.admin_set_discord_destination('birthdays', ${q(DISCORD.birthdays)}, null, null, ${q(ZONE)});`)
  const job = (key, offset, status, attempts, error) => `insert into public.show_announcement_jobs (show_id, event_date, scheduled_for, idempotency_key, guild_id, channel_id, status, attempts, claimed_at, sent_at, last_error, message_id)
    select s.id, ${q(referenceDate(offset))}::date, ${q(zonedInstant(referenceDate(offset - 3), '12:00'))}::timestamptz, s.id::text || '@' || ${q(referenceDate(offset))},
      ${q(DISCORD.guild)}, ${q(DISCORD.shows)}, ${q(status)}, ${attempts}, ${q(zonedInstant(referenceDate(offset - 3), '12:00'))}::timestamptz,
      ${status === 'sent' ? `${q(zonedInstant(referenceDate(offset - 3), '12:01'))}::timestamptz` : 'null'}, ${q(error)}, ${status === 'sent' ? q(`91000000000000${String(Math.abs(offset)).padStart(4, '0')}`) : 'null'}
    from public.shows s where s.id = ${S[key]};`
  sql.push(job('p01', -22, 'sent', 1, null), job('p02', -15, 'uncertain', 1, 'claim expired; outcome uncertain (fictional)'),
    job('p03', -43, 'failed', 5, 'Discord rejected the message: missing access (fictional)'))
  const post = (index, key, status, attempts, claimedOffset, error) => `insert into public.discord_release_posts (guild_id, channel_id, release_spotify_id, status, attempts, claimed_at, sent_at, last_error, message_id, posted_at)
    values (${q(DISCORD.guild)}, ${q(DISCORD.releases)}, ${q(sid(`rel${index}${key}`))}, ${q(status)}, ${attempts}, ${q(zonedInstant(referenceDate(claimedOffset), '09:00'))}::timestamptz,
      ${status === 'sent' ? `${q(zonedInstant(referenceDate(claimedOffset), '09:01'))}::timestamptz` : 'null'}, ${q(error)}, ${status === 'sent' ? q(`92000000000000${String(Math.abs(claimedOffset)).padStart(4, '0')}`) : 'null'}, ${q(zonedInstant(referenceDate(claimedOffset), '09:00'))}::timestamptz);`
  sql.push(post(0, 'aurora', 'sent', 1, -2, null), post(7, 'coral', 'uncertain', 1, -6, 'claim expired; outcome uncertain (fictional)'),
    post(14, 'hollow', 'failed', 5, -5, 'Discord rejected the message: unknown channel (fictional)'))
  sql.push(`insert into private.discord_activity (kind, last_claim_at) values ('releases', ${q(zonedInstant(referenceDate(0), '11:58'))}::timestamptz),
    ('shows', ${q(zonedInstant(referenceDate(0), '11:57'))}::timestamptz), ('presales', ${q(zonedInstant(referenceDate(0), '11:59'))}::timestamptz)
    on conflict (kind) do update set last_claim_at = excluded.last_claim_at;`)

  // Invitations (no email is ever sent in Demo Mode; token hashes are random-looking constants, not usable links).
  sql.push(`insert into public.invitations (email, token_hash, created_by, expires_at, note)
    values ('riley@example.test', repeat('a', 64), ${q(U.avery)}, now() + interval '7 days', 'Fictional invitation (Demo Mode never sends email)'),
           ('quinn@example.test', repeat('b', 64), ${q(U.avery)}, now() + interval '3 days', 'From the Solstice crew');`)
  sql.push(`insert into public.invitations (email, token_hash, created_by, created_at, expires_at, revoked_at, note)
    values ('former@example.test', repeat('c', 64), ${q(U.avery)}, now() - interval '30 days', now() - interval '23 days', now() - interval '25 days', 'Revoked: duplicate address');`)
  sql.push(`insert into public.secret_badge_definitions (key, spotify_id, name, description)
    values ('secret_midnight_crew', ${q(sid('night'))}, 'Midnight Crew', 'See Night Bureau live.'),
           ('secret_ferry_regular', ${q(sid('ferry'))}, 'Harbor Nights Regular', 'Catch a Midnight Ferry set.');`)
  return sql.join('\n')
}
