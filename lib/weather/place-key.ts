// One spelling for the name of a city, for the lists of places (scripts/generate-us-places.mjs, generate-world-places.mjs) and for what a venue says
// (lib/weather/places.server.ts). Pure and without imports, because the script runs it outside the application.

const WORDS: Record<string, string> = { st: 'saint', ste: 'sainte', ft: 'fort', mt: 'mount' }
/** Letters that are not a plain letter with an accent. */
const LETTERS: Record<string, string> = { ø: 'o', ł: 'l', đ: 'd', ð: 'd', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', þ: 'th' }

/** "St. Louis" and "Saint Louis", "Coeur d'Alene" and "Coeur d’Alene", "Foxboro" and "Foxborough" are one name each. Letters, digits and single spaces only. */
export function placeKey(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f.'’]/g, '').toLowerCase()
    .replace(/[øłđðıßæœþ]/g, (letter) => LETTERS[letter]).replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/).filter(Boolean)
    .map((word) => WORDS[word] ?? word.replace(/(?<=..)borough$/, 'boro'))
    .join(' ')
}
