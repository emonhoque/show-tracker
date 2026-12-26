// One spelling for the name of a US city, for the list of places (scripts/generate-us-places.mjs) and for what a venue says
// (lib/weather/places.server.ts). Pure and without imports, because the script runs it outside the application.

const WORDS: Record<string, string> = { st: 'saint', ste: 'sainte', ft: 'fort', mt: 'mount' }

/** "St. Louis" and "Saint Louis", "Coeur d'Alene" and "Coeur d’Alene", "Foxboro" and "Foxborough" are one name each. Letters, digits and single spaces only. */
export function placeKey(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f.'’]/g, '').toLowerCase().replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/).filter(Boolean)
    .map((word) => WORDS[word] ?? word.replace(/(?<=..)borough$/, 'boro'))
    .join(' ')
}
