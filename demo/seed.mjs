// Synthetic Demo Mode dataset (TD-01b). Everything here is fictional: people, artists, venues, shows, purchases and
// releases. Adapted and expanded from the README capture kit (not part of the repository) and the first TD-01b implementation. No production data, credentials or real member information.
//
// Dates are written relative to REFERENCE_DAY. demo/build-snapshot.mjs moves every date in the finished database forward
// by whole weeks so the snapshot is current on the day it is built, and the running demo keeps moving it weekly
// (lib/demo/engine.ts), so upcoming shows stay upcoming however long a release stays online.
//
// Shows, lineups and groups are created through the application's own database functions as the administrator, so slugs,
// lineup rows, audit events and triggers come from the real implementation.

export const REFERENCE_DAY = '2026-12-13' // a Sunday; offsets below keep shows on realistic weekdays
export const ZONE = 'America/New_York'

// Who is in the demo. [name, theme, appearance, about, day they joined (offset), pronouns]
const PEOPLE = {
  avery: ['Avery Lin', null, 'system', 'Front row for anything with a synth. Keeper of the group spreadsheet, retired.', -1420],
  jordan: ['Jordan Reyes', null, 'system', 'Festival planner, merch line veteran, will absolutely be at the barricade.', -1230],
  sam: ['Sam Okafor', 'lemonade', 'light', 'Here for the openers.', -1150],
  priya: ['Priya Nair', 'monochrome', 'system', 'Vinyl first, questions later.', -1405, 'she/her'],
  casey: ['Casey Morgan', 'prism', 'dark', null, -960],
  theo: ['Theo Park', 'monochrome', 'dark', 'Bass in the chest or it did not happen.', -945, 'he/him'],
  maya: ['Maya Castillo', 'prism', 'light', 'Photographer of blurry encores.', -820, 'she/they'],
  devon: ['Devon Brooks', 'crimson', 'system', null, -670],
  lena: ['Lena Hoffmann', 'lemonade', 'dark', 'Travels for B2B sets.', -940, 'they/them'],
  omar: ['Omar Haddad', 'blacklight', 'system', 'Always knows the after-show spot.', -800],
  riley: ['Riley Chen', 'prism', 'system', null, -10], // just joined: one show so far, most pages nearly empty
}
/**
 * Stable identities. The demo signs visitors in as Jordan (member) or Avery (administrator). Those two start without a
 * chosen theme, so a visitor's first visit opens the application's own welcome, where they pick one (owner correction D-02);
 * the other members keep the looks they chose.
 */
export const USERS = Object.fromEntries(Object.keys(PEOPLE).map((key, i) => [key, `12300000-0000-4000-8000-${String(i).padStart(12, '0')}`]))
export const DEMO_ACCOUNTS = { member: USERS.jordan, admin: USERS.avery }

// [name, city, address, region, country, time zone]. The venues are invented; their cities, countries and zones are real, and a
// member's Passport, the Around the World badges and every start time are drawn from them.
export const VENUES = {
  harbor: ['Harborline Hall', 'Boston', '18 Wharf Row', 'MA', 'US', ZONE],
  echo: ['Echo Warehouse', 'Boston', '400 Foundry Street', 'MA', 'US', ZONE],
  lantern: ['The Lantern Room', 'Cambridge', '9 Brattle Lane', 'MA', 'US', ZONE],
  granite: ['Granite Theatre', 'Providence', '120 Weybosset Way', 'RI', 'US', ZONE],
  pavilion: ['Riverside Pavilion', 'Boston', '1 Esplanade Drive', 'MA', 'US', ZONE],
  oldnorth: ['Old North Concert Hall', 'Boston', '75 Salem Court', 'MA', 'US', ZONE],
  brick: ['Brick & Tide', 'Brooklyn', '230 Kent Terrace', 'NY', 'US', ZONE],
  foundry: ['Foundry Social', 'Somerville', '55 Union Yard', 'MA', 'US', ZONE],
  seaport: ['Seaport Amphitheater', 'Boston', '2 Pier Plaza', 'MA', 'US', ZONE],
  mercer: ['Mercer Grand', 'New York', '88 Fictional Mercer', 'NY', 'US', ZONE],
  spring: ['Spring Garden Hall', 'Philadelphia', '400 Fictional Garden', 'PA', 'US', ZONE],
  orchard: ['Orchard Hill Farm', 'Hudson', '12 Fictional Farm Lane', 'NY', 'US', ZONE],
  loop: ['Loopside Theater', 'Chicago', '610 Fictional Avenue', 'IL', 'US', 'America/Chicago'],
  sixth: ['Sixth & Neon', 'Austin', '606 Fictional Sixth', 'TX', 'US', 'America/Chicago'],
  mesa: ['Mesa Verde Grounds', 'Tucson', '7 Fictional Ranch Road', 'AZ', 'US', 'America/Phoenix'],
  palms: ['The Palmetto', 'Los Angeles', '1800 Fictional Boulevard', 'CA', 'US', 'America/Los_Angeles'],
  queen: ['Queenline Music Hall', 'Toronto', '99 Fictional Street West', 'ON', 'CA', 'America/Toronto'],
  teatro: ['Teatro Jacaranda', 'Mexico City', 'Calle Ficticia 55', null, 'MX', 'America/Mexico_City'],
  paradijs: ['Grachtzaal', 'Amsterdam', '14 Fictieve Kade', null, 'NL', 'Europe/Amsterdam'],
  kessel: ['Kesselraum', 'Berlin', 'Fiktive Straße 70', null, 'DE', 'Europe/Berlin'],
  belle: ['La Belle Fictive', 'Paris', '8 rue Imaginaire', null, 'FR', 'Europe/Paris'],
  sala: ['Sala Marfull', 'Barcelona', 'Carrer Fictici 21', null, 'ES', 'Europe/Madrid'],
  brixley: ['Brixley Assembly', 'London', '40 Fictional Road', null, 'GB', 'Europe/London'],
  hoshi: ['Hoshi Hall', 'Tokyo', '3-1 Fictional-cho', null, 'JP', 'Asia/Tokyo'],
  // For the management screens: a venue with nothing but a name and a city.
  attic: ['The Attic', 'Worcester', null, null, null, null],
}

// How to get to four of them (V2.2.6). The stations, garages and house rules are as invented as the venues.
const GUIDES = {
  harbor: {
    stations: ['Wharf Row; Harbor Line; 3', 'Customs Square; Blue and Green Lines; 9'], transit_note: 'The last Harbor Line train leaves Wharf Row at 12:40 AM, on Sundays at 11:55 PM.',
    parking_places: ['Pier Garage; 30 Wharf Row; 2', 'Customs Lot; 210 Fictional Street, closes at 1 AM; 8'], parking_note: 'No parking on Wharf Row on show nights.',
    entry_note: 'Bags up to 12 by 12 inches. Two lines: tickets on the left, guest list on the right. Coat check $5, cards only.',
    access_note: 'Step-free entrance on the harbor side. Ask the staff for the elevator to the balcony.', website_url: 'https://example.com/harborline',
  },
  oldnorth: { stations: ['Salem Court; Green Line; 5'], parking_places: ['Court Street Garage; 12 Salem Court; 4'], entry_note: 'Seated. Late arrivals wait for the first break.' },
  queen: { stations: ['Fictional West; Streetcar 501; 1', 'Spadina North; Line 1; 11'], transit_note: 'The night streetcar runs until 5 AM.', website_url: 'https://example.com/queenline' },
  kessel: { stations: ['Fiktive Straße; U2, Tram M1; 4', 'Nordkreuz Ost; S1, S25; 12'], transit_note: 'U-Bahn all night on Fridays and Saturdays.', entry_note: 'Cash only at the bar. Phone cameras are taped over at the door.' },
}

export const ARTISTS = {
  aurora: ['Aurora Vale', '{synthpop,indie}'], static: ['Static Bloom', '{shoegaze,indie}'], glass: ['Glass Pilots', '{indie rock}'],
  mira: ['Mira Solenne', '{art pop}'], night: ['Night Bureau', '{house,techno}'], hollow: ['Hollow Coast', '{folk,americana}'],
  paper: ['Paper Satellites', '{dream pop}'], kestrel: ['Kestrel', '{techno}'], lumen: ['Lumen Drift', '{melodic house}'],
  coral: ['Coral Arcade', '{electropop}'], saltwater: ['Saltwater Choir', '{indie folk}'], neon: ['Neon Orchard', '{nu disco}'],
  quiet: ['The Quiet Fires', '{post-rock}'], juniper: ['Juniper & Ash', '{alt country}'], ferry: ['Midnight Ferry', '{trance}'],
  velvet: ['Velvet Harbor', '{synthpop}'], cobalt: ['Cobalt Youth', '{post-punk}'], marisol: ['Marisol Vega', '{latin alternative}'],
  tin: ['Tin Lantern', '{folk rock}'], ondine: ['Ondine', '{ambient,art pop}'], sable: ['Sable & Finch', '{indie pop}'],
  radio: ['Grey Matter Radio', '{psych rock}'], parallel: ['Parallel Shore', '{progressive house}'], halogen: ['Halogen Twin', '{drum and bass}'],
  orbit: ['Second Orbit', '{electronica}'],
  // Nobody has seen these three yet: the "still to see" part of a bucket list. Lune Arcade has no show at all.
  kite: ['Kite Season', '{indie folk}'], paloma: ['Paloma Wires', '{synth punk}'], lune: ['Lune Arcade', '{french house}'],
  // Local bands without a music-service identity (not trackable).
  lowtide: ['Lowtide Kids', null], porch: ['The Porch Lights', null],
}

export const GROUPS = {
  solstice: ['Solstice Weekend', 'festival', 'Two days by the river with the whole crew.'],
  hollowrun: ['Hollow Coast Winter Run', 'tour', 'The winter dates we are catching.'],
  bloom: ['Spring Bloom Festival', 'festival', 'Three stages, one very long Saturday.'],
  ferryrun: ['Midnight Ferry: Harbor Nights', 'other', 'A monthly late-night series at the warehouse.'],
  lights: ['City Lights Festival', 'festival', 'Three nights indoors, two rooms, one wristband.'],
  drift: ['Night Bureau: Continental Drift Tour', 'tour', 'Four cities in two weeks, all by train.'],
  coast: ['Paper Satellites: Coast to Coast', 'tour', 'Texas to the Pacific.'],
  afterglow: ['Aurora Vale: Afterglow Tour', 'tour', 'The North American dates for the new album.'],
  desert: ['Desert Signal Festival', 'festival', 'Three days of dust and synths outside Tucson.'],
  frost: ['Frost & Frequency', 'festival', 'Indoor winter festival, two stages, two nights.'],
  moon: ['Harvest Moon Festival', 'festival', 'Three days on a farm up the Hudson.'],
}

const H = 'Headliner', S1 = 'Support', L = 'Local'
/** The first act headlines, the rest support; an act written as ['name', billing] keeps its own billing. */
const acts = (first, ...rest) => [[first, H], ...rest.map((who) => Array.isArray(who) ? who : [who, S1])]

// [key, title, day offset from REFERENCE_DAY, local time, venue, lineup [[artist, billing]], poster, group, notes]
// poster: true for a generated poster (demo/art/posters/<key>.webp); null for the few shows left without one on purpose,
// so the application's poster fallback stays visible.
//
// THE CURRENT WEEK. The demo's calendar moves by whole weeks, so a visitor's today is always offset 0 (Sunday) to 6 (Saturday).
// Shows on those offsets are what opens Concert Day and Festival Mode, by the application's own rule: concerts on Sunday and
// Tuesday, and a three-day festival from Thursday to Saturday. Monday and Wednesday stay free on purpose: an ordinary day.
export const SHOWS = [
  // the current week
  ['u11', 'The Quiet Fires: By Candlelight', 0, '19:00', 'oldnorth', acts('quiet', 'saltwater'), true, null, 'Seated. No bar inside the hall.'],
  ['u12', 'Sable & Finch', 2, '20:00', 'foundry', acts('sable', ['porch', L]), true],
  ['c01', 'City Lights Festival: Thursday', 4, '18:00', 'harbor', acts('velvet', 'orbit', 'sable', ['lowtide', L]), true, 'lights'],
  ['c02', 'City Lights Festival: Friday', 5, '17:00', 'harbor', acts('mira', 'lumen', 'glass', 'coral', 'cobalt', 'tin'), true, 'lights'],
  ['c03', 'City Lights Festival: Saturday', 6, '15:00', 'harbor', acts('night', 'ferry', 'halogen', 'parallel', 'neon', 'paper', 'radio', ['porch', L]), true, 'lights'],
  // upcoming
  ['u01', 'Glass Pilots', 12, '20:00', 'harbor', [['glass', 'Headliner'], ['lowtide', 'Support']], true],
  ['x24', 'Velvet Harbor: Late Show', 13, '22:00', 'lantern', acts('velvet'), true, null, 'Doors 9:30 PM.'],
  ['u02', 'Night Bureau: Midnight Session', 18, '21:00', 'echo', [['night', 'Headliner'], ['kestrel', 'Support'], ['lumen', 'Support']], true, null, 'Doors 9 PM. Coat check cash only.'],
  ['x25', 'Cobalt Youth + Tin Lantern', 20, '20:00', 'foundry', [['cobalt', H], ['tin', H], ['lowtide', L]], true],
  ['u03', 'Hollow Coast', 27, '19:30', 'lantern', [['hollow', 'Headliner'], ['saltwater', 'Support']], true, 'hollowrun'],
  ['u04', 'Hollow Coast', 33, '20:00', 'brick', [['hollow', 'Headliner'], ['mira', 'Support']], true, 'hollowrun'],
  ['x26', 'Ondine', 34, '19:30', 'oldnorth', acts('ondine'), true],
  ['u05', 'Paper Satellites: Album Release Show', 41, '20:00', 'granite', [['paper', 'Headliner'], ['lowtide', 'Local']], true],
  ['u06', 'Midnight Ferry: Harbor Nights', 47, '22:00', 'echo', [['ferry', 'Headliner'], ['neon', 'Support']], true, 'ferryrun'],
  ['x27', 'Aurora Vale: Afterglow Tour', 54, '20:00', 'mercer', acts('aurora', 'velvet'), true, 'afterglow'],
  ['x28', 'Frost & Frequency: Night One', 55, '18:00', 'harbor', acts('kestrel', 'halogen', 'parallel', 'orbit'), true, 'frost'],
  ['x29', 'Frost & Frequency: Night Two', 56, '17:00', 'harbor', acts('ferry', 'lumen', 'cobalt', 'paloma', ['lowtide', L]), true, 'frost'],
  ['x30', 'Aurora Vale: Afterglow Tour', 61, '20:00', 'loop', acts('aurora', 'velvet'), true, 'afterglow'],
  ['u07', 'Mira Solenne', 62, '19:00', 'oldnorth', [['mira', 'Headliner']], true],
  ['u08', 'Coral Arcade', 75, '20:00', 'foundry', [['coral', 'Headliner'], ['neon', 'Support']], null],
  ['x32', 'Aurora Vale: Afterglow Tour', 76, '20:00', 'queen', acts('aurora', 'sable'), true, 'afterglow'],
  ['x34', 'Kestrel', 111, '23:00', 'kessel', acts('kestrel', 'orbit'), true],
  ['u09', 'Spring Bloom Festival: Saturday', 125, '13:00', 'seaport', [['aurora', 'Headliner'], ['quiet', 'Support'], ['juniper', 'Support'], ['coral', 'Support'], ['lowtide', 'Local']], true, 'bloom'],
  ['u10', 'Spring Bloom Festival: Sunday', 126, '13:00', 'seaport', [['static', 'Headliner'], ['saltwater', 'Support'], ['glass', 'Support']], true, 'bloom'],
  ['x35', 'Harvest Moon Festival: Friday', 278, '15:00', 'orchard', acts('hollow', 'tin', 'sable', 'kite', ['porch', L]), true, 'moon'],
  ['x36', 'Harvest Moon Festival: Saturday', 279, '13:00', 'orchard', acts('static', 'radio', 'ondine', 'cobalt', 'paper', 'velvet', 'coral', 'lumen', 'kestrel', ['lowtide', L]), true, 'moon'],
  ['x37', 'Harvest Moon Festival: Sunday', 280, '13:00', 'orchard', acts('mira', 'marisol', 'saltwater', 'juniper', 'paloma', 'glass'), true, 'moon'],
  // the last days: nobody has said yet which sets they saw
  ['x23', 'Tin Lantern', -4, '19:30', 'lantern', acts('tin', ['porch', L]), null],
  ['x22', 'Velvet Harbor', -9, '20:00', 'foundry', acts('velvet', 'sable'), true],
  // past: this year and last
  ['p01', 'Aurora Vale: Northern Lights Tour', -22, '20:00', 'harbor', [['aurora', 'Headliner'], ['paper', 'Support']], true],
  ['p02', 'Midnight Ferry: Harbor Nights', -15, '22:00', 'echo', [['ferry', 'Headliner']], true, 'ferryrun'],
  ['p03', 'Kestrel b2b Lumen Drift', -43, '22:00', 'echo', [['kestrel', 'Headliner'], ['lumen', 'Headliner']], true],
  ['x21', 'Grey Matter Radio', -57, '20:00', 'loop', acts('radio', 'cobalt'), true],
  ['p04', 'Static Bloom', -71, '20:00', 'lantern', [['static', 'Headliner'], ['quiet', 'Support']], true],
  ['p05', 'Mira Solenne', -92, '19:30', 'oldnorth', [['mira', 'Headliner']], null],
  ['p06', 'Neon Orchard', -106, '21:00', 'foundry', [['neon', 'Headliner'], ['coral', 'Support']], true],
  ['p07', 'Lowtide Kids: Hometown Show', -121, '20:00', 'granite', [['lowtide', 'Headliner']], true],
  ['p08', 'Static Bloom', -141, '18:30', 'pavilion', [['static', 'Headliner'], ['glass', 'Support']], true],
  ['p09', 'Solstice Weekend: Day One', -176, '14:00', 'pavilion', [['aurora', 'Headliner'], ['glass', 'Support'], ['mira', 'Support'], ['kestrel', 'Support'], ['lowtide', 'Local']], true, 'solstice'],
  ['p10', 'Solstice Weekend: Day Two', -175, '14:00', 'pavilion', [['night', 'Headliner'], ['lumen', 'Support'], ['static', 'Support'], ['paper', 'Support']], true, 'solstice'],
  ['p11', 'Juniper & Ash', -197, '20:00', 'lantern', [['juniper', 'Headliner'], ['saltwater', 'Support']], true],
  ['x20', 'Static Bloom', -204, '19:30', 'brixley', acts('static', 'quiet'), true],
  ['p12', 'Glass Pilots', -218, '20:00', 'brick', [['glass', 'Headliner']], true],
  ['p13', 'Spring Bloom Festival: Saturday', -239, '13:00', 'seaport', [['coral', 'Headliner'], ['juniper', 'Support'], ['quiet', 'Support']], true, 'bloom'],
  ['p14', 'Lumen Drift: All Night Long', -239 + 7, '22:00', 'echo', [['lumen', 'Headliner']], true],
  ['p15', 'The Quiet Fires', -253, '20:00', 'oldnorth', [['quiet', 'Headliner']], null],
  ['x19', 'Aurora Vale', -260, '20:00', 'queen', acts('aurora', 'velvet'), true],
  ['p16', 'Night Bureau', -281, '21:00', 'harbor', [['night', 'Headliner'], ['kestrel', 'Support']], true],
  ['p17', 'Saltwater Choir', -295, '19:30', 'lantern', [['saltwater', 'Headliner'], ['hollow', 'Support']], true],
  ['p18', 'Paper Satellites', -309, '20:00', 'lantern', [['paper', 'Headliner']], true],
  ['x18', 'Marisol Vega', -330, '20:30', 'teatro', acts('marisol'), true],
  ['p19', 'Night Bureau: Midnight Session', -348, '21:00', 'echo', [['night', 'Headliner']], true],
  ['c04', 'City Lights Festival: Friday', -359, '18:00', 'harbor', acts('neon', 'cobalt', 'coral', ['lowtide', L]), true, 'lights'],
  ['c05', 'City Lights Festival: Saturday', -358, '17:00', 'harbor', acts('kestrel', 'halogen', 'lumen', 'juniper'), true, 'lights'],
  ['p20', 'Aurora Vale', -400, '20:00', 'harbor', [['aurora', 'Headliner']], true],
  ['p21', 'Coral Arcade', -428, '20:00', 'foundry', [['coral', 'Headliner']], null],
  ['p23', 'Kestrel', -449, '22:00', 'echo', [['kestrel', 'Headliner']], true],
  ['x16', 'Paper Satellites: Coast to Coast', -497, '20:00', 'palms', acts('paper', 'sable'), true, 'coast'],
  ['x15', 'Paper Satellites: Coast to Coast', -500, '20:00', 'sixth', acts('paper', 'sable'), true, 'coast'],
  ['p22', 'Solstice Weekend: Day One', -540, '14:00', 'pavilion', [['hollow', 'Headliner'], ['juniper', 'Support'], ['saltwater', 'Support']], true, 'solstice'],
  ['p24', 'Hollow Coast', -575, '19:30', 'lantern', [['hollow', 'Headliner']], null],
  ['p25', 'Midnight Ferry', -610, '22:00', 'echo', [['ferry', 'Headliner'], ['night', 'Support']], true],
  ['p26', 'Glass Pilots', -651, '20:00', 'harbor', [['glass', 'Headliner'], ['paper', 'Support']], true],
  // the first years, away from home and back
  ['x12', 'Ondine', -686, '19:00', 'hoshi', acts('ondine'), true],
  ['x09', 'Desert Signal Festival: Friday', -793, '15:00', 'mesa', acts('aurora', 'velvet', 'glass', 'coral'), true, 'desert'],
  ['x10', 'Desert Signal Festival: Saturday', -792, '14:00', 'mesa', acts('kestrel', 'halogen', 'neon', 'static', 'radio'), true, 'desert'],
  ['x11', 'Desert Signal Festival: Sunday', -791, '14:00', 'mesa', acts('mira', 'marisol', 'quiet', 'paper'), true, 'desert'],
  ['x05', 'Night Bureau: Continental Drift Tour', -926, '20:30', 'paradijs', acts('night', 'lumen'), true, 'drift'],
  ['x06', 'Night Bureau: Continental Drift Tour', -924, '21:00', 'kessel', acts('night', 'kestrel'), true, 'drift'],
  ['x07', 'Night Bureau: Continental Drift Tour', -921, '20:00', 'belle', acts('night', 'lumen'), true, 'drift'],
  ['x08', 'Night Bureau: Continental Drift Tour', -918, '21:00', 'sala', acts('night', 'parallel'), true, 'drift'],
  ['x04', 'Glass Pilots', -1121, '20:00', 'spring', acts('glass', 'tin'), true],
  ['x03', 'Kestrel', -1190, '22:00', 'echo', acts('kestrel', 'halogen'), true],
  ['x01', 'Hollow Coast', -1398, '20:00', 'harbor', acts('hollow', 'juniper'), true],
  // in the Recycle Bin (RECYCLED below)
  ['x38', 'Neon Orchard (entered twice)', 26, '21:00', 'foundry', acts('neon'), null],
]
const RECYCLED = 'x38'

// RSVPs: "going" on a past show is attendance. Avery has years of travel behind them, Jordan goes most months, Riley just joined.
export const GOING = {
  avery: ['u11', 'u12', 'c01', 'c02', 'c03', 'u01', 'x24', 'u02', 'u03', 'u05', 'x27', 'x28', 'x29', 'u07', 'x32', 'u09', 'u10', 'x35', 'x36', 'x37',
    'x23', 'p01', 'p02', 'p03', 'x21', 'p04', 'p05', 'p07', 'p09', 'p10', 'p12', 'p13', 'p14', 'x19', 'p16', 'p18', 'x18', 'p19', 'c04', 'c05', 'p20', 'p23', 'x16', 'p22', 'p24', 'p26',
    'x12', 'x09', 'x10', 'x11', 'x05', 'x06', 'x07', 'x08', 'x04', 'x01'],
  jordan: ['u11', 'u12', 'c01', 'c02', 'c03', 'u01', 'x24', 'u02', 'u04', 'u06', 'x28', 'x29', 'u09', 'x36',
    'x22', 'p01', 'p02', 'p03', 'x21', 'p06', 'p08', 'p09', 'p10', 'p13', 'p14', 'x19', 'p16', 'p19', 'c04', 'c05', 'p20', 'p21', 'p23', 'x15', 'p25', 'p26', 'x09', 'x10', 'x11', 'x05', 'x06', 'x03'],
  sam: ['c02', 'c03', 'u02', 'x25', 'u05', 'x28', 'u08', 'x35', 'x23', 'p01', 'p04', 'p07', 'p08', 'p09', 'p10', 'p15', 'p18', 'x15', 'x04'],
  priya: ['u11', 'c01', 'c02', 'u01', 'x26', 'u07', 'u10', 'x37', 'p05', 'p08', 'p09', 'p11', 'p12', 'p17', 'p20', 'p24', 'x18', 'x19', 'x12', 'x01'],
  casey: ['c03', 'u02', 'u03', 'u06', 'x28', 'x34', 'p03', 'p10', 'p14', 'c05', 'p25', 'x10', 'x05', 'x06'],
  theo: ['u12', 'c02', 'c03', 'u02', 'x28', 'x29', 'p01', 'p02', 'x21', 'p09', 'p10', 'p16', 'p19', 'x05', 'x06', 'x07', 'x08'],
  maya: ['c01', 'c02', 'x27', 'u08', 'u09', 'x22', 'p06', 'p11', 'p13', 'p21', 'x16', 'p22', 'x09', 'x10', 'x11'],
  devon: ['u11', 'x25', 'u05', 'x23', 'p07', 'p12', 'p15', 'p26'],
  lena: ['c03', 'u02', 'u06', 'x29', 'x34', 'p02', 'p03', 'p14', 'x20', 'c05', 'p23', 'p25', 'x05', 'x06'],
  omar: ['c01', 'c02', 'u01', 'x27', 'x30', 'u09', 'x35', 'p01', 'p04', 'p17', 'x18', 'c04', 'p22', 'x11'],
  riley: ['c02', 'u09', 'x22'],
}
const MAYBE = {
  avery: ['x25', 'u08'], jordan: ['x27', 'x30', 'u05'], sam: ['u01', 'x24'], priya: ['u02', 'c03'], theo: ['u05', 'u09'], casey: ['u07', 'c02'], maya: ['u02', 'x28'], devon: ['u09', 'c03'],
  omar: ['u03', 'x25'], riley: ['c03', 'u01'],
}
const NOT_GOING = { avery: ['x34'], jordan: ['u07'], lena: ['u08'], theo: ['x30'] }
// [member, show, state, provider the member chose, how they get in]: the last two are private to the member.
const TICKETS = [
  ['avery', 'u11', 'secured', null, 'email'], ['avery', 'u12', 'secured', null, 'guest_list'], ['avery', 'c01', 'secured', null, 'physical'], ['avery', 'c02', 'secured', null, 'physical'], ['avery', 'c03', 'secured', null, 'physical'],
  ['avery', 'u01', 'secured', 'ticketmaster', null], ['avery', 'x24', 'secured', 'dice', null], ['avery', 'u02', 'secured'], ['avery', 'u03', 'secured'], ['avery', 'u05', 'not_yet'], ['avery', 'x27', 'secured', null, 'email'],
  ['avery', 'x28', 'secured', null, 'physical'], ['avery', 'x29', 'secured', null, 'physical'], ['avery', 'x32', 'not_yet'], ['avery', 'u09', 'secured'], ['avery', 'x35', 'not_yet'],
  ['jordan', 'u11', 'secured', null, 'email'], ['jordan', 'u12', 'secured', 'dice', null], ['jordan', 'c01', 'secured', null, 'physical'], ['jordan', 'c02', 'secured', null, 'physical'], ['jordan', 'c03', 'secured', null, 'physical'],
  ['jordan', 'u01', 'secured', 'ticketmaster', null], ['jordan', 'x24', 'not_yet'], ['jordan', 'u02', 'secured', null, 'guest_list'], ['jordan', 'u04', 'not_yet'], ['jordan', 'x28', 'secured', null, 'email'], ['jordan', 'u09', 'secured', 'axs', null],
  ['priya', 'u01', 'not_yet'], ['sam', 'u02', 'secured'], ['casey', 'u02', 'not_yet'], ['lena', 'u06', 'secured'], ['maya', 'u09', 'secured'], ['maya', 'x27', 'secured'], ['theo', 'x28', 'not_yet'], ['riley', 'c02', 'secured'], ['riley', 'u09', 'not_yet'],
]

// Spending in minor units (cents). Private to each member.
const COSTS = {
  avery: {
    x01: [['ticket', 3500]], x05: [['ticket', 4800], ['travel', 31000], ['lodging', 42000]], x06: [['ticket', 4200], ['travel', 6900]], x07: [['ticket', 5100], ['food_drink', 6200]], x08: [['ticket', 4400], ['travel', 8800]],
    x12: [['ticket', 6900], ['travel', 98000], ['lodging', 61000]], x18: [['ticket', 5500], ['travel', 37000]], x19: [['ticket', 7200], ['lodging', 18500]], x21: [['ticket', 5600], ['travel', 21000], ['rideshare', 3400]], x23: [['ticket', 2800]],
    p01: [['ticket', 6500], ['food_drink', 2400], ['merch', 3500]], p02: [['ticket', 3000], ['rideshare', 2200]], p03: [['ticket', 4000], ['rideshare', 2850]],
    p04: [['ticket', 3800], ['food_drink', 1600]], p05: [['ticket', 7200]], p07: [['ticket', 2500], ['travel', 3100], ['parking', 1500]],
    p09: [['ticket', 18900], ['food_drink', 4200], ['merch', 4000]], p10: [['food_drink', 3800], ['rideshare', 3400]],
    p12: [['ticket', 4500], ['travel', 9800], ['lodging', 16500]], p14: [['ticket', 3500], ['merch', 2800]], p16: [['ticket', 5500]],
    p18: [['ticket', 3000], ['food_drink', 1900]], p19: [['ticket', 6000]], p20: [['ticket', 5800]],
    u11: [['ticket', 4800]], u01: [['ticket', 5200]], x24: [['ticket', 4000]], u02: [['ticket', 8500]], u03: [['ticket', 4200]], x27: [['ticket', 9500], ['travel', 7600]],
  },
  jordan: {
    x03: [['ticket', 3000]], x05: [['ticket', 4800], ['travel', 54000], ['lodging', 39000]], x06: [['ticket', 4200], ['food_drink', 3900]], x19: [['ticket', 7200], ['travel', 19500]], x21: [['ticket', 5600], ['travel', 18900]], x22: [['ticket', 3200], ['rideshare', 1800]],
    p01: [['ticket', 6500], ['merch', 4500]], p02: [['ticket', 3000]], p03: [['ticket', 4000], ['food_drink', 2100]], p06: [['ticket', 3600], ['rideshare', 1900]], p08: [['ticket', 5000], ['parking', 2500]],
    p09: [['lodging', 12000], ['food_drink', 5200]], p10: [['merch', 3800]], p13: [['ticket', 9500], ['parking', 2500]],
    p14: [['ticket', 3500]], p16: [['ticket', 5500], ['rideshare', 2600]], p19: [['ticket', 6000]], p21: [['ticket', 4200]], p23: [['ticket', 3300]],
    p20: [['ticket', 5800]], p25: [['ticket', 4000], ['travel', 1800]], p26: [['ticket', 4100]], x15: [['ticket', 4400], ['travel', 26000]], u11: [['ticket', 4800]], u12: [['ticket', 2900]], u01: [['ticket', 5200]], u02: [['other', 1000]], u09: [['ticket', 14500]],
  },
  sam: { p01: [['ticket', 6500]], p04: [['ticket', 3800]], p08: [['ticket', 5000], ['food_drink', 2000]], u02: [['ticket', 8500]] },
  priya: { p05: [['ticket', 7200]], p11: [['ticket', 3900]], p12: [['ticket', 4500], ['travel', 9800]] },
  riley: { x22: [['ticket', 3200]] },
}
// What a member spent on a whole festival rather than one of its days. [member, festival, category, amount, note]
const FESTIVAL_COSTS = [
  ['avery', 'lights', 'ticket', 14900, 'Three-night wristband'], ['avery', 'desert', 'ticket', 28900, 'Three-day pass'], ['avery', 'desert', 'lodging', 45000, 'Shared cabin'], ['avery', 'desert', 'travel', 36000, null], ['avery', 'frost', 'ticket', 13900, 'Both nights'],
  ['jordan', 'lights', 'ticket', 14900, 'Three-night wristband'], ['jordan', 'desert', 'ticket', 28900, 'Three-day pass'], ['jordan', 'desert', 'travel', 41000, 'Flights'], ['jordan', 'solstice', 'ticket', 18900, 'Weekend pass'], ['jordan', 'frost', 'ticket', 13900, null],
]
// The sets a member says they saw on a day with several; everything else on that day was missed. [member, show, artists]
export const SEEN = [
  ['avery', 'p09', ['aurora', 'mira', 'kestrel']], ['avery', 'x09', ['aurora', 'velvet']], ['avery', 'x10', ['kestrel', 'halogen', 'neon']], ['avery', 'c05', ['kestrel', 'halogen']],
  ['jordan', 'p09', ['aurora', 'glass', 'kestrel', 'lowtide']], ['jordan', 'x10', ['kestrel', 'static']], ['jordan', 'x11', ['mira', 'paper']], ['jordan', 'p01', ['aurora']],
]

// Set of the Night (FT-0391): the set a member liked best at a past show, one of those they saw. [member, show, artist]
export const FAVORITE_SETS = [
  ['jordan', 'p09', 'aurora'], ['avery', 'p09', 'mira'], ['sam', 'p09', 'aurora'], ['priya', 'p09', 'kestrel'], ['theo', 'p09', 'aurora'], ['omar', 'c04', 'cobalt'],
  ['jordan', 'p10', 'night'], ['avery', 'p10', 'lumen'], ['casey', 'p10', 'night'], ['jordan', 'p01', 'aurora'], ['theo', 'p01', 'paper'],
]
// Top Picks (FT-0389): up to three favorites of each kind. [concerts], [show and artist of a set], [festival and one of its days], [artists],
// [song, artist and the release whose cover it has], [artist and name of a release]
export const HALL_OF_FAME = {
  jordan: { concerts: ['p01', 'p03', 'p20'], sets: [['p03', 'kestrel'], ['p09', 'aurora']], festivals: [['desert', 'x10'], ['solstice', 'p09']],
    artists: ['kestrel', 'aurora', 'night'], songs: [['Taxiing at Dusk', 'glass', 'Runway Lights'], ['Paper Constellations', 'aurora', 'Northern Lights'], ['After the Last Train', 'night', 'Bureau Hours']],
    albums: [['aurora', 'Northern Lights'], ['mira', 'Gilded Hours']] },
  avery: { concerts: ['x05', 'x12'], sets: [['p09', 'mira'], ['x09', 'aurora'], ['x10', 'halogen']], festivals: [['desert', 'x09']] },
  priya: { concerts: ['p24'], sets: [], festivals: [] },
}

// Goals (private to each member). [kind, target, artist or null, period, day it was set, day it was celebrated or null]
// period: null for all time; [first, last] as offsets; 'year' for the calendar year of the day it was set. demo.shift_dates keeps
// a calendar-year goal on the year it was set in, so "this year" (set two days before the current week) stays this year.
export const GOALS = {
  avery: [['shows', 30, null, 'year', -2, null], ['new_venues', 8, null, 'year', -367, null], ['unique_artists', 25, null, null, -300, null], ['festivals', 4, null, null, -600, -170],
    ['cities', 20, null, null, -600, null], ['artist', 10, 'aurora', null, -380, null], ['new_artists', 5, null, [-60, 120], -60, null], ['bucket_list', 7, null, null, -200, null]],
  jordan: [['shows', 25, null, 'year', -2, null], ['new_artists', 10, null, 'year', -367, null], ['festivals', 3, null, null, -500, null], ['cities', 5, null, null, -600, -250],
    ['shows', 12, null, [-30, 150], -30, null], ['artist', 8, 'night', null, -300, null], ['bucket_list', 4, null, null, -100, null]],
  maya: [['festivals', 6, null, null, -300, null]], omar: [['shows', 12, null, 'year', -2, null]], theo: [['artist', 5, 'night', null, -900, -340]], riley: [['shows', 5, null, 'year', -2, null]],
}
// Bucket lists (private). [artist key, day offset it was added, alerts]: an artist seen after that day is completed.
export const BUCKET_LIST = {
  avery: [['juniper', -120, true], ['cobalt', -90, true], ['saltwater', -25, true], ['ondine', -720, false], ['marisol', -360, true], ['sable', -200, true], ['kite', -45, true], ['paloma', -33, true], ['lune', -8, false]],
  jordan: [['radio', -100, true], ['velvet', -60, true], ['orbit', -60, true], ['hollow', -100, true], ['ondine', -80, false], ['marisol', -80, true], ['kite', -50, true], ['lune', -5, true]],
  casey: [['aurora', -20, true]], riley: [['aurora', -9, true]],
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
  ['jordan', 'night', 'x06', 'Continental Drift tour tee', 'shirt', 'Black, L', 3800, 'concert', false, false, -924, 'night-continental-drift-tour-tee'],
  ['jordan', 'kestrel', 'x10', 'Desert Signal bandana', 'accessory', 'Sand', 1500, 'concert', false, true, -792, 'kestrel-desert-signal-bandana'],
  ['jordan', 'static', null, 'Soft Focus on vinyl', 'vinyl', 'Clear', 3400, 'online', true, true, -130, 'static-soft-focus-on-vinyl'],
  ['jordan', 'lowtide', null, 'Hand-painted Lowtide tote', 'other', null, null, 'gift', false, false, -45, 'lowtide-hand-painted-lowtide-tote'],
  ['avery', 'ondine', 'x12', 'Tokyo one-night poster', 'poster', 'B2, numbered', 4200, 'concert', true, true, -686, 'ondine-tokyo-one-night-poster'],
  ['avery', 'halogen', null, 'Halogen Twin hockey jersey', 'jersey', 'XL', 8900, 'online', false, true, -120, 'halogen-halogen-twin-hockey-jersey'],
  ['avery', 'marisol', 'x18', 'Marisol Vega embroidered cap', 'hat', 'Green', 2900, 'concert', false, false, -330, 'marisol-marisol-vega-embroidered-cap'],
  ['avery', 'radio', 'x21', 'Grey Matter Radio hoodie', 'hoodie', 'Fog, M', 6500, 'concert', false, false, -57, 'radio-grey-matter-radio-hoodie'],
]
// What an item is like now, by its picture; anything not named has no condition written down. custom: made by a fan.
const MERCH_CONDITION = {
  'aurora-tour-tee-black': 'new', 'static-bloom-vinyl-rose': 'sealed', 'lumen-all-night-hoodie': 'worn', 'night-continental-drift-tour-tee': 'worn', 'kestrel-desert-signal-bandana': 'good', 'static-soft-focus-on-vinyl': 'sealed',
  'lowtide-hand-painted-lowtide-tote': 'good', 'ondine-tokyo-one-night-poster': 'new', 'halogen-halogen-twin-hockey-jersey': 'new', 'marisol-marisol-vega-embroidered-cap': 'worn',
}
const MERCH_CUSTOM = ['lowtide-hand-painted-lowtide-tote']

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
  ['velvet', 'Saltglass', 'album', -10, 10], ['cobalt', 'Blue Hour', 'ep', -3, 4], ['marisol', 'Jacarandas', 'album', -340, 12], ['ondine', 'Undertow', 'single', -4, 1],
  ['radio', 'Static Season', 'album', -90, 9], ['parallel', 'Meridian', 'single', -17, 2], ['halogen', 'Filament', 'ep', -9, 5], ['orbit', 'Perigee', 'single', -13, 1],
  ['sable', 'Small Hours', 'album', -140, 11], ['tin', 'Lamplighter', 'single', -7, 1],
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

/** UTC instant of a local wall-clock time in a zone, the community's own by default (DST-aware, no dependencies). */
export function zonedInstant(date, time, zone = ZONE) {
  const guess = new Date(`${date}T${time}:00Z`)
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(guess).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {})
  const asZone = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`)
  return new Date(guess.getTime() - (asZone - guess.getTime())).toISOString()
}

/** The seed SQL, run by the snapshot builder as the database owner after the migrations. */
export function seedSql() {
  const sql = []
  const U = USERS
  /** A moment in the demo's calendar: the community's clock, `offset` days from the reference day. Never now(): the seed is the same whenever it is built. */
  const at = (offset, time = '12:00', zone = ZONE) => `${q(zonedInstant(referenceDate(offset), time, zone))}::timestamptz`
  const zoneOf = (venue) => VENUES[venue][5] ?? ZONE
  const as = (user, body) => sql.push(`begin; set local role authenticated;
    select set_config('request.jwt.claims', ${q(JSON.stringify({ sub: U[user], role: 'authenticated', amr: [{ method: 'password', timestamp: 1 }] }))}, true);
    select set_config('request.jwt.claim.sub', ${q(U[user])}, true);
    ${body}
    commit;`)

  // Accounts: registration is opened for the inserts only (the Before User Created rules), then set back to invite only.
  sql.push("update private.registration_policy set mode = 'open';")
  for (const [key, [name, , , , joined]] of Object.entries(PEOPLE)) {
    const metadata = { display_name: name, profile_setup_complete: true }
    sql.push(`insert into auth.users (id, email, email_confirmed_at, last_sign_in_at, created_at, raw_app_meta_data, raw_user_meta_data)
      values (${q(U[key])}, ${q(`${key}@example.test`)}, ${at(joined)}, ${at(-1, '20:15')}, ${at(joined)},
        '{"provider":"email","providers":["email"]}', ${j(metadata)});`)
  }
  sql.push("update private.registration_policy set mode = 'invite_only';")
  // Made-up times of the last activity (FT-0416): from yesterday to weeks ago, and the last member without one. Nothing in the demo changes them.
  for (const [index, u] of Object.keys(PEOPLE).slice(0, -1).entries()) sql.push(`insert into private.member_activity (user_id, last_active_at) values (${q(U[u])}, ${at(-1 - index * index, '21:40')});`)
  // Optional pronouns (V2.1 Task 8) on a few fictional members; the two visitor accounts (Avery, Jordan) start without, to try adding.
  for (const [u, [, theme, mode, bio, joined, pronouns = null]] of Object.entries(PEOPLE)) {
    sql.push(`insert into public.member_usernames (username, user_id, claim_number) values (${q(u)}, ${q(U[u])}, 1);`)
    sql.push(`update public.profiles set username = ${q(u)}, theme_id = ${q(theme)}, appearance_mode = ${q(mode)}, bio = ${q(bio)}, pronouns = ${q(pronouns)}, created_at = ${at(joined)} where id = ${q(U[u])};`)
    // The other members have seen the one-time introduction; both visitor accounts see it on a visitor's first visit.
    // The administrator's earlier badges count as already announced (as before).
    if (u === 'avery') sql.push(`insert into public.member_preferences (user_id, badges_acknowledged_through) values (${q(U[u])}, ${at(0, '00:00')})
      on conflict (user_id) do update set badges_acknowledged_through = excluded.badges_acknowledged_through;`)
    else if (u !== 'jordan') sql.push(`insert into public.member_preferences (user_id, introduction_claimed_at, badges_acknowledged_through) values (${q(U[u])}, ${at(joined)}, ${at(0, '00:00')})
      on conflict (user_id) do update set introduction_claimed_at = excluded.introduction_claimed_at, badges_acknowledged_through = excluded.badges_acknowledged_through;`)
  }
  // Two awards whose reveal Jordan has not seen yet, so a visitor meets the unlock experience on the Badges page.
  sql.push(`insert into public.member_preferences (user_id, badges_to_reveal) values (${q(U.jordan)}, array['countries_4|', 'inseparable|'])
    on conflict (user_id) do update set badges_to_reveal = excluded.badges_to_reveal;`)
  sql.push(`insert into public.app_admins (user_id, note) values (${q(U.avery)}, 'Demo administrator (fictional)');`)

  for (const place of Object.values(VENUES)) sql.push(`insert into public.venues (name, city, address, region, country, time_zone) values (${place.map(q).join(', ')});`)
  for (const [key, guide] of Object.entries(GUIDES)) {
    const set = Object.entries(guide).map(([column, value]) => `${column} = ${Array.isArray(value) ? `array[${value.map(q).join(', ')}]` : q(value)}`)
    sql.push(`update public.venues set ${set.join(', ')}, guide_checked_on = ${q(referenceDate(-9))} where name = ${q(VENUES[key][0])};`)
  }
  for (const [k, [name, genres]] of Object.entries(ARTISTS)) {
    if (!genres) sql.push(`insert into public.artists (artist_name, is_active, created_by, image_url) values (${q(name)}, false, 'demo', ${q(art.artist(k))});`)
    else sql.push(`insert into public.artists (artist_name, spotify_id, created_by, genres, image_url) values (${q(name)}, ${q(sid(k))}, 'demo', ${q(genres)}, ${q(art.artist(k))});`)
  }
  for (const [name, type, description] of Object.values(GROUPS)) sql.push(`insert into public.show_series (name, type, description) values (${q(name)}, ${q(type)}, ${q(description)});`)

  const V = (k) => `(select id from public.venues where name = ${q(VENUES[k][0])})`
  const A = (k) => `(select id from public.artists where artist_name = ${q(ARTISTS[k][0])})`
  const G = (k) => `(select id from public.show_series where name = ${q(GROUPS[k][0])})`

  for (const [key, title, offset, time, v, lineup, poster, group, notes] of SHOWS) {
    const upcoming = offset >= 0
    const show = {
      title, date_time: zonedInstant(referenceDate(offset), time, zoneOf(v)), time_local: time, venue: VENUES[v][0], city: VENUES[v][1],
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
  const S = Object.fromEntries(SHOWS.map(([key, title, offset, time, v]) => [key,
    `(select id from public.shows where title = ${q(title)} and date_time = ${at(offset, time, zoneOf(v))})`]))

  for (const [u, list] of Object.entries(GOING)) for (const k of list) sql.push(`insert into public.rsvps (show_id, user_id, status) values (${S[k]}, ${q(U[u])}, 'going');`)
  for (const [u, list] of Object.entries(MAYBE)) for (const k of list) sql.push(`insert into public.rsvps (show_id, user_id, status) values (${S[k]}, ${q(U[u])}, 'maybe');`)
  for (const [u, list] of Object.entries(NOT_GOING)) for (const k of list) sql.push(`insert into public.rsvps (show_id, user_id, status) values (${S[k]}, ${q(U[u])}, 'not_going');`)
  for (const [u, k, s, provider = null, access = null] of TICKETS) {
    sql.push(`insert into public.show_ticket_status (show_id, user_id, status) values (${S[k]}, ${q(U[u])}, ${q(s)});`)
    if (provider || access) sql.push(`insert into public.show_ticket_private (show_id, user_id, question_state, provider_override, access_method) values (${S[k]}, ${q(U[u])}, 'answered', ${q(provider)}, ${q(access)});`)
  }
  for (const [u, shows] of Object.entries(COSTS)) {
    for (const [k, list] of Object.entries(shows)) for (const [c, amount] of list) {
      sql.push(`insert into public.show_costs (show_id, user_id, category, amount_minor) values (${S[k]}, ${q(U[u])}, ${q(c)}, ${amount});`)
    }
  }
  for (const [u, group, category, amount, note] of FESTIVAL_COSTS) sql.push(`insert into public.festival_costs (series_id, user_id, category, amount_minor, note) values (${G(group)}, ${q(U[u])}, ${q(category)}, ${amount}, ${q(note)});`)
  for (const [u, k, seen] of SEEN) sql.push(`insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) select ${q(U[u])}, s.id, s.lineup_revision from public.shows s where s.id = ${S[k]};
    insert into public.show_attendance_entries (user_id, show_id, entry_id) select ${q(U[u])}, l.show_id, l.id from public.show_lineup l where l.show_id = ${S[k]} and l.billed_name in (${seen.map((a) => q(ARTISTS[a][0])).join(', ')});
    insert into public.attendance_reviews (user_id, show_id, status) values (${q(U[u])}, ${S[k]}, 'confirmed');`)
  for (const [owner, a, show, name, cat, variant, price, source, signed, limited, offset, img] of MERCH) {
    sql.push(`with m as (insert into public.merch_items (artist_name, artist_id, show_id, name, category, variant, purchase_price_minor, purchase_source, is_signed, is_limited_edition, is_custom, condition, purchase_date, user_id)
      values (${q(ARTISTS[a][0])}, ${A(a)}, ${show ? S[show] : 'null'}, ${q(name)}, ${q(cat)}, ${q(variant)}, ${price}, ${q(source)}, ${signed}, ${limited}, ${MERCH_CUSTOM.includes(img)}, ${q(MERCH_CONDITION[img])}, ${q(referenceDate(offset))}, ${q(U[owner])}) returning id)
      insert into public.merch_item_images (merch_item_id, image_url) select id, ${q(art.merch(img))} from m;`)
  }
  // Event Companion (FT-0171 to FT-0174): published timetables, day-of information and a few planned sets, through the real
  // administrator function and the members' own sessions. [kind, artist key or label, stage, start, end]; a time before 06:00
  // is the next morning, and every time is the venue's own. The built-in reminders start unticked for Avery and Jordan.
  const TIMETABLES = {
    u11: [['doors', 'Doors', null, '18:15', null], ['set', 'saltwater', null, '19:00', '19:45'], ['set', 'quiet', null, '20:15', '22:00']],
    u12: [['doors', 'Doors', null, '19:00', null], ['set', 'porch', null, '20:00', '20:40'], ['set', 'sable', null, '21:00', '22:45']],
    c01: [['doors', 'Doors', null, '17:00', null], ['set', 'lowtide', 'Dock Room', '18:00', '18:45'], ['set', 'sable', 'Main Hall', '19:00', '20:00'], ['set', 'orbit', 'Dock Room', '20:00', '21:15'], ['set', 'velvet', 'Main Hall', '21:30', '23:15']],
    c02: [['doors', 'Doors', null, '16:00', null], ['set', 'tin', 'Dock Room', '17:00', '17:50'], ['set', 'cobalt', 'Main Hall', '18:00', '19:00'], ['set', 'coral', 'Dock Room', '18:45', '19:45'],
      ['set', 'glass', 'Main Hall', '20:00', '21:15'], ['set', 'lumen', 'Dock Room', '21:00', '22:30'], ['set', 'mira', 'Main Hall', '22:00', '23:45']],
    c03: [['doors', 'Doors', null, '14:00', null], ['set', 'porch', 'Dock Room', '15:00', '15:45'], ['set', 'radio', 'Main Hall', '16:00', '17:00'], ['set', 'paper', 'Dock Room', '17:00', '18:00'], ['set', 'neon', 'Main Hall', '18:15', '19:30'],
      ['other', 'Dinner break on the terrace', null, '19:30', '20:00'], ['set', 'parallel', 'Dock Room', '20:00', '21:30'], ['set', 'halogen', 'Main Hall', '20:45', '22:00'], ['set', 'ferry', 'Dock Room', '22:00', '23:45'], ['set', 'night', 'Main Hall', '22:30', '00:30']],
    x24: [['doors', 'Doors', null, '21:30', null], ['set', 'velvet', null, '22:00', '23:45']],
    x28: [['doors', 'Doors', null, '17:00', null], ['set', 'orbit', 'Ice Room', '18:00', '19:00'], ['set', 'parallel', 'Main Hall', '19:00', '20:15'], ['set', 'halogen', 'Ice Room', '20:30', '21:45'], ['set', 'kestrel', 'Main Hall', '22:00', '23:45']],
    x29: [['doors', 'Doors', null, '16:00', null], ['set', 'lowtide', 'Ice Room', '17:00', '17:45'], ['set', 'cobalt', 'Main Hall', '18:00', '19:00'], ['set', 'lumen', 'Ice Room', '19:15', '21:00'], ['set', 'ferry', 'Main Hall', '21:15', '23:15'], ['other', 'Closing toast', 'Main Hall', '23:15', '23:30']],
    x10: [['doors', 'Gates open', null, '13:00', null], ['set', 'radio', 'Mesa Stage', '14:00', '15:00'], ['set', 'static', 'Mesa Stage', '16:00', '17:00'], ['set', 'neon', 'Canyon Tent', '17:30', '19:00'], ['set', 'halogen', 'Canyon Tent', '20:00', '21:15'], ['set', 'kestrel', 'Mesa Stage', '22:00', '00:00']],
    u01: [['doors', 'Doors', null, '19:00', null], ['set', 'lowtide', null, '20:00', '20:45'], ['set', 'glass', null, '21:15', '23:00']],
    u09: [['doors', 'Gates open', null, '12:00', null],
      ['set', 'lowtide', 'Harbor Stage', '13:00', '13:45'], ['set', 'juniper', 'Pier Tent', '14:00', '15:00'], ['set', 'coral', 'Harbor Stage', '15:15', '16:30'],
      ['set', 'quiet', 'Pier Tent', '16:00', '17:15'], ['other', 'Golden hour fireworks', 'Harbor Stage', '19:45', '20:00'], ['set', 'aurora', 'Harbor Stage', '20:00', '22:00']],
    u10: [['doors', 'Gates open', null, '12:00', null],
      ['set', 'glass', 'Pier Tent', '14:00', '15:15'], ['set', 'saltwater', 'Harbor Stage', '16:00', '17:30'], ['set', 'static', 'Harbor Stage', '20:30', '22:30']],
  }
  const DAY_OF = {
    u11: 'Doors at 6:15 PM. Seated, and the hall stays closed during the last song.',
    u12: 'Side entrance on Union Yard. The kitchen closes at 9 PM.',
    c01: 'Pick up your wristband at the box office from 4 PM. It is good for all three nights.',
    c02: 'Same wristband. Coat check is on the lower level, next to the Dock Room.',
    c03: 'Early start today: doors at 2 PM. Re-entry until 8 PM.',
    x24: 'Cash bar. The kitchen closes at 11 PM.',
    x28: 'Coat check opens at 5 PM. Re-entry until 9 PM.', x29: 'Same wristband as night one.',
    u01: 'Box office opens at 6:30 PM. Clear bags only; coat check is cash only.',
    u09: 'Enter at the Seaport Boulevard gate. Re-entry until 6 PM with your wristband. Water refills by the Pier Tent.',
    u10: 'Same gate and wristband as Saturday. Last ferry back leaves at 11:15 PM.',
  }
  for (const [key, entries] of Object.entries(TIMETABLES)) {
    const [, , offset, , venue, lineup] = SHOWS.find(([k]) => k === key)
    const items = entries.map(([kind, who, stage, start, end]) => {
      const on = (clock) => at(offset + (clock < '06:00' ? 1 : 0), clock, zoneOf(venue))
      const label = kind === 'set' ? ARTISTS[who][0] : who
      return `jsonb_build_object('kind', ${q(kind)}, 'label', ${q(label)}, 'stage', ${q(stage)}, 'starts_at', ${on(start)}, 'ends_at', ${end ? on(end) : 'null'},
        'entry_id', ${kind === 'set' && lineup.some(([a]) => a === who) ? `(select id from public.show_lineup where show_id = ${S[key]} and billed_name = ${q(label)})` : 'null'})`
    })
    as('avery', `select public.save_show_schedule(${S[key]}, jsonb_build_array(${items.join(', ')}));
      ${DAY_OF[key] ? `select public.save_show_companion(${S[key]}, ${q(DAY_OF[key])}, false);` : ''}`)
  }
  // Festival information and branding (FT-0174, MIG-091), written by the administrator. No dates in the text: the calendar moves on.
  const FESTIVAL_INFO = {
    lights: ['#7c3aed', [
      ['announcement', 'Saturday starts early', 'Doors are at 2 PM on the last day, and the first set is at 3 PM.', null],
      ['map', 'Venue map', 'Main Hall, Dock Room, coat check and the terrace.', 'https://example.com/city-lights/map'],
      ['transport', 'Last trains', 'The last train inbound leaves about half an hour after the final set.', null],
      ['facility', 'Quiet room and first aid', 'Both are on the lower level, past the coat check.', null],
      ['policy', 'Bags and re-entry', 'Small bags only. Re-entry until 8 PM with your wristband.', null]]],
    bloom: ['#2f9e6f', [
      ['announcement', 'Gates open an hour early on Saturday', 'Doors are at 12:00. Bring the wristband you picked up on Friday.', null],
      ['map', 'Festival grounds map', 'Both stages, water refills and the first-aid tent.', 'https://example.com/spring-bloom/map'],
      ['transport', 'Ferry and shuttle', 'The ferry runs every 20 minutes; the last boat back leaves at 11:15 PM on Sunday.', null],
      ['facility', 'Water refills and first aid', 'Refill stations by the Pier Tent. First aid is behind the Harbor Stage.', null],
      ['policy', 'Bags and re-entry', 'Clear bags only. Re-entry until 6 PM with your wristband.', null]]],
    frost: ['#2563eb', [
      ['announcement', 'Night two starts an hour earlier', 'Doors are at 4 PM on the second night.', null],
      ['map', 'Venue map', 'Main Hall, Ice Room and coat check.', 'https://example.com/frost-frequency/map'],
      ['policy', 'Bags', 'Small bags only. Coat check is on the lower level.', null]]],
    moon: ['#b45309', [
      ['transport', 'Shuttle from Hudson station', 'Every 30 minutes until 1 AM.', null],
      ['facility', 'Camping and showers', 'Camping opens Friday at noon.', null],
      ['map', 'Farm map', null, 'https://example.com/harvest-moon/map']]],
    desert: ['#c2410c', []],
  }
  for (const [group, [accent, items]] of Object.entries(FESTIVAL_INFO)) as('avery', [`insert into public.festival_branding (series_id, accent) values (${G(group)}, ${q(accent)});`,
    ...items.map(([kind, title, body, url], order) => `insert into public.festival_info_items (series_id, kind, title, body, url, sort_order) values (${G(group)}, ${q(kind)}, ${q(title)}, ${q(body)}, ${q(url)}, ${order});`)].join('\n'))
  const pick = (key, artist) => `(select i.id from public.show_schedule_items i where i.show_id = ${S[key]} and i.kind = 'set' and i.label = ${q(ARTISTS[artist][0])})`
  const PLANS = {
    jordan: [['c01', 'orbit'], ['c01', 'velvet'], ['c02', 'glass'], ['c02', 'mira'], ['c03', 'halogen'], ['c03', 'night'], ['x28', 'orbit'], ['x28', 'kestrel'], ['u09', 'juniper'], ['u09', 'quiet'], ['u09', 'aurora']],
    avery: [['c01', 'sable'], ['c01', 'velvet'], ['c02', 'lumen'], ['c02', 'mira'], ['c03', 'parallel'], ['c03', 'night'], ['x28', 'parallel'], ['x28', 'kestrel']],
    theo: [['c03', 'halogen'], ['c03', 'night']], lena: [['c03', 'ferry'], ['c03', 'night']], maya: [['u09', 'coral'], ['u09', 'aurora']], omar: [['c01', 'velvet'], ['u09', 'lowtide'], ['u09', 'aurora']], priya: [['u10', 'saltwater'], ['u10', 'static']],
  }
  for (const [u, list] of Object.entries(PLANS)) {
    as(u, list.map(([key, artist]) => `insert into public.companion_set_picks (user_id, item_id) values (${q(U[u])}, ${pick(key, artist)});`).join('\n'))
  }
  // A member's own reminders for the festival (kept on its first day) and one concert.
  for (const [u, key, label, done] of [['jordan', 'c01', 'Charge the power bank', true], ['jordan', 'c01', 'Meet Avery by the coat check', false], ['avery', 'c01', 'Bring the spare earplugs', true], ['avery', 'c01', 'Split the wristband money', false], ['jordan', 'u01', 'Return the borrowed jacket', false]]) {
    sql.push(`insert into public.companion_checklist_items (user_id, show_id, label, done) values (${q(U[u])}, ${S[key]}, ${q(label)}, ${done});`)
  }

  // Guest attendance (FT-0315): a few Going members bring guests, through the member's own function like the app. Counts only.
  // Only on shows months ahead: the function refuses a past show, and the shows near REFERENCE_DAY are past once the real calendar moves on.
  const GUESTS = { jordan: [['u09', 1]], avery: [['u09', 2]], maya: [['u09', 2]], omar: [['u09', 1]], priya: [['u10', 3]] }
  for (const [u, list] of Object.entries(GUESTS)) as(u, list.map(([key, count]) => `select public.set_my_guests(${S[key]}, ${count});`).join('\n'))

  // Favorites (FT-0391, FT-0389), through the member's own functions like the app, after what each of them saw.
  const setOf = (key, artist) => `(select array_agg(e.id order by e.id) from public.show_lineup e where e.show_id = ${S[key]} and (e.artist_id = ${A(artist)}
    or e.b2b_group = (select m.b2b_group from public.show_lineup m where m.show_id = ${S[key]} and m.artist_id = ${A(artist)})))`
  for (const [u, key, artist] of FAVORITE_SETS) as(u, `select public.save_set_of_the_night(${S[key]}, ${setOf(key, artist)});`)

  // Goals (FT-0201) and bucket lists (FT-0140). The day a goal was set or an artist added decides which shows count.
  for (const [u, list] of Object.entries(GOALS)) for (const [kind, target, artist, period, set, celebrated] of list) {
    const year = referenceDate(set).slice(0, 4)
    const [periodKind, from, to] = period === 'year' ? ['year', `${year}-01-01`, `${year}-12-31`] : period ? ['custom', referenceDate(period[0]), referenceDate(period[1])] : ['lifetime', null, null]
    sql.push(`insert into public.member_goals (user_id, kind, target, artist_id, period_kind, period_start, period_end, created_at, celebrated_at)
      values (${q(U[u])}, ${q(kind)}, ${target}, ${artist ? A(artist) : 'null'}, ${q(periodKind)}, ${q(from)}, ${q(to)}, ${at(set)}, ${celebrated === null ? 'null' : at(celebrated)});`)
  }
  for (const [u, list] of Object.entries(BUCKET_LIST)) for (const [a, offset, alerts] of list) {
    sql.push(`insert into public.artist_bucket_list (user_id, artist_id, alerts, created_at) values (${q(U[u])}, ${A(a)}, ${alerts}, ${at(offset)});`)
  }

  // Followed artists (release radar) for most members.
  const follows = { avery: Object.keys(ARTISTS), jordan: ['aurora', 'night', 'kestrel', 'lumen', 'ferry', 'coral', 'neon', 'glass', 'velvet', 'halogen', 'radio', 'orbit', 'cobalt'], priya: ['mira', 'hollow', 'saltwater', 'juniper'], sam: ['static', 'quiet', 'paper', 'tin'], theo: ['night', 'halogen', 'parallel'], lena: ['ferry', 'kestrel', 'parallel'], riley: ['aurora'] }
  for (const [u, list] of Object.entries(follows)) for (const a of list) {
    if (ARTISTS[a][1]) sql.push(`insert into public.user_artists (artist_id, user_id) values (${A(a)}, ${q(U[u])}) on conflict do nothing;`)
  }
  RELEASES.forEach(([a, name, type, offset, tracks], i) => sql.push(`insert into public.releases (artist_id, spotify_id, name, release_type, release_date, total_tracks, artists, image_url)
    values (${A(a)}, ${q(sid(`rel${i}${a}`))}, ${q(name)}, ${q(type)}, ${q(referenceDate(offset))}, ${tracks}, ${j([{ name: ARTISTS[a][0], id: sid(a) }])}, ${q(art.cover(a, name))});`))

  // Top Picks (FT-0389), through the member's own function like the app. A song is a music reference, as the server keeps one.
  for (const [u, { concerts, sets, festivals, artists = [], songs = [], albums = [] }] of Object.entries(HALL_OF_FAME)) {
    songs.forEach(([name, a, release], i) => sql.push(`insert into public.music_references (kind, spotify_id, name, artists, image_url) values ('track', ${q(sid(`song${i}${a}`))}, ${q(name)}, ${q(ARTISTS[a][0])}, ${q(art.cover(a, release))});`))
    const list = (items) => `jsonb_build_array(${items.join(', ')})`
    as(u, `select public.set_my_hall_of_fame(jsonb_build_object(
      'concerts', ${list(concerts.map((key) => `jsonb_build_object('show', ${S[key]})`))},
      'sets', ${list(sets.map(([key, artist]) => `jsonb_build_object('show', ${S[key]}, 'entries', to_jsonb(${setOf(key, artist)}))`))},
      'festivals', ${list(festivals.map(([group, key]) => `jsonb_build_object('series', ${G(group)}, 'show', ${S[key]})`))},
      'artists', ${list(artists.map((a) => `jsonb_build_object('artist', ${A(a)})`))},
      'songs', ${list(songs.map((_, i) => `jsonb_build_object('music', (select id from public.music_references where spotify_id = ${q(sid(`song${i}${songs[i][1]}`))}))`))},
      'albums', ${list(albums.map(([a, name]) => `jsonb_build_object('release', (select id from public.releases where artist_id = ${A(a)} and name = ${q(name)}))`))}), '{}');`)
  }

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

  // Presales (FT-0314): the coming ones a week or more ahead, so none has started within the current week; one cancelled, one long over.
  const PRESALES = [['x32', 'card', 8, '10:00', 'AXS', 'https://www.axs.com/', 'AFTERGLOW'], ['x35', 'general_sale', 9, '10:00', 'Eventbrite', 'https://www.eventbrite.com/', null], ['x34', 'venue', 12, '11:00', 'DICE', 'https://dice.fm/', null],
    ['x30', 'fan_club', 10, '10:00', 'AXS', 'https://www.axs.com/', null, true], ['u01', 'venue', -40, '10:00', 'Ticketmaster', 'https://www.ticketmaster.com/', null]]
  for (const [key, type, offset, time, provider, link, code, cancelled] of PRESALES) {
    const zone = zoneOf(SHOWS.find(([k]) => k === key)[4])
    sql.push(`insert into public.presales (show_id, presale_type, starts_at, time_zone, provider, link, shareable_code, created_by, created_at, cancelled_at)
      values (${S[key]}, ${q(type)}, ${at(offset, time, zone)}, ${q(zone)}, ${q(provider)}, ${q(link)}, ${q(code)}, ${q(U.avery)}, ${at(Math.min(offset, 0) - 6)}, ${cancelled ? at(-2) : 'null'});`)
  }

  // No notifications: in Demo Mode the application answers with an empty Notification Center (app/api/notifications/route.ts).

  // Invitations (no email is ever sent in Demo Mode; token hashes are random-looking constants, not usable links): two open for the
  // whole of the current week, one accepted, one expired and one revoked.
  sql.push(`insert into public.invitations (email, token_hash, created_by, created_at, expires_at, used_at, used_by, revoked_at, note) values
    ('morgan@example.test', repeat('a', 64), ${q(U.avery)}, ${at(-1)}, ${at(13)}, null, null, null, 'Fictional invitation (Demo Mode never sends email)'),
    ('quinn@example.test', repeat('b', 64), ${q(U.avery)}, ${at(-3)}, ${at(11)}, null, null, null, 'From the Solstice crew'),
    ('riley@example.test', repeat('d', 64), ${q(U.avery)}, ${at(-12)}, ${at(-5)}, ${at(-10)}, ${q(U.riley)}, null, 'Met at the merch table'),
    ('late@example.test', repeat('e', 64), ${q(U.avery)}, ${at(-20)}, ${at(-13)}, null, null, null, 'Expired, never opened'),
    ('former@example.test', repeat('c', 64), ${q(U.avery)}, ${at(-30)}, ${at(-23)}, null, null, ${at(-25)}, 'Revoked: duplicate address');`)
  as('avery', `select public.recycle_shows(array[${S[RECYCLED]}], 'Entered twice.');`)
  sql.push(`insert into public.secret_badge_definitions (key, spotify_id, name, description)
    values ('secret_midnight_crew', ${q(sid('night'))}, 'Midnight Crew', 'See Night Bureau live.'),
           ('secret_ferry_regular', ${q(sid('ferry'))}, 'Harbor Nights Regular', 'Catch a Midnight Ferry set.');`)

  // Access Management and corrections (FT-0408), through the real functions: one member who may administer something, and four things members reported,
  // one of them twice. Days as everything else; the values are made up.
  as('avery', `select public.set_admin_permissions(${q(U.theo)}, array['badges.manage', 'artists.manage', 'releases.manage', 'venues.manage', 'groups.manage', 'shows.manage'], array[]::text[]);`)
  sql.push("update private.feature_settings set audience = 'everyone' where feature = 'corrections';")
  const report = (user, kind, record, topic, proposed, note) => as(user, `select public.send_correction(${q(kind)}, ${record}, ${q(topic)}, ${proposed ? j(proposed) : 'null'}, ${q(note)});`)
  report('maya', 'venue', V('echo'), 'alias', { value: 'Foundry Warehouse' }, 'That is what the sign on the street says.')
  report('omar', 'venue', V('echo'), 'alias', { value: 'Foundry Warehouse' }, null)
  report('priya', 'artist', A('aurora'), 'apple_music', { value: 'https://music.apple.com/us/artist/1000000001' }, 'The link goes to somebody with the same name.')
  report('jordan', 'show', S.x32, 'presale', null, 'The presale starts at noon, not at 10.')
  report('riley', 'venue', V('seaport'), 'region', { country: 'US', region: 'Massachusetts' }, null)
  sql.push(`update private.correction_requests q set created_at = ${at(-1)} - (n.place * interval '7 hours') from (select id, row_number() over (order by created_at desc, id) as place from private.correction_requests) n where n.id = q.id;`)
  return sql.join('\n')
}
