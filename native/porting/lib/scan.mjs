// What can be read from the source text alone: imports, routes, links, and the places a member can open. Deliberately a few
// patterns and no parser. What they cannot see is listed in the README ("Known limits").
import { dirname, join } from 'node:path/posix'

export const withoutComments = (text) => text
  .replace(/(^|[\s{(,;>])\/\*[\s\S]*?\*\//g, (all, before) => before + all.slice(before.length).replace(/[^\n]/g, ''))
  .replace(/(^|[ \t{(,;])\/\/[^\n]*/gm, '$1')

const ENDINGS = ['', '.ts', '.tsx', '.mjs', '.js', '.json', '/index.ts', '/index.tsx']

/** The repository files a module imports. `known` answers whether a path exists. */
export function importsOf(path, text, known) {
  const found = new Set()
  for (const [, spec] of withoutComments(text).matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)['"]([^'"\n]+)['"]/g)) {
    const base = spec.startsWith('@/') ? spec.slice(2) : spec.startsWith('.') ? join(dirname(path), spec) : null
    const file = base && ENDINGS.map((end) => base + end).find(known)
    if (file && file !== path) found.add(file)
  }
  return [...found]
}

/** Source text without what disappears when it is compiled: types are never loaded, so they bind a module to nothing. */
export const withoutTypes = (text) => withoutComments(text).replace(/^(?:import|export) type [^;'"]*? from ['"][^'"\n]+['"];?/gm, '').replace(/^export type \{[^}]*\};?$/gm, '')

const BOUND = {
  'Next.js': /from ['"]next(?:\/[^'"]*)?['"]/,
  'Node.js': /(?:from|import) ['"](?:node:[^'"]*|crypto|sharp|web-push)['"]/,
  'server-only': /['"]server-only['"]/,
  'React': /from ['"]react['"]/,
  'React DOM': /from ['"](?:react-dom|@radix-ui|lucide-react|recharts)[^'"]*['"]/,
  'browser': /\b(?:document|window|navigator|localStorage|sessionStorage|caches|indexedDB)\s*(?:\?\.|[.[])|typeof (?:window|document|navigator)\b|\b(?:HTML\w*Element|CanvasRenderingContext2D|createImageBitmap|OffscreenCanvas|ResizeObserver|IntersectionObserver|MutationObserver|requestAnimationFrame|CustomEvent|BroadcastChannel|FileReader|matchMedia|getComputedStyle)\b/,
}
/** What a module itself is bound to. A module's own variable called `window` is not the browser's. */
export function boundTo(text) {
  const clean = withoutTypes(text), own = /\b(?:const|let) window\b/.test(clean) ? clean.replace(/\bwindow\b/g, 'own') : clean
  return Object.keys(BOUND).filter((name) => BOUND[name].test(own))
}

/** `app/(legal)/terms/page.tsx` -> `/terms`; null for anything that is no page. */
export function routeOf(path, root = 'app/') {
  if (!path.startsWith(root)) return null
  const match = /^(?:(.*)\/)?page\.(?:tsx?|jsx?|mdx)$/.exec(path.slice(root.length))
  if (!match) return null
  return '/' + (match[1] ?? '').split('/').filter((part) => part && !/^(\(.*\)|@.*)$/.test(part)).join('/')
}

/** The same for an Expo Router file: `(tabs)/shows/[id].tsx` -> `/shows/[id]`. */
export function nativeRouteOf(path, root) {
  if (!path.startsWith(root)) return null
  const match = /^(.*)\.(?:tsx|jsx)$/.exec(path.slice(root.length).replace(/\.(ios|android|web|native)(?=\.tsx$)/, ''))
  if (!match || /(^|\/)(_layout|\+[^/]*)$/.test(match[1])) return null
  return '/' + match[1].split('/').filter((part) => part && part !== 'index' && !/^\(.*\)$/.test(part)).join('/')
}

const HOLE = '\u0001'
/** Template text with every `${...}` as one mark. */
function holes(text) {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '$' || text[i + 1] !== '{') { out += text[i]; continue }
    let depth = 1
    for (i += 2; i < text.length && depth; i++) depth += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0
    i--
    out += HOLE
  }
  return out
}

// Written where it can only be a destination: an address here that no route answers is reported.
const NAVIGATES = /(?:\bhref\s*[=:]\s*\{?|\b(?:push|replace|prefetch|redirect|permanentRedirect)\(\s*)$/
const ADDRESS = /(['"`])(\/(?![/*])(?:(?!\1)[^\n\\])*)\1/g

/** Addresses in the app that a file names, each with its line. `sure`: it stands where only a destination can. */
export function linksOf(text) {
  const clean = withoutComments(text)
  return [...clean.matchAll(ADDRESS)].flatMap((match) => {
    const address = match[1] === '`' ? holes(match[2]) : match[2]
    if (/^\/(api|assets|_next)(\/|$)|\.[a-z0-9]{2,5}$|[\s<>|()^$*]/i.test(address)) return []
    return [{ address, sure: NAVIGATES.test(clean.slice(Math.max(0, match.index - 40), match.index)), line: clean.slice(0, match.index).split('\n').length }]
  })
}

/** The route an address opens, or null. A `${...}` stands for anything. */
export function matchRoute(address, routes) {
  const path = address.split(/[?#]/)[0]
  const parts = path.split('/').filter(Boolean).map((part) => (part === HOLE ? part : part.replace(new RegExp(`${HOLE}+$`), '')))
  const fits = (route) => {
    const want = route.split('/').filter(Boolean)
    if (want.at(-1)?.startsWith('[...')) return parts.length >= want.length && want.slice(0, -1).every((part, i) => part === parts[i] || part.startsWith('['))
    return want.length === parts.length && want.every((part, i) => part === parts[i] || part.startsWith('[') || parts[i].includes(HOLE))
  }
  // `/shows/${id}` is the page of a show, not /shows/history: a mark prefers a parameter, a word prefers the same word.
  const misfit = (route) => route.split('/').filter(Boolean).filter((part, i) => part.startsWith('[') !== (parts[i]?.includes(HOLE) ?? false)).length
  return routes.filter(fits).sort((a, b) => misfit(a) - misfit(b))[0] ?? null
}

export const showAddress = (address) => address.replaceAll(HOLE, '${…}')

// Places that open inside a page. Each is followed once per file and kind, because a file is what gets converted.
const PLACES = [
  ['dialog', /<(?:Dialog|ConfirmDialog|DialogContent|AlertDialog)\b|role=(?:"|\{')(?:alert)?dialog/],
  ['menu', /<(?:DropdownMenu|DropdownMenuContent)\b|role="menu"/],
  ['switcher', /<SegmentedControl\b/],
]
const TAB_LISTS = /export const (\w*(?:tabs|sections|views)) = \[([\s\S]*?)\n?\] as const/gi

/** The surfaces of one file, without its route. */
export function surfacesOf(path, text) {
  if (!/\.tsx?$/.test(path)) return []
  const clean = withoutComments(text)
  const found = new Set()
  if (path.endsWith('.tsx') && !path.startsWith('components/ui/')) {
    for (const [kind, pattern] of PLACES) if (pattern.test(clean)) found.add(`${kind}:${path}`)
    const tabs = [...clean.matchAll(/<TabsTrigger\b[^>]*?\bvalue=(?:"([^"]+)"|\{)/g)]
    for (const [, value] of tabs) found.add(value ? `tab:${path}#${value}` : `tabs:${path}`)
  }
  for (const [, name, body] of clean.matchAll(TAB_LISTS)) {
    const ids = [...body.matchAll(/\bid:\s*'([^']+)'/g)].map(([, id]) => id)
    for (const id of ids.length ? ids : [...body.matchAll(/'([^']+)'/g)].map(([, id]) => id)) found.add(`tab:${path}#${name}.${id}`)
  }
  return [...found]
}

/** Redirects declared in next.config.ts: old addresses that must keep leading somewhere. */
export const redirectsOf = (text) => [...withoutComments(text).matchAll(/source:\s*'([^']+)',\s*destination:\s*'([^']+)'/g)].map(([, from, to]) => ({ from, to }))

const CONTROLS = 'Button|button|a|Link|PressLink|DropdownMenuItem|DropdownMenuCheckboxItem|DropdownMenuRadioItem|TabsTrigger|SegmentedControl|input|Input|textarea|Textarea|select|Select|SearchField|PasswordInput|CodeInput|FileDrop|ImageDropzone|ConfirmDialog|DialogTitle|CopyButton|YearSelector|Disclosure'

/** The controls a converter must account for in one file: what each is, where, and the words on it. */
export function controlsOf(text) {
  const clean = withoutComments(text)
  const found = []
  for (const match of clean.matchAll(new RegExp(`<(${CONTROLS})(?=[\\s>/<])`, 'g'))) {
    let depth = 0, quote = '', i = match.index + match[0].length
    for (; i < clean.length; i++) {
      const c = clean[i]
      if (quote) { if (c === quote) quote = '' } else if (c === '"' || c === "'" || c === '`') quote = c
      else if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth === 0 && clean[i - 1] !== '=') break
    }
    const attributes = clean.slice(match.index, i)
    const label = /\b(?:aria-label|label|title|placeholder|confirmLabel)=(?:"([^"]+)"|\{([^}]{1,80})\})/.exec(attributes)
    const inner = clean[i - 1] === '/' ? '' : clean.slice(i + 1, i + 400).split(new RegExp(`</${match[1]}>`))[0].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
    found.push({ line: clean.slice(0, match.index).split('\n').length, kind: match[1], words: (label?.[1] ?? inner.slice(0, 90)) || label?.[2] || '(no words found)' })
  }
  return found
}
