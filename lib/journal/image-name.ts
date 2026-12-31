import type { CardFacts } from './document'

/** The file name of a card's picture. Apart from the drawing, for the server too. */
export const imageName = ({ showName, day }: Pick<CardFacts, 'showName' | 'day'>) =>
  `${showName.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'card'}-${day}.jpg`
