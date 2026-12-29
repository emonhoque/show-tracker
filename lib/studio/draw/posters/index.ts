import type { PosterDesign } from '../../festival'
import type { Look } from './look'

// The poster designs. Each is a file of its own that is loaded when the first poster in it is drawn, so a page needs only the designs it shows.

export const POSTERS: Record<PosterDesign, { name: string; load: () => Promise<{ look: Look }> }> = {
  dusk: { name: 'Dusk', load: () => import('./dusk') },
  lights: { name: 'Night lights', load: () => import('./lights') },
  meadow: { name: 'Meadow', load: () => import('./meadow') },
  tide: { name: 'Tide', load: () => import('./tide') },
  print: { name: 'Two inks', load: () => import('./print') },
  midnight: { name: 'Midnight', load: () => import('./midnight') },
  warehouse: { name: 'Warehouse', load: () => import('./warehouse') },
  acid: { name: 'Acid', load: () => import('./acid') },
  desert: { name: 'Desert', load: () => import('./desert') },
  gloss: { name: 'Y2K', load: () => import('./gloss') },
  psychedelic: { name: 'Psychedelic', load: () => import('./psychedelic') },
  blueprint: { name: 'Blueprint', load: () => import('./blueprint') },
  underground: { name: 'Underground', load: () => import('./underground') },
  swiss: { name: 'Swiss', load: () => import('./swiss') },
  retrofuture: { name: 'Retro future', load: () => import('./retrofuture') },
  botanical: { name: 'Botanical', load: () => import('./botanical') },
  brutalist: { name: 'Brutalist', load: () => import('./brutalist') },
  chrome: { name: 'Chrome', load: () => import('./chrome') },
  celestial: { name: 'Celestial', load: () => import('./celestial') },
  riso: { name: 'Riso', load: () => import('./riso') },
}
