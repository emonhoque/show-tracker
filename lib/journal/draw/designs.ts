import { FORMAT, PAGE, wordsIn, type CardFacts, type CardLayout, type DecoPiece, type MarkPiece, type Palette, type PhotoPiece, type Piece, type Run, type StampPiece, type TextPiece } from '../document'
import { billOf, dayWords, othersOf, placeOf } from '../facts'
import { stampDesign } from '@/lib/passport-stamps'
import { box, circle, lift, rnd, shade, type Pen } from './canvas'
import { mix } from './color'
import { grooves, MARKS } from './marks'
import { lay } from './paper'
import { joinRuns, lookOfRun, type Colors } from './type'

// The designs. Each is an idea of its own and has its own colour sets [paper, ink, accent, soft]. A design places photos and words; printed
// words come only from the show. A place for the member's own words says what it is for and stays out of the picture until it is used.

export type Mood = 'clean' | 'print' | 'keep'
export const MOODS: readonly { id: Mood; name: string }[] = [{ id: 'clean', name: 'Clean' }, { id: 'print', name: 'Print' }, { id: 'keep', name: 'Scrapbook' }]

export interface Design {
  id: string
  name: string
  mood: Mood
  paper: string
  palettes: readonly Palette[]
  /** How many photos it has places for. */
  photos: number
  make: (facts: CardFacts) => Piece[]
  /** What is printed on the paper before any piece. */
  ground?: (x: Pen, col: Colors) => void
  /** Made for writing: it has room for many words. */
  forWords?: true
}

const { w: W, h: H, margin: M } = PAGE
type Box = readonly [left: number, top: number, w: number, h: number]
export const newId = () => crypto.randomUUID().slice(0, 13)
const placed = ([left, top, w, h]: Box) => ({ id: newId(), x: left + w / 2, y: top + h / 2, w, h, rot: 0 })

const photo = (slot: string, at: Box, more: Partial<PhotoPiece> = {}): PhotoPiece => ({ ...placed(at), kind: 'photo', slot, photo: null, zoom: 1, px: 0.5, py: 0.5, ...more })
type TextLook = Partial<TextPiece> & { bold?: true; italic?: true }
function text(slot: string, words: string, at: Box, max: number, { bold, italic, ...more }: TextLook = {}): TextPiece {
  const run: Run = { t: words, ...(bold && { b: true }), ...(italic && { i: true }) }
  return { ...placed(at), kind: 'text', slot, runs: [run], font: 'clean', fit: 'shrink', max, ...more }
}
/** A place for the member's own words. */
const ask = (slot: string, hint: string, at: Box, max: number, more: TextLook = {}) => text(slot, '', at, max, { hint, ...more })
const deco = (name: string, at: Box, more: Partial<DecoPiece> = {}): DecoPiece => ({ ...placed(at), kind: 'deco', name, ...more })
const middle = (cx: number, cy: number, w: number, h: number) => placed([cx - w / 2, cy - h / 2, w, h])
export function markAt(name: string, cx: number, cy: number, w: number, more: Partial<MarkPiece> = {}): MarkPiece {
  const { w: own, h, color } = MARKS[name]
  return { ...middle(cx, cy, w, (w * h) / own), kind: 'mark', name, ...(color && { color }), ...more }
}
export const stampAt = ({ stamp }: Pick<CardFacts, 'stamp'>, cx: number, cy: number, size: number, more: Partial<StampPiece> = {}): StampPiece =>
  ({ ...middle(cx, cy, size, size), kind: 'stamp', rot: stampDesign(stamp)?.rotation ?? 0, ...more })

const PRINT = '#161616', BLUE_INK = '#1f2f6b', MARKER = '#17161a'
const upper = (words: string) => words.toLocaleUpperCase('en-US')
const placeLines = ({ venue, city }: CardFacts) => [venue, city].filter(Boolean).join('\n')
/** Specks of toner of a photocopied sheet. */
function toner(x: Pen) {
  const r = rnd(31)
  x.save()
  x.fillStyle = PRINT
  for (let i = 0; i < 420; i++) { x.globalAlpha = 0.1 + r() * 0.4; circle(x, r() * W, r() * H, 0.5 + r() ** 6 * 5); x.fill() }
  x.globalAlpha = 0.08
  for (let i = 0; i < 6; i++) x.fillRect(0, r() * H, W, 1 + r() * 5)
  x.restore()
}

export const DESIGNS: readonly Design[] = [
  // ---- Clean: flat grounds, much space, type of today
  {
    id: 'gallery', mood: 'clean', name: 'Gallery', paper: 'plain', photos: 1,
    palettes: [['#f7f6f2', '#121212', '#e8452c', '#d9d6cd'], ['#0f1012', '#f4f3ef', '#ff6a3d', '#2a2c30'], ['#dfe7f5', '#14204a', '#2f55e0', '#bccbe8'], ['#f6d9dd', '#3a0f22', '#d3285e', '#e9b7bf']],
    make: (facts) => {
      const day = dayWords(facts.day)
      return [
        photo('p1', [300, 0, 780, 850]),
        text('date', `${day.abbreviation}\n${day.date}\n${day.year}`, [56, 52, 226, 300], 82, { font: 'wide', lh: 1.08, color: 'accent' }),
        text('name', facts.showName, [56, 894, W - 112, 262], 236, { font: 'wide', va: 't', lh: 0.98 }),
        text('venue', placeLines(facts), [56, 1196, 480, 104], 38, { bold: true, va: 'b' }),
        ask('words', 'A few words', [560, 1176, W - 56 - 560, 124], 38, { min: 26, va: 'b', align: 'right' }),
      ]
    },
  },
  {
    id: 'cover', mood: 'clean', name: 'Cover', paper: 'plain', photos: 1,
    palettes: [['#121110', '#ffffff', '#e8c56a', '#2c2926'], ['#121110', '#ffe34d', '#ffe34d', '#2c2926'], ['#121110', '#ffb3cf', '#ffb3cf', '#2c2926'], ['#121110', '#bdf5dc', '#bdf5dc', '#2c2926']],
    make: (facts) => [
      photo('p1', [0, 0, W, H]), deco('shade', [0, 0, W, H]),
      text('name', facts.showName, [44, 34, W - 88, 470], 360, { font: 'display', align: 'center', lh: 0.84 }),
      ask('caption', 'A line about the night', [110, 940, W - 220, 190], 68, { font: 'display', italic: true, align: 'center', va: 'b', min: 34 }),
      text('venue', `${dayWords(facts.day).long}\n${placeOf(facts)}`, [M, 1176, W - 2 * M, 112], 38, { bold: true, align: 'center', va: 'b' }),
    ],
  },
  {
    id: 'glow', mood: 'clean', name: 'Glow', paper: 'fade', photos: 0,
    palettes: [['#ffd3a8', '#1c0d12', '#ff5a5f', '#b58cff'], ['#0d0b1e', '#ffffff', '#5b2bff', '#0b7fa8'], ['#d8f5e3', '#06251d', '#35d39a', '#8fb8ff'], ['#ffe9f1', '#3a0524', '#ff7ab8', '#ffc65c']],
    make: (facts) => [
      text('date', dayWords(facts.day).full, [72, 74, W - 144, 56], 42, { bold: true }),
      text('name', facts.showName, [72, 178, W - 144, 640], 300, { font: 'wide', fit: 'block', va: 't' }),
      ask('words', 'A few words', [72, 860, W - 144, 170], 54, { min: 30, va: 'b' }),
      text('artists', billOf(othersOf(facts), 7).join('\n'), [72, 1064, 460, 220], 44, { bold: true, va: 'b', lh: 1.18 }),
      text('venue', placeLines(facts), [560, 1144, W - 72 - 560, 140], 44, { bold: true, va: 'b', align: 'right', lh: 1.18 }),
    ],
  },
  {
    id: 'tiles', mood: 'clean', name: 'Tiles', paper: 'plain', photos: 4,
    palettes: [['#f4f1ea', '#15151a', '#ff5a36', '#f7c948'], ['#10131a', '#f4f1ea', '#6c7bff', '#3ddc97'], ['#fdeef2', '#31102a', '#ff4f8b', '#9ad7ff'], ['#e9efe4', '#12302a', '#1f8a5b', '#ffb84d']],
    make: (facts) => {
      const day = dayWords(facts.day)
      return [
        photo('p1', [24, 24, 680, 630], { shape: 'rounded' }),
        deco('tile', [724, 24, 332, 305], { color: 'accent' }),
        text('date', `${day.date} ${day.abbreviation}`, [752, 44, 276, 265], 190, { font: 'wide', color: 'on', va: 'm', fit: 'block' }),
        photo('p2', [724, 349, 332, 305], { shape: 'rounded' }),
        deco('tile', [24, 674, W - 48, 330], { color: 'ink' }),
        text('name', facts.showName, [62, 700, W - 124, 200], 176, { font: 'wide', va: 'm', color: 'paper', lh: 0.98 }),
        text('venue', placeOf(facts), [64, 926, W - 128, 50], 38, { bold: true, color: 'paper' }),
        photo('p3', [24, 1024, 510, 302], { shape: 'rounded' }),
        deco('tile', [554, 1024, 240, 302], { color: '#f4efe3' }),
        stampAt(facts, 674, 1175, 212),
        photo('p4', [814, 1024, 242, 302], { shape: 'rounded' }),
      ]
    },
  },
  {
    id: 'letters', mood: 'clean', name: 'Letters', paper: 'plain', photos: 1,
    palettes: [['#ffffff', '#101010', '#e2331f', '#dddddd'], ['#0c0c0e', '#ffffff', '#ffce3a', '#2a2a2e'], ['#ffe14d', '#17130a', '#17130a', '#ecc931'], ['#e4dcff', '#24104f', '#6a2ff0', '#cabdf5']],
    make: (facts) => [
      photo('p1', [48, 48, W - 96, 1010], { mask: 'name' }),
      text('name', facts.showName, [48, 48, W - 96, 1010], 620, { font: 'anton', caps: true, fit: 'block', va: 'm', cut: true }),
      deco('rule', [48, 1106, W - 96, 8], { color: 'ink' }),
      text('date', dayWords(facts.day).long, [48, 1140, 470, 160], 46, { bold: true }),
      text('venue', placeLines(facts), [540, 1140, W - 48 - 540, 160], 46, { bold: true, align: 'right' }),
      ask('caption', 'A line about the night', [48, 1210, 470, 96], 38, { min: 26, va: 'b' }),
    ],
  },
  {
    id: 'desk', mood: 'clean', name: 'Keepsakes', paper: 'plain', photos: 0,
    palettes: [['#f3c9d1', '#2a0d18', '#d92f55', '#e5aeb9'], ['#cfe0ea', '#0e2433', '#1f6fd0', '#b2cad8'], ['#f5d565', '#241a05', '#d8432b', '#e2bf46'], ['#20302b', '#f3efe2', '#f08a3c', '#33463f']],
    make: (facts) => [
      text('name', facts.showName, [64, 50, W - 128, 230], 176, { font: 'wide', va: 'm', lh: 0.98 }),
      markAt('ticket', 338, 450, 556, { color: '#f6efe0' }), markAt('pass', 852, 500, 300, { color: 'accent' }), markAt('scrap', 230, 806, 330),
      stampAt(facts, 562, 766, 262, { ground: 'always', rot: 0 }),
      markAt('tag', 792, 852, 150, { color: '#f2b33d' }), markAt('plugs', 958, 872, 170), markAt('plectrum', 496, 1006, 104),
      markAt('tyvek', 800, 1046, 436), markAt('band', W / 2, 1164, 956, { color: 'ink' }),
      text('venue', `${dayWords(facts.day).long}   ·   ${placeOf(facts)}`, [64, 1252, W - 128, 48], 36, { bold: true, align: 'center', va: 'm' }),
    ],
  },
  // ---- Print: ink on paper
  {
    id: 'overprint', mood: 'print', name: 'Two inks', paper: 'cotton', photos: 1,
    palettes: [['#f1e9d6', '#1a1a1a', '#ef4a23', '#d9cdb2'], ['#f3efe6', '#1b2fa8', '#ff5a43', '#d6d2c8'], ['#ffd23a', '#15130f', '#d9266f', '#e3b521'], ['#e8f0e4', '#0f3b33', '#f0679a', '#c8d6c4']],
    make: (facts) => [
      photo('p1', [40, 40, 1000, 860], { look: 'duo', inkOf: 'accent', tint: 'paper', blend: 'multiply' }),
      text('name', facts.showName, [56, 640, W - 112, 540], 300, { font: 'anton', caps: true, fit: 'block', blend: 'multiply' }),
      text('date', dayWords(facts.day).full, [56, 1232, 470, 70], 42, { font: 'narrow', va: 'm' }),
      text('venue', placeOf(facts), [540, 1232, W - 56 - 540, 70], 42, { font: 'narrow', align: 'right', va: 'm' }),
    ],
    ground: (x, col) => box(x, col('ink'), 56, 1212, W - 112, 7),
  },
  {
    id: 'flyer', mood: 'print', name: 'Flyer', paper: 'cotton', photos: 1,
    palettes: [['#f2efe6', PRINT, PRINT, '#d8d3c6'], ['#f7e04b', PRINT, PRINT, '#dcc53a'], ['#ff9ec4', PRINT, PRINT, '#ec86af'], ['#9be3c0', PRINT, PRINT, '#80cda8']],
    make: (facts) => [
      photo('p1', [96, 270, 888, 690], { look: 'copy', shape: 'torn', rot: -2 }),
      deco('block', [50, 56, 980, 244], { color: 'ink', flat: true, rot: 1.2 }),
      text('name', facts.showName, [78, 74, 924, 208], 190, { font: 'narrow', caps: true, color: 'paper', va: 'm', align: 'center', rot: 1.2 }),
      deco('strip', [56, 990, 620, 100], { rot: -1.4 }),
      text('date', dayWords(facts.day).full, [86, 1008, 560, 64], 44, { font: 'typed', bold: true, color: PRINT, va: 'm', rot: -1.4 }),
      deco('strip', [290, 1090, 740, 100], { rot: 0.8 }),
      text('venue', placeOf(facts), [322, 1108, 676, 64], 44, { font: 'typed', bold: true, color: PRINT, va: 'm', rot: 0.8 }),
      text('artists', billOf(facts.artists, 6).join('  /  '), [M, 1212, W - 2 * M, 92], 40, { font: 'typed', va: 'm' }),
      markAt('masking', 170, 282, 190, { rot: -38 }), markAt('masking', 920, 950, 190, { rot: -34 }),
    ],
    ground: toner,
  },
  {
    id: 'label', mood: 'print', name: 'Record', paper: 'cotton', photos: 1,
    palettes: [['#2445cf', '#f6f3ea', '#ffd24a', '#1a34a6'], ['#e9e4d8', PRINT, '#d8432b', '#cfc8b8'], ['#c9d6c5', '#14302a', '#d2491f', '#a9bca3'], ['#f1b8c6', '#3b1022', '#7a1f4a', '#dc9fae']],
    make: (facts) => [
      photo('p1', [148, 250, 784, 392], { shape: 'dome' }),
      deco('hole', [531, 666, 18, 18], { color: '#0d0d0e' }),
      text('name', facts.showName, [236, 706, 608, 190], 120, { font: 'wide', align: 'center', va: 'm', color: 'on' }),
      text('artists', billOf(othersOf(facts), 3).join('\n'), [350, 906, 380, 86], 34, { bold: true, align: 'center', color: 'on', va: 'm', lh: 1.15 }),
      text('venue', [facts.venue, facts.city, dayWords(facts.day).long].filter(Boolean).join('  ·  '), [100, 235, 880, 880], 34, { font: 'mono', caps: true, color: 'on', arc: { r: 408, flip: true, span: 2.5 } }),
    ],
    ground: (x, col) => {
      const cx = 540, cy = 675, r = 456
      lift(x, 40, 18, '#00000066', () => { circle(x, cx, cy, 640); x.fillStyle = '#0f0f10'; x.fill() })
      grooves(x, cx, cy, 470, 632, 3.1)
      circle(x, cx, cy, r)
      x.fillStyle = col('accent')
      x.fill()
      x.save()
      x.clip()
      x.translate(80, 210)
      lay(x, 'cotton', 0.6, 920, 930)
      x.restore()
      for (const [radius, color, width] of [[449, '#00000026', 2], [r, '#00000080', 3]] as const) { circle(x, cx, cy, radius); x.strokeStyle = color; x.lineWidth = width; x.stroke() }
    },
  },
  {
    id: 'story', mood: 'print', name: 'Story', paper: 'plain', photos: 1, forWords: true,
    palettes: [['#f8f5ee', '#171412', '#b3231b', '#dcd5c7'], ['#121110', '#f5f2ec', '#e8c56a', '#2c2926'], ['#dfe6ea', '#10212c', '#1c5fa8', '#bccad3'], ['#eadfe1', '#2b1220', '#a3264f', '#cfbcc2']],
    make: (facts) => [
      photo('p1', [0, 0, W, 560]),
      text('name', facts.showName, [M, 590, W - 2 * M, 216], 206, { font: 'display', va: 'm', lh: 0.88 }),
      ask('words', 'Write about the night. It finds its size.', [M, 858, 580, 436], 48, { font: 'book', drop: true, min: 25, lh: 1.32 }),
      stampAt(facts, 354, 1118, 300, { unless: 'words', ground: 'dark' }),
      text('date', dayWords(facts.day).long, [700, 858, 316, 50], 38, { bold: true, color: 'accent' }),
      text('venue', placeLines(facts), [700, 912, 316, 100], 36, { min: 24 }),
      text('artists', billOf(facts.artists, 6).join('\n'), [700, 1046, 316, 248], 36, { bold: true, va: 'b', lh: 1.25, min: 24 }),
    ],
    ground: (x, col) => { box(x, col('ink'), M, 828, W - 2 * M, 4); box(x, `${col('ink')}50`, 672, 860, 1.6, 432) },
  },
  // ---- Scrapbook: things put together by hand
  {
    id: 'contact', mood: 'keep', name: 'Contact sheet', paper: 'cotton', photos: 6,
    palettes: [['#efe8da', '#1b1816', '#d3301f', '#d5cbb6'], ['#1d1c1a', '#f3eee3', '#e0a24e', '#35332f'], ['#b9cfd6', '#10242c', '#c23a1f', '#9cb8c1'], ['#e7b93f', '#1d1606', '#a3240f', '#cfa22e']],
    make: (facts) => [
      ...Array.from({ length: 6 }, (_, i) => photo(`p${i + 1}`, [60 + (i % 2) * 490, 262 + Math.floor(i / 2) * 334, 470, 262], { look: 'mono' })),
      text('name', upper(facts.showName), [52, 26, W - 104, 186], 176, { font: 'marker', va: 'm', color: 'accent', lh: 0.92, rot: -0.6 }),
      markAt('ring', 785, 393, 540, { color: '#e8402c', blend: 'normal', rot: -3 }),
      text('venue', `${dayWords(facts.day).long}, ${placeOf(facts)}`, [56, 1256, W - 112, 62], 58, { font: 'pen', va: 'm' }),
    ],
    ground: (x, col) => {
      for (const top of [228, 562, 896]) { // three strips of film
        lift(x, 10, 5, '#00000080', () => box(x, '#14110e', 0, top, W, 324))
        box(x, shade(x, [0, top], [0, top + 324], [[0, '#ffffff12'], [0.5, '#ffffff00'], [1, '#ffffff0a']]), 0, top, W, 324)
        x.fillStyle = mix(col('paper'), '#ffffff', 0.62)
        for (const y of [top + 7, top + 303]) for (let i = 0; i < 28; i++) { x.beginPath(); x.roundRect(14 + i * 38.6, y, 21, 14, 4); x.fill() }
      }
    },
  },
  {
    id: 'scrapbook', mood: 'keep', name: 'Scrapbook', paper: 'kraft', photos: 2,
    palettes: [['#c79f6e', '#1c1510', '#c22a3a', '#a98253'], ['#27323f', '#f4eee1', '#f2b33d', '#384758'], ['#e8dcc6', '#241d17', '#2f55c4', '#cdbd9f'], ['#6d2438', '#fbeee2', '#f0a26a', '#84374c']],
    make: (facts) => [
      photo('p1', [76, 80, 620, 700], { frame: 'print', rot: -2.6 }),
      markAt('masking', 380, 66, 220, { rot: -5 }), markAt('ticket', 824, 214, 452, { rot: 9, color: '#f0c04a' }),
      photo('p2', [634, 400, 356, 356], { frame: 'instant', rot: 4.2 }),
      text('name', upper(facts.showName), [70, 868, 680, 290], 210, { font: 'anton', fit: 'block', va: 'm', fx: 'paper', color: '#f7f1e3', rot: -1.6 }),
      stampAt(facts, 900, 1000, 250, { ground: 'always' }),
      markAt('band', 372, 1262, 720, { rot: -2.2, color: 'accent' }),
      ask('words', 'A few words', [756, 1146, 280, 170], 70, { font: 'pen', min: 40, va: 'm', rot: -2 }),
    ],
  },
  {
    id: 'postcard', mood: 'keep', name: 'Postcard', paper: 'linen', photos: 2,
    palettes: [['#e2604a', '#fff6ea', '#ffd98a', '#c94c38'], ['#2f6f73', '#f6f2e4', '#f5c65b', '#255a5e'], ['#e6dccb', '#2a2522', '#9c3b2b', '#cbbda6'], ['#23264a', '#f6efe2', '#f08a5c', '#363a66']],
    make: (facts) => {
      const address: TextLook = { font: 'pen', color: BLUE_INK, va: 'b', min: 34, rot: 0.7 }
      return [
        photo('p1', [78, 74, 924, 620], { frame: 'print', rot: -1.1 }),
        text('name', upper(facts.showName), [118, 330, 844, 330], 330, { font: 'anton', fit: 'block', va: 'b', color: '#ffffff', fx: 'shadow', rot: -1.1 }),
        deco('card', [56, 756, 968, 550], { rot: 0.7 }),
        ask('words', 'A few words to remember it by', [96, 800, 480, 460], 70, { font: 'pen', color: BLUE_INK, min: 36, rot: 0.7 }),
        deco('postage', [852, 786, 140, 172], { rot: 1.6 }),
        photo('p2', [865, 799, 114, 146], { rot: 1.6 }),
        stampAt(facts, 742, 886, 226),
        text('venue', facts.venue, [626, 1030, 360, 74], 62, address),
        text('city', facts.city, [626, 1112, 360, 66], 62, address),
        text('date', dayWords(facts.day).long, [626, 1186, 360, 66], 62, address),
      ]
    },
  },
  {
    id: 'setlist', mood: 'keep', name: 'Set list', paper: 'floor', photos: 0,
    palettes: [['#19181a', '#f3eee3', '#e8402c', '#35332f'], ['#201a16', '#f3eee3', '#2f6be0', '#3a322c'], ['#141a1d', '#f3eee3', '#1f9d63', '#2b3438'], ['#1c161d', '#f3eee3', '#d9357f', '#372c38']],
    make: (facts) => [
      deco('sheet', [130, 84, 820, 1150], { rot: -2 }),
      text('name', upper(facts.showName), [180, 130, 720, 280], 250, { font: 'marker', color: MARKER, va: 'm', lh: 0.9, rot: -2 }),
      markAt('underline', 530, 446, 700, { color: 'accent', rot: -3, h: 74 }),
      text('artists', billOf(othersOf(facts), 8).join('\n'), [200, 510, 660, 420], 112, { font: 'marker', color: MARKER, lh: 1.12, rot: -2, min: 34 }),
      ask('words', 'A few words', [216, 936, 640, 156], 84, { font: 'pen', color: 'accent', min: 44, va: 'm', rot: -2 }),
      text('date', `${dayWords(facts.day).long}\n${placeOf(facts)}`, [224, 1096, 660, 104], 40, { font: 'typed', bold: true, color: MARKER, va: 'b', rot: -2, min: 26 }),
      markAt('gaffer', 190, 104, 250, { rot: -42 }), markAt('gaffer', 918, 84, 250, { rot: 40 }), markAt('gaffer', 160, 1236, 250, { rot: 38 }), markAt('gaffer', 920, 1206, 250, { rot: -46 }),
      markAt('plectrum', 1004, 700, 108, { rot: 24, color: '#1f6fd0' }),
    ],
  },
]
const byId = new Map(DESIGNS.map((design) => [design.id, design]))
export const designOf = (id: string | null | undefined): Design | undefined => (id ? byId.get(id) : undefined)

// ---- From one design to another

/** What the member chose of a photo; its frame, look and place belong to the design. */
type Chosen = Pick<PhotoPiece, 'zoom' | 'px' | 'py'> & { photo: string }
const WHOLE = { zoom: 1, px: 0.5, py: 0.5 }

/** A card in a design. `photos` fill its places in order; those that find none are given back as `spare`. */
export function startCard(facts: CardFacts, design: string, photos: readonly string[] = [], colors?: Palette): { layout: CardLayout; spare: string[] } {
  return redesign({ format: FORMAT, design: null, colors: colors ?? byId.get(design)!.palettes[0], pieces: [], ...(colors && { ownColors: true }) }, design, facts, photos)
}

/** An empty page, for a card made by hand. */
export const emptyCard = (): CardLayout => ({ format: FORMAT, design: null, colors: [...DESIGNS[0].palettes[0]], paper: 'plain', pieces: [] })

/** The words the member wrote, by the place they stand in, together with those that wait for one. */
function wordsBySlot(layout: CardLayout): Record<string, Run[]> {
  const words = { ...layout.words }
  for (const piece of layout.pieces) {
    if (piece.kind !== 'text' || !piece.slot) continue
    const written = piece.hint !== undefined ? wordsIn(piece).trim() : piece.touched
    if (written) words[piece.slot] = joinRuns(piece.runs.map(({ t, b, i, hl }) => ({ t, ...lookOfRun({ b, i, hl }) })))
    else delete words[piece.slot]
  }
  return words
}

/**
 * The same card in another design: photos keep their order, words their part, and everything the member added stays. `spare` are the photos
 * of the draft that are not on the card; they fill what is free. Without a design the card becomes the member's own pieces on plain paper.
 */
export function redesign(layout: CardLayout, id: string | null, facts: CardFacts, spare: readonly string[] = []): { layout: CardLayout; spare: string[] } {
  const own = layout.pieces.filter((piece) => !piece.of), words = wordsBySlot(layout)
  const chosen: Chosen[] = layout.pieces.flatMap((piece) => (piece.of && piece.kind === 'photo' && piece.photo ? [{ photo: piece.photo, zoom: piece.zoom, px: piece.px, py: piece.py }] : []))
  const keep = { format: FORMAT as typeof FORMAT, ...(layout.ownColors && { ownColors: true as const }), ...(layout.poster && { poster: layout.poster }) }
  const design = designOf(id)
  if (!design) return { layout: { ...keep, design: null, colors: layout.colors, paper: layout.paper ?? 'plain', pieces: own, ...some(words) }, spare: [...chosen.map(({ photo }) => photo), ...spare] }
  const waiting: Chosen[] = [...chosen, ...spare.map((photo) => ({ photo, ...WHOLE }))]
  const hasStamp = own.some(({ kind }) => kind === 'stamp') && design.id !== 'tiles' // its stamp is a tile of its own
  const pieces = design.make(facts).filter(({ kind }) => kind !== 'stamp' || !hasStamp).map((piece): Piece => {
    if (piece.kind === 'photo') return { ...piece, ...waiting.shift(), of: design.id }
    const written = piece.kind === 'text' && piece.slot ? words[piece.slot] : undefined
    if (piece.kind !== 'text' || !written) return { ...piece, of: design.id }
    delete words[piece.slot!]
    const look = lookOfRun(piece.runs[0])
    return { ...piece, of: design.id, runs: written.map((run) => ({ ...look, ...run })), ...(piece.hint === undefined && { touched: true as const }) }
  })
  return { layout: { ...keep, design: design.id, colors: layout.ownColors ? layout.colors : [...design.palettes[0]], pieces: [...pieces, ...own], ...some(words) }, spare: waiting.map(({ photo }) => photo) }
}
const some = (words: Record<string, Run[]>) => (Object.keys(words).length ? { words } : {})

/** The card after its show was corrected: printed lines the member did not rewrite follow the show, everything else stays. */
export function followFacts(layout: CardLayout, facts: CardFacts): CardLayout {
  const design = designOf(layout.design)
  if (!design) return layout
  const printed = new Map(design.make(facts).flatMap((piece) => (piece.kind === 'text' && piece.hint === undefined ? [[piece.slot, wordsIn(piece)] as const] : [])))
  return {
    ...layout,
    pieces: layout.pieces.map((piece) => {
      const words = piece.kind === 'text' && piece.of && !piece.touched ? printed.get(piece.slot) : undefined
      return words === undefined || piece.kind !== 'text' || words === wordsIn(piece) ? piece : { ...piece, runs: [{ ...lookOfRun(piece.runs[0]), t: words }] }
    }),
  }
}
