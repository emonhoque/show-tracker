// CSV for exports and imports (V2.2.5). Quotes, line breaks inside a cell, comma or semicolon, and the mark Excel needs to read UTF-8. A text
// a spreadsheet would run as a formula gets an apostrophe in front, which reading takes away again. Pure; no dependency.

const BOM = '\uFEFF'
const FORMULA = /^[=+\-@\t\r]/

/** Any cell of a file that leaves the app goes through here, a member's own export included. */
function cell(value: string): string {
  // An apostrophe that is really part of the text ("'=1") is doubled in the same way, so reading always gives back what was written.
  const safe = FORMULA.test(value) || /^'+[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",;\r\n]|^\s|\s$/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

export const writeCsv = (rows: ReadonlyArray<ReadonlyArray<string>>): string => BOM + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'

/** The separator the first line uses most outside quotes. */
function separatorOf(text: string): ',' | ';' {
  let quoted = false, commas = 0, semicolons = 0
  for (const char of text) {
    if (char === '"') quoted = !quoted
    else if (!quoted && (char === '\n' || char === '\r')) break
    else if (!quoted && char === ',') commas++
    else if (!quoted && char === ';') semicolons++
  }
  return semicolons > commas ? ';' : ','
}

export interface CsvRow { /** The line of the file it starts on, counted from 1. */ line: number; cells: string[] }

/** Every row of a CSV text; empty lines are left out. Null when a quote is never closed. */
export function readCsv(input: string): CsvRow[] | null {
  const text = input.startsWith(BOM) ? input.slice(1) : input
  const separator = separatorOf(text)
  const rows: CsvRow[] = []
  let cells: string[] = [], value = '', quoted = false, wasQuoted = false, line = 1, start = 1
  const endCell = () => { cells.push(value.replace(/^'(?='*[=+\-@\t\r])/, '')); value = ''; wasQuoted = false }
  const endRow = () => { endCell(); if (cells.some((entry) => entry.trim())) rows.push({ line: start, cells }); cells = [] }
  for (let at = 0; at < text.length; at++) {
    const char = text[at]
    if (char === '\n' || (char === '\r' && text[at + 1] !== '\n')) line++
    if (quoted) {
      if (char !== '"') value += char
      else if (text[at + 1] === '"') { value += '"'; at++ } else quoted = false
    } else if (char === '"' && !value.trim() && !wasQuoted) { value = ''; quoted = wasQuoted = true }
    else if (char === separator) endCell()
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[at + 1] === '\n') { at++; line++ }
      endRow()
      start = line
    } else if (!wasQuoted || char.trim()) value += char
  }
  if (quoted) return null
  if (value || cells.length) endRow()
  return rows
}
