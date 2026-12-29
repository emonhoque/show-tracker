// A member's export of their own data (FT-0250, V2.2.5): what a section is, and the three files made from the sections. Pure.
//
// JSON has everything, with the record ids. The readable page and the spreadsheets leave the ids out. The JSON file starts with
// "show_tracker_personal_export", by which the administrator's import recognizes and refuses it: this file is only for the member.
import { writeCsv } from '@/lib/data-transfer/csv'
import { formatMinorToDecimal, minorToDollars } from '@/lib/costs'
import { isCalendarDay } from '@/lib/goals'
import { appDay } from '@/lib/show-calendar'
import { createStoredZip } from '@/lib/show-import/zip'

export const PERSONAL_FORMATS = ['page', 'spreadsheets', 'json'] as const
export type PersonalFormat = (typeof PERSONAL_FORMATS)[number]
/** 2: the Journal's cards (V2.3.0). 3: Studio's ticket stubs and dream festivals. */
export const PERSONAL_EXPORT_VERSION = 3

export type Value = string | number | boolean | readonly string[] | null
export type Row = Readonly<Record<string, Value>>
export interface Column {
  key: string
  label: string
  /** How a value is written. Money is stored in cents; a moment is an instant, a day already is the day to print. */
  kind?: 'moment' | 'money' | 'link'
  /** Only for the JSON file. */
  id?: true
}
export interface Table {
  key: string
  title: string
  columns: readonly Column[]
  rows: readonly Row[]
  /** One record, not a list: the profile. */
  single?: true
}
export interface Section { title: string; tables: readonly Table[] }
export interface PersonalExport { member: string; at: Date; sections: readonly Section[] }

const words = (column: Column, value: Value): string => {
  if (value === null || value === undefined) return ''
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (column.kind === 'money') return formatMinorToDecimal(value as number)
  if (column.kind === 'moment') return appDay(value as string)
  return Array.isArray(value) ? value.join(', ') : String(value)
}

const forJson = (table: Table) => {
  const rows = table.rows.map((row) => Object.fromEntries(table.columns.map((column) => {
    const value = row[column.key] ?? null
    return [column.key, column.kind === 'money' && value !== null ? minorToDollars(value as number) : value]
  })))
  return table.single ? rows[0] ?? null : rows
}

function writeJson({ at, sections }: PersonalExport): string {
  return `${JSON.stringify({
    show_tracker_personal_export: { version: PERSONAL_EXPORT_VERSION, exported_at: at.toISOString() },
    ...Object.fromEntries(sections.flatMap((section) => section.tables.map((table) => [table.key, forJson(table)]))),
  }, null, 2)}\n`
}

const shown = (table: Table) => table.columns.filter((column) => !column.id)
const tablesOf = (data: PersonalExport) => data.sections.flatMap((section) => section.tables)

function writeSpreadsheets(data: PersonalExport): Uint8Array {
  const encoder = new TextEncoder()
  return createStoredZip(tablesOf(data).map((table) => ({
    path: `${table.key.replaceAll('_', '-')}.csv`,
    bytes: encoder.encode(writeCsv([shown(table).map((column) => column.label), ...table.rows.map((row) => shown(table).map((column) => words(column, row[column.key])))])),
  })))
}

// ---- The readable page: one file, no scripts, nothing loaded from outside. Every text of a member or a show is escaped. -----------

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escape = (text: string) => text.replace(/[&<>"']/g, (char) => ESCAPES[char])

/** Only a web address becomes a link; anything else stays text. */
function link(value: string): string {
  try {
    if (new URL(value).protocol === 'https:') return `<a href="${escape(value)}" rel="noreferrer">Open</a>`
  } catch { /* text below */ }
  return escape(value)
}
const DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' })
const dayWords = (day: string) => DAY.format(new Date(`${day}T12:00:00Z`))
function htmlOf(column: Column, value: Value): string {
  if (column.kind === 'link') return (Array.isArray(value) ? value : [value]).filter((item) => item !== null && item !== undefined).map((item) => link(String(item))).join(' ')
  const text = words(column, value)
  return isCalendarDay(text) ? `<time datetime="${text}">${dayWords(text)}</time>` : escape(text)
}

const STYLE = `:root{color-scheme:light dark;--line:#d9d9de;--soft:#66666e;--back:#fff;--text:#17171a}
@media (prefers-color-scheme:dark){:root{--line:#34343a;--soft:#a3a3ad;--back:#121214;--text:#f1f1f3}}
*{box-sizing:border-box}body{margin:0 auto;max-width:70rem;padding:2.5rem 1.25rem 5rem;background:var(--back);color:var(--text);font:1rem/1.5 system-ui,sans-serif}
h1{margin:0;font-size:1.9rem;line-height:1.2}header p,.none,dt,caption{color:var(--soft)}nav{display:flex;flex-wrap:wrap;gap:.25rem 1.25rem;margin:1.5rem 0 0}a{color:inherit;text-underline-offset:.2em}
h2{margin:3rem 0 0;padding-top:1.25rem;border-top:1px solid var(--line);font-size:1.4rem}h3{margin:1.75rem 0 .5rem;font-size:1rem}h3 small{color:var(--soft);font-weight:400}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:.9rem}th,td{padding:.5rem 1rem .5rem 0;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;overflow-wrap:break-word}
th{white-space:nowrap;font-weight:600}td{min-width:5rem;max-width:26rem}time{white-space:nowrap}td.number{text-align:right;font-variant-numeric:tabular-nums}
dl{display:grid;grid-template-columns:minmax(8rem,max-content) 1fr;gap:.4rem 1.5rem;margin:1rem 0}dd{margin:0;overflow-wrap:anywhere;white-space:pre-line}
@media print{nav{display:none}.scroll{overflow:visible}tr{break-inside:avoid}}`

function writeTable(table: Table): string {
  const columns = shown(table)
  if (table.single) {
    return `<dl>${columns.map((column) => `<dt>${escape(column.label)}</dt><dd>${htmlOf(column, table.rows[0]?.[column.key] ?? null) || '–'}</dd>`).join('')}</dl>`
  }
  const head = `<h3>${escape(table.title)} <small>${table.rows.length.toLocaleString('en-US')}</small></h3>`
  if (!table.rows.length) return `${head}<p class="none">Nothing here.</p>`
  // A column nobody filled is left out of the page, so that it stays readable; the other two files keep it.
  const used = columns.filter((column) => table.rows.some((row) => words(column, row[column.key] ?? null)))
  const align = (column: Column) => (column.kind === 'money' ? ' class="number"' : '')
  return `${head}<div class="scroll"><table><thead><tr>${used.map((column) => `<th scope="col"${align(column)}>${escape(column.label)}</th>`).join('')}</tr></thead><tbody>${
    table.rows.map((row) => `<tr>${used.map((column) => `<td${align(column)}>${htmlOf(column, row[column.key] ?? null)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}

function writePage({ member, at, sections }: PersonalExport): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Show Tracker, ${escape(member)}</title><style>${STYLE}</style></head><body>
<header><h1>${escape(member)}</h1><p>Your Show Tracker data on ${dayWords(appDay(at))}</p><nav>${sections.map((section, index) => `<a href="#part-${index + 1}">${escape(section.title)}</a>`).join('')}</nav></header>
<main>${sections.map((section, index) => `<section id="part-${index + 1}"><h2>${escape(section.title)}</h2>${section.tables.map(writeTable).join('')}</section>`).join('\n')}</main>
</body></html>
`
}

/** The finished file: its name, its type and its contents. */
export function writePersonalExport(data: PersonalExport, format: PersonalFormat): { name: string; type: string; body: string | Uint8Array } {
  const name = `show-tracker-my-data-${appDay(data.at)}`
  if (format === 'json') return { name: `${name}.json`, type: 'application/json; charset=utf-8', body: writeJson(data) }
  if (format === 'spreadsheets') return { name: `${name}.zip`, type: 'application/zip', body: writeSpreadsheets(data) }
  return { name: `${name}.html`, type: 'text/html; charset=utf-8', body: writePage(data) }
}
