// Entirely synthetic shows and flyer sizes for the artwork tests and local captures. No real artists,
// venues, people or amounts.

const act = (artist, position) => ({ artist, position, spotify_id: '', spotify_url: '' })
const acts = (names, position) => names.map((name) => act(name, position))
const show = (id, fields) => ({
  id, title: id, date_time: '2027-01-09T03:00:00Z', time_local: '22:00', venue: 'The Cellar Room', city: 'Allston', show_artists: [], ...fields,
})

const SUPPORT = ['Pallas', 'Marlow Vance', 'Cinder Atlas', 'Juno Reyes', 'Parallax Youth', 'Ember & Oak', 'Glasswing', 'North Annex',
  'Saint Orbit', 'Mirela', 'Tin Harbor', 'Velvet Static', 'Kestrel', 'Oyster Radio', 'Peregrine Sound System', 'Luma', 'Halfmoon Social',
  'Verity Blue', 'Copperline', 'Ansel Park', 'Sodium', 'The Late Ferry', 'Quartzite', 'Nadir', 'Wren Kowalski', 'Bellhop']
const LOCAL = ['Back Bay Collective', 'Charlie Mills', 'Dot Matrix', 'Foxglove', 'Selector Ama', 'Two Rivers', 'Mx. Porter', 'Sunday Tapes']

/** Flyer pixel sizes, keyed by the `synthetic:` poster URLs below. */
export const FLYERS = {
  portrait: [1200, 1800], square: [1400, 1400], landscape: [1920, 1080], lowres: [240, 340], tall: [1080, 1920], banner: [2400, 800],
}
const flyer = (kind) => `synthetic:${kind}`

export const SHOWS = [
  show('typical', {
    title: 'Night Orchard: Afterbloom Tour', date_time: '2026-12-19T02:00:00Z', time_local: '21:00', venue: 'The Foundry Hall', city: 'Boston', poster_url: flyer('portrait'),
    show_artists: [act('Night Orchard', 'Headliner'), act('Marlow Vance', 'Support'), act('Pallas', 'Support'), act('Low Tide Club', 'Local')],
  }),
  show('short', { title: 'KOI', venue: 'Pier 9', city: 'Boston', poster_url: flyer('square'), show_artists: [act('KOI', 'Headliner')] }),
  show('triple', {
    title: 'Subterra Presents: Triple Bill', date_time: '2027-02-06T03:00:00Z', venue: 'Warehouse Eleven', city: 'Somerville', poster_url: flyer('square'),
    show_artists: [...acts(['VELA', 'Kaito Ruin', 'Ottoline'], 'Headliner'), act('Brass Weather', 'Support'), act('DJ Halcyon', 'Local')],
  }),
  show('festival', {
    title: 'Harbor Sound Festival: Night 2', date_time: '2027-06-12T20:00:00Z', time_local: '16:00',
    venue: 'The Grand Metropolitan Pavilion at Union Wharf', city: 'Boston', poster_url: flyer('landscape'),
    show_artists: [...acts(['Solar Cartography', 'Marguerite Ashgrove', 'DRIFTHOUSE', 'The Amaranth Frequency'], 'Headliner'), ...acts(SUPPORT, 'Support'), ...acts(LOCAL, 'Local')],
  }),
  show('long', {
    title: 'The Extraordinarily Long Farewell Celebration of Everything We Loved About Supercalifragilisticwarehouse',
    date_time: '2027-03-27T01:30:00Z', time_local: '21:30', poster_url: flyer('lowres'),
    venue: 'The Honorable Josephine Whitcombe Memorial Performing Arts Center and Riverside Amphitheatre', city: 'North Cambridgeport-on-the-Charles',
    show_artists: [act('Maximiliano Featherstonehaugh and the Interplanetary Brass Ensemble', 'Headliner'),
      act('An Opening Act With A Remarkably Long Name Indeed That Keeps Going Well Past Any Sensible Limit', 'Support'),
      act('Antidisestablishmentarianismophonicsoundsystem', 'Local')],
  }),
  show('crowded', {
    title: 'Twelve Headliner Marathon', poster_url: flyer('tall'),
    show_artists: [...acts(SUPPORT.slice(0, 12).map((name) => `${name} Ensemble`), 'Headliner'), ...acts(LOCAL.concat(SUPPORT.slice(12)), 'Support'),
      // No name here is part of another, so the tests can tell exactly which names were drawn.
      ...Array.from({ length: 8 }, (_, i) => act(`Late Set ${i + 1}`, 'Local'))],
  }),
  show('huge', {
    title: 'All Night Weekender', poster_url: flyer('portrait'),
    show_artists: [...acts(['Solar Cartography', 'Drifthouse'], 'Headliner'),
      ...Array.from({ length: 150 }, (_, i) => act(`Support Act Number ${i + 1}`, 'Support')),
      ...Array.from({ length: 40 }, (_, i) => act(`Resident ${i + 1}`, 'Local'))],
  }),
  show('noart', {
    title: 'Basement Frequencies',
    show_artists: [act('Cinder Atlas', 'Headliner'), act('Saint Orbit', 'Support'), act('Dot Matrix', 'Local'), act('Selector Ama', 'Local')],
  }),
  show('accents', {
    title: 'Été Électrique', venue: 'Åsgård Hall', city: 'Montréal', poster_url: flyer('banner'),
    show_artists: [...acts(['ÉLÉONORE', 'Ångström Ça Va', '東京シンドローム'], 'Headliner'), act('Çedille', 'Support')],
  }),
  show('minimal', { title: 'New Year warm-up', date_time: '2026-12-30T05:00:00Z', time_local: '', venue: 'TBA', city: '' }),
  show('supportonly', { title: 'Open Decks Night', show_artists: [...acts(SUPPORT.slice(0, 5), 'Support'), ...acts(LOCAL.slice(0, 3), 'Local')] }),
  show('past', {
    title: 'Marguerite Ashgrove: Glass Rooms', date_time: '2024-11-15T01:00:00Z', time_local: '20:00', venue: 'Orpheum Annex', city: 'Boston', poster_url: flyer('portrait'),
    show_artists: [act('Marguerite Ashgrove', 'Headliner'), act('Luma', 'Support')],
  }),
]
