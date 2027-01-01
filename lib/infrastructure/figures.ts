// The use of the infrastructure (FT-0411): what the page names, and where each figure comes from. Client-safe.
//
// A figure is what a provider answers, never a guess: what no provider can be asked for with a narrow, read-only credential stays "not available" and says why.
// `included` is what the plan holds according to the provider's own page (`from`), read on 2026-12-31; no provider answers it. It is a sentence and not a limit that is checked.
//
// Vercel (vercel.com/docs, read 2026-12-31): an access token always reads AND writes, a whole project at least, and the usage needs the whole team. The one narrower
// way, an integration with the scope `billing` (read), exists only for Pro and Enterprise teams. So nothing is asked there and no Vercel credential is kept.
export type Provider = 'supabase' | 'vercel'
export interface InfrastructureFigure {
  id: string
  provider: Provider
  label: string
  about: string
  included: string
  /** meter: Supabase's usage meter of that name. store: the picture store's own list of files. none: there is no way in. */
  source: { meter: string } | 'store' | 'none'
}

export const PROVIDERS: Record<Provider, { label: string; plan: string; from: string; console: string }> = {
  supabase: { label: 'Supabase', plan: 'Free', from: 'https://supabase.com/docs/guides/platform/billing-on-supabase', console: 'https://supabase.com/dashboard' },
  vercel: { label: 'Vercel', plan: 'Hobby', from: 'https://vercel.com/docs/plans/hobby', console: 'https://vercel.com/dashboard' },
}

export const INFRASTRUCTURE = [
  { id: 'database_size', provider: 'supabase', label: 'Database', about: 'Everything Show Tracker stores except files.', included: '500 MB', source: { meter: 'database_size' } },
  { id: 'storage_size', provider: 'supabase', label: 'Private files', about: 'Journal photos and the records of accounts.', included: '1 GB', source: { meter: 'storage_size' } },
  { id: 'egress', provider: 'supabase', label: 'Data sent', about: 'What leaves Supabase, for the app, the bots and backups.', included: '5 GB a month', source: { meter: 'egress' } },
  { id: 'monthly_active_users', provider: 'supabase', label: 'Active accounts', about: 'Accounts that signed in or renewed their sign-in.', included: '50,000 a month', source: { meter: 'monthly_active_users' } },
  { id: 'picture_store', provider: 'vercel', label: 'Picture store', about: 'The files in the public picture store now, the first version’s included. Vercel charges the average of a month.', included: '1 GB', source: 'store' },
  { id: 'active_cpu', provider: 'vercel', label: 'Active CPU', about: 'Processor time of pages and requests.', included: '4 hours a month', source: 'none' },
  { id: 'invocations', provider: 'vercel', label: 'Function calls', about: 'Pages, requests and scheduled jobs that ran code.', included: '1,000,000 a month', source: 'none' },
  { id: 'data_transfer', provider: 'vercel', label: 'Data sent to visitors', about: 'Pages, scripts and pictures.', included: '100 GB a month', source: 'none' },
  { id: 'origin_transfer', provider: 'vercel', label: 'Data between network and code', about: 'What Vercel’s network fetches from functions and the picture store.', included: '10 GB a month', source: 'none' },
  { id: 'cdn_requests', provider: 'vercel', label: 'Requests to the network', about: 'Every request, answered from a cache or not.', included: '1,000,000 a month', source: 'none' },
  { id: 'image_transformations', provider: 'vercel', label: 'Pictures resized', about: 'Pictures made smaller for a screen.', included: '5,000 a month', source: 'none' },
] as const satisfies readonly InfrastructureFigure[]
export type InfrastructureId = (typeof INFRASTRUCTURE)[number]['id']

export type Unavailable = 'not_set_up' | 'too_broad' | 'no_interface' | 'refused' | 'rate_limited' | 'no_answer' | 'unreadable' | 'demo'
export type InfrastructureReading =
  | {
    state: 'read'
    /** As the provider counts it, already in `unit`. */
    quantity: number; unit: string
    /** now: the newest level. highest and sum: over the days asked for. */
    kind: 'now' | 'highest' | 'sum'
    /** Parts of the time asked for, the oldest first, where the provider gives them. */
    course: { from: string; quantity: number }[]
    /** Files, for the picture store. */
    files?: number
  }
  | { state: 'unavailable'; why: Unavailable }
export interface InfrastructureUsage {
  read_at: string
  days: number
  figures: Record<InfrastructureId, InfrastructureReading>
  spotify?: { days: number; requests: number; taken_from_bot: number; daily: { day: string; requests: number; taken_from_bot: number }[] } | null
}

export const UNAVAILABLE_WORDS: Record<Unavailable, string> = {
  not_set_up: 'No key is set up for it',
  too_broad: 'The key that is set can do more than read usage, so it is not used',
  no_interface: 'Vercel offers no read-only access to it on this plan',
  refused: 'The provider refused the key',
  rate_limited: 'The provider asks to wait',
  no_answer: 'The provider did not answer',
  unreadable: 'The provider’s answer could not be read',
  demo: 'Not available in the demo',
}

const number = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 2 : n < 100 ? 1 : 0 })
/** A small amount that is not nothing never reads as 0. */
export const amount = (quantity: number, unit: string): string => `${quantity > 0 && quantity < 0.005 ? 'under 0.01' : number(quantity)}${unit ? ` ${unit}` : ''}`

/** The one line of a figure. "Not available" has a reason and no number. */
export function infrastructureWords(reading: InfrastructureReading, days: number): string {
  if (reading.state === 'unavailable') return `Not available. ${UNAVAILABLE_WORDS[reading.why]}`
  const files = reading.files === undefined ? '' : ` in ${reading.files.toLocaleString('en-US')} ${reading.files === 1 ? 'file' : 'files'}`
  return `${amount(reading.quantity, reading.unit)}${files}${reading.kind === 'sum' ? ` in the last ${days} days` : reading.kind === 'highest' ? `, the highest of the last ${days} days` : ''}`
}

// -- What monitoring itself adds: worked out here, never measured -------------------------------------------------------------

const DAYS = 30
/** The two health addresses, asked by an outside monitor. */
export const monitoringRequests = (everyMinutes: number, places: number): number => Math.round((DAYS * 24 * 60) / everyMinutes) * places * 2
export const jobRequests = (callsPerDay: number): number => callsPerDay * DAYS
export const MONITORING_MINUTES = [5, 10, 15, 30, 60] as const
export const MONITORING_PLACES = [1, 2, 3] as const
/** What the owner approved on 2026-12-29. */
export const MONITORING_APPROVED = { minutes: 10, places: 2 } as const
