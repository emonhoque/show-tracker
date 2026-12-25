import { after } from 'next/server'

/**
 * Work that goes on once the answer is sent (a badge evaluation an RSVP starts). It is handed to the platform: a promise nobody waits
 * for is frozen with the function as soon as the answer has left, so it fails later, in another request's log, or never finishes.
 * It never delays or changes the answer, and a failure is only logged. `work` has no request to read from: it takes values.
 */
export function afterAnswer(label: string, work: () => Promise<unknown>): void {
  const run = async () => {
    try { await work() } catch (error) { console.error(`${label} failed after the answer:`, error instanceof Error ? error.message : 'unknown error') }
  }
  try {
    after(run)
  } catch {
    // Outside a request (a test or a script) nothing sends an answer, so there is nothing to wait for.
    void run()
  }
}
