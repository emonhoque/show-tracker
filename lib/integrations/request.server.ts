import 'server-only'

// One guarded request to an outside service. It always ends: with the answer, or with a failure whose kind says what
// happened. Keys and addresses stay with the caller, and the log names only the service, the kind, the status and the time
// it took, never an address, a body or a token. Quotas, pauses and retries differ for each service and stay with it.

export type ProviderFailure = {
  kind: 'timeout' | 'rate_limited' | 'not_found' | 'rejected' | 'unavailable' | 'bad_response'
  /** The service's HTTP status, when it answered. */
  status?: number
  /** Whole seconds to wait, when a rate-limited answer gives them. */
  retryAfter?: number
  /** True when a 429 answer specifically reports QUOTA_EXCEEDED (daily developer quota used up). */
  quotaExceeded?: boolean
}
export type ProviderResult<T> = { ok: true; value: T } | { ok: false; failure: ProviderFailure }

export interface ProviderRequest<T> {
  /** The service's name, for the log. */
  provider: string
  url: string
  /** `init.signal` ends the request earlier; it never makes it longer than `timeoutMs`. */
  init?: RequestInit
  /** Covers the whole request, reading the answer included. */
  timeoutMs: number
  /** `none`: the status is the whole answer, and what comes with it is not read; `parse` is then given null. */
  answer?: 'json' | 'none'
  /** When true, reads a bounded 429 body only to distinguish `QUOTA_EXCEEDED` from a short rate limit. Never logged. */
  readRateLimitReason?: boolean
  /** Turns the JSON answer into the value. Throwing means the answer is not what the service documents. */
  parse: (body: unknown) => T
  fetch?: typeof fetch
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined
  const seconds = Number(header)
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds)
  const dateMs = Date.parse(header)
  if (Number.isFinite(dateMs)) {
    const diff = Math.ceil((dateMs - Date.now()) / 1000)
    if (diff > 0) return diff
  }
  return undefined
}

async function readQuotaExceeded(response: Response): Promise<boolean> {
  const reader = response.body?.getReader()
  if (!reader) return false
  const decoder = new TextDecoder()
  let text = ''
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > 8192) {
        await reader.cancel().catch(() => {})
        return false
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
    const parsed = JSON.parse(text) as { reason?: unknown; error?: { reason?: unknown } }
    return parsed?.error?.reason === 'QUOTA_EXCEEDED' || parsed?.reason === 'QUOTA_EXCEEDED'
  } catch {
    return false
  } finally {
    reader.releaseLock()
  }
}

async function failureOf(response: Response, readRateLimitReason?: boolean): Promise<ProviderFailure> {
  const { status } = response
  if (status === 429) {
    const retryAfter = parseRetryAfter(response.headers.get('retry-after'))
    let quotaExceeded = false
    if (readRateLimitReason) quotaExceeded = await readQuotaExceeded(response)
    else await response.body?.cancel().catch(() => {})
    return {
      kind: 'rate_limited',
      status,
      ...(retryAfter ? { retryAfter } : {}),
      ...(quotaExceeded ? { quotaExceeded: true } : {}),
    }
  }
  await response.body?.cancel().catch(() => {})
  if (status === 404) return { kind: 'not_found', status }
  return { kind: status >= 500 ? 'unavailable' : 'rejected', status }
}

export async function requestProvider<T>(input: ProviderRequest<T>): Promise<ProviderResult<T>> {
  const started = Date.now()
  const fail = (failure: ProviderFailure): ProviderResult<T> => {
    console.error(`${input.provider} request failed:`, { ...failure, ms: Date.now() - started })
    return { ok: false, failure }
  }
  const limit = AbortSignal.timeout(input.timeoutMs)
  const signal = input.init?.signal ? AbortSignal.any([input.init.signal, limit]) : limit
  if (signal.aborted) return fail({ kind: 'timeout' })

  let body: unknown
  try {
    const response = await (input.fetch ?? fetch)(input.url, { ...input.init, signal })
    if (!response.ok) {
      // The rest of a refused answer is not read (except a bounded 429 reason check when requested): it can hold anything.
      return fail(await failureOf(response, input.readRateLimitReason))
    }
    if (input.answer === 'none') {
      await response.body?.cancel().catch(() => {})
      return { ok: true, value: input.parse(null) }
    }
    try {
      body = await response.json()
    } catch (error) {
      if (signal.aborted) throw error
      return fail({ kind: error instanceof SyntaxError ? 'bad_response' : 'unavailable', status: response.status })
    }
  } catch {
    return fail({ kind: signal.aborted ? 'timeout' : 'unavailable' })
  }
  try {
    return { ok: true, value: input.parse(body) }
  } catch {
    return fail({ kind: 'bad_response' })
  }
}
