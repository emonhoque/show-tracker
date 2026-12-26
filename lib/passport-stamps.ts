// The look of a Passport stamp (FT-0382). Every venue record carries the number of one of these designs (venues.stamp_design): given by the
// database when the venue is added, and changed only by an administrator. So a venue's stamp is the same for every member, on every device,
// and a renamed venue keeps it. What a design draws is in components/passport/designs; here is only what a page needs to place it. Pure: no DOM.

/** The designs are drawn on a larger square than a stamp has on a page; this brings them to it. */
export const STAMP_SCALE = 0.87

export interface StampDesign {
  id: number
  title: string
  /** Dark enough for 4.5:1 on the booklet's light and dark paper even where the impression is worn. */
  ink: string
  /** Degrees. */
  rotation: number
  /** Left, top, right and bottom around the centre, in page units (a page is 350 units wide, about one CSS pixel each on a phone). */
  box: readonly [number, number, number, number]
}

type Row = readonly [id: number, title: string, ink: string, rotation: number, box: readonly [number, number, number, number]]
// The numbers are those of the owner's design sheets and are stored with the venues: never reuse or renumber one. The database holds the same
// list (private.stamp_designs); a new design needs a row here, its drawing, and a migration.
const ROWS: readonly Row[] = [
  [3, 'Block', '#0c3f27', -4, [-79, -54, 79, 54]],
  [5, 'Ticket', '#24222a', -5, [-82, -50, 82, 50]],
  [8, 'Octagon', '#1a2a70', 5, [-78, -78, 78, 78]],
  [9, 'Arch', '#4c1e6e', -5, [-66, -80, 66, 80]],
  [12, 'Scallop', '#8a1454', -6, [-87, -86, 87, 86]],
  [14, 'Starburst seal', '#7a3208', -5, [-91, -91, 91, 91]],
  [16, 'Capsule', '#1a2a70', -4, [-56, -95, 56, 95]],
  [18, 'Banner', '#4c1e6e', 5, [-100, -78, 100, 78]],
  [19, 'Ticket plaque', '#8a1454', -3, [-88, -60, 88, 60]],
  [21, 'Vinyl record', '#24222a', -8, [-92, -92, 92, 92]],
  [22, 'Cassette', '#740e20', 5, [-89, -58, 89, 58]],
  [24, 'Headphones', '#4c1e6e', 4, [-86, -82.5, 86, 92]],
  [26, 'Piano keys', '#24222a', 5, [-86, -66, 86, 66]],
  [28, 'Equalizer', '#063b49', 4, [-88, -88, 88, 88]],
  [30, 'Speaker stack', '#4c1e6e', 3, [-59, -93, 59, 93]],
  [31, 'Mountains', '#7a3208', -5, [-90, -90, 90, 90]],
  [32, 'Bridge', '#1a2a70', 4, [-98, -70, 98, 70]],
  [34, 'Harbor porthole', '#063b49', 5, [-92, -92, 92, 92]],
  [37, 'Globe', '#4c1e6e', -5, [-96, -90, 96, 90]],
  [39, 'Festival tent', '#4c4a0c', -3, [-92, -92, 92, 92]],
  [40, 'Sunset palms', '#8a1454', 5, [-75, -88, 75, 88]],
  [42, 'Postage stamp', '#1a2a70', 4, [-71, -89, 71, 89]],
  [43, 'Luggage tag', '#7a3208', -6, [-101, -46, 94, 46]],
  [44, 'Wristband', '#0c3f27', -9, [-99, -27, 99, 27]],
  [45, 'Stage pass', '#4c1e6e', 4, [-58, -94, 58, 94]],
  [46, 'Calendar page', '#740e20', -4, [-74, -94, 74, 88]],
  [48, 'Wax seal', '#8a1454', -5, [-88.5, -92, 90.5, 87.5]],
  [49, 'Show Tracker tally', '#063b49', 4, [-75, -88, 75, 88]],
  [50, 'Disco ball', '#1a2a70', -4, [-90, -90, 90, 90]],
  [52, 'Flower', '#8a1454', -5, [-95, -95, 95, 95]],
  [57, 'Slant', '#063b49', 0, [-97, -56, 97, 56]],
  [58, 'Hotel key fob', '#7a3208', 5, [-56, -95, 56, 95]],
  [61, 'Turntable', '#24222a', -4, [-92, -75, 92, 75]],
  [64, 'Mixer faders', '#4c1e6e', 4, [-83, -83, 83, 83]],
  [66, 'Compact disc', '#1a2a70', 6, [-92, -92, 92, 92]],
  [68, 'Sheet music', '#24222a', 3, [-85, -75, 85, 75]],
  [71, 'Spotlights', '#4c1e6e', -3, [-84, -84, 84, 84]],
  [72, 'Crowd', '#24222a', 4, [-92, -92, 92, 92]],
  [74, 'Neon arrow', '#8a1454', 5, [-101.5, -82, 88, 54]],
  [76, 'Bottle cap', '#7a3208', 6, [-92, -92, 92, 91]],
  [78, 'Playing card', '#24222a', 5, [-65, -93, 65, 93]],
  [79, 'Poker chip', '#1a2a70', -6, [-92, -92, 92, 92]],
  [81, 'Subway roundel', '#1a2a70', -3, [-101, -74.5, 101, 74.5]],
  [83, 'License plate', '#24222a', -4, [-94, -53, 94, 53]],
  [85, 'Desert cactus', '#4c4a0c', -4, [-92, -86, 92, 86]],
  [90, 'Compass', '#1a2a70', 5, [-92, -92, 92, 92]],
  [91, 'Checkerboard', '#24222a', -4, [-92, -66, 92, 66]],
  [94, 'Film strip', '#4c1e6e', 5, [-98, -54, 98, 54]],
  [95, 'Set list', '#4c4a0c', -5, [-66, -92.5, 66, 88]],
  [96, 'Barcode', '#24222a', 3, [-86, -62, 86, 62]],
  [97, 'Target', '#740e20', 6, [-96, -92, 96, 92]],
  [99, 'Sunburst', '#7a3208', 5, [-100, -92, 100, 92]],
  [101, 'Synthesizer', '#4c1e6e', -5, [-94, -60, 94, 60]],
  [102, 'Drum pads', '#740e20', 5, [-77, -90, 77, 90]],
  [104, 'Jukebox', '#8a1454', 2, [-68, -92, 68, 90]],
  [112, 'Laser fan', '#4c1e6e', -6, [-82, -84, 82, 84]],
  [115, 'Patch cable', '#063b49', 5, [-90, -72, 90, 72]],
  [116, 'Volume knob', '#1a2a70', -2, [-89.5, -80, 89.5, 74.5]],
  [119, 'Guitar amp', '#7a3208', 4, [-84, -90, 84, 85]],
  [120, 'Stompbox', '#0c3f27', -4, [-64, -94, 64, 94]],
  [121, 'Glow sticks', '#0c3f27', -3, [-93.5, -81.5, 93.5, 81.5]],
  [122, 'Bead bracelet', '#8a1454', 4, [-86.5, -86.5, 86.5, 86.5]],
  [123, 'Rave totem', '#4c1e6e', -4, [-80, -104, 80, 92]],
  [125, 'Sunglasses', '#24222a', -6, [-86, -86, 86, 86]],
  [128, 'Water bottle', '#1a2a70', 5, [-48, -90, 48, 92]],
  [129, 'Neon grid sunset', '#8a1454', -2, [-86, -86, 86, 86]],
  [130, 'LED ticker', '#24222a', -4, [-93, -52, 93, 52]],
  [131, 'Boarding pass', '#1a2a70', -4, [-93.5, -51.5, 93.5, 51.5]],
  [132, 'Passport cover', '#740e20', -2, [-64, -90, 64, 90]],
  [133, 'Arrival', '#0c3f27', 5, [-88, -63.5, 88, 61]],
  [134, 'Departure', '#4c1e6e', -6, [-86, -60, 91.5, 60]],
  [137, 'Plane window', '#063b49', 3, [-69, -94, 69, 94]],
  [138, 'Departures board', '#24222a', -6, [-90, -72, 90, 72]],
  [139, 'Punched ticket', '#4c4a0c', 6, [-79.5, -53.5, 79.5, 53.5]],
  [153, 'Amphitheatre', '#7a3208', 3, [-94, -93.5, 94, 78]],
  [160, 'Clock tower', '#1a2a70', -3, [-64, -93.5, 64, 90]],
  [161, 'Big wave', '#063b49', -2, [-86, -86, 86, 86]],
  [164, 'Palm island', '#0c3f27', 4, [-94, -74, 94, 74]],
  [168, 'Rainbow', '#4c1e6e', -3, [-93.5, -81, 93.5, 68.5]],
  [169, 'Thunderstorm', '#1a2a70', -5, [-80, -84, 80, 84]],
  [185, 'Donut', '#8a1454', -5, [-88, -88.5, 89, 90]],
  [192, 'Dartboard', '#0c3f27', -3, [-92, -92, 92, 92]],
  [196, 'Domino', '#24222a', 5, [-93, -46, 93, 46]],
  [208, 'Award rosette', '#740e20', -3, [-78, -94, 78, 100]],
  [209, 'Crossed drumsticks', '#24222a', -6, [-86, -86, 86, 86]],
  [210, 'Crystal', '#4c1e6e', 5, [-60, -95.5, 60, 96]],
  [218, 'Two circles', '#4c1e6e', -4, [-96, -60, 96, 60]],
  [221, 'Giant day', '#740e20', -4, [-88, -68.5, 89, 90.5]],
  [222, 'Side strip', '#063b49', 4, [-87, -72, 87, 72]],
  [224, 'Year block', '#1a2a70', -3, [-86, -78, 86, 80.5]],
  [225, 'Big month', '#0c3f27', 4, [-91, -77, 91, 77]],
  [226, 'Type ring', '#7a3208', 0, [-92, -92, 92, 92]],
  [227, 'Newspaper', '#24222a', -3, [-81, -91, 81, 91]],
  [228, 'Index card', '#1a2a70', 3, [-93.5, -60.5, 93.5, 60.5]],
  [229, 'Bold underline', '#8a1454', -6, [-92, -62.5, 94, 73.5]],
  [230, 'Rubber date stamp', '#740e20', 5, [-91.5, -52, 91.5, 65]],
  [237, 'Spiral', '#4c1e6e', -3, [-89.5, -92.5, 89.5, 84.5]],
  [239, 'Contour lines', '#4c4a0c', 6, [-88, -88, 88, 88]],
  [241, 'Instant photo', '#24222a', -6, [-71.5, -89.5, 71.5, 89.5]],
  [242, 'Photo strip', '#4c1e6e', 3, [-81, -92, 93, 92]],
  [243, 'Film camera', '#24222a', 3, [-94, -64, 94, 74]],
  [250, 'Coat check', '#4c4a0c', 5, [-66, -92, 66, 92]],
]
const scaled = (value: number) => Math.round(value * STAMP_SCALE * 10) / 10
export const STAMP_DESIGNS: readonly StampDesign[] = ROWS.map(([id, title, ink, rotation, [left, top, right, bottom]]) => (
  { id, title, ink, rotation, box: [scaled(left), scaled(top), scaled(right), scaled(bottom)] }))
const BY_ID = new Map(STAMP_DESIGNS.map((design) => [design.id, design]))

/** The design with this number, or undefined for one this version does not know. */
export const stampDesign = (id: number | null | undefined): StampDesign | undefined => (id == null ? undefined : BY_ID.get(id))

export interface StampSpec {
  /** The number of its design; always one of STAMP_DESIGNS. */
  design: number
  /** Degrees. */
  rotation: number
  /** Seeds the wear of the ink. */
  seed: number
  /** A nudge from the exact place on the page, in page units. */
  dx: number
  dy: number
}

/** A 32-bit hash that is the same in every browser and on the server. */
export function stableHash(text: string, salt = 0): number {
  let h = 2166136261 ^ salt
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) }
  h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; h = Math.imul(h, 3266489917); h ^= h >>> 16
  return h >>> 0
}

/** Changing this moves and wears every stamp of every member differently. */
const SALT = 158240

/**
 * How the stamp of a venue looks. `key` is the venue's permanent identity key. A venue without a stored design (a show whose venue is only
 * written text) gets one from its key, the first from there onward that `taken` does not hold.
 */
export function stampSpec(key: string, design: number | null | undefined, taken: ReadonlySet<number> = new Set()): StampSpec {
  const h = (n: number) => stableHash(key, SALT + n * 7919)
  let found = stampDesign(design)
  if (!found) {
    const start = h(1) % STAMP_DESIGNS.length
    const order = [...STAMP_DESIGNS.slice(start), ...STAMP_DESIGNS.slice(0, start)]
    found = order.find(({ id }) => !taken.has(id)) ?? order[0]
  }
  return { design: found.id, rotation: found.rotation, seed: h(6), dx: ((h(7) % 9) - 4) / 2, dy: ((h(8) % 9) - 4) / 2 }
}

/** The looks of a whole book's stamps. Stored designs come first, so a written venue never takes the design of a venue record. */
export function stampSpecs(venues: readonly { key: string; design?: number | null }[]): Map<string, StampSpec> {
  const specs = new Map<string, StampSpec>()
  const stored = venues.filter((venue) => stampDesign(venue.design)), written = venues.filter((venue) => !stampDesign(venue.design))
  const taken = new Set<number>()
  for (const venue of [...stored, ...written]) {
    const spec = stampSpec(venue.key, venue.design, taken)
    taken.add(spec.design)
    specs.set(venue.key, spec)
  }
  return specs
}

/** A venue with its stored design, for choosing one. */
export interface StampVenue { id: string; name: string; city: string; country?: string | null; stamp_design: number }
