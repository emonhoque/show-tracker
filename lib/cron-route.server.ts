import 'server-only'
import { NextResponse } from 'next/server'
import { isAuthorizedCronRequest } from '@/lib/cron-auth'

/**
 * The route of a scheduled job: exactly `Authorization: Bearer <CRON_SECRET>`, failing closed, and an answer that is never
 * stored. `run` starts only after the secret was checked and makes its own full-rights client, so an unauthorized call
 * reads and writes nothing. A run whose status is `failed` answers 500, so the scheduler's own record shows it. `label`
 * names the job in the log, with the error's class only: a message could hold content.
 */
export function cronRoute(label: string, failed: string, run: () => Promise<{ status: string }>): (request: Request) => Promise<Response> {
  const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
  return async (request) => {
    if (!isAuthorizedCronRequest(request)) return reply({ error: 'Unauthorized' }, 401)
    try {
      const summary = await run()
      return reply(summary, summary.status === failed ? 500 : 200)
    } catch (error) {
      console.error(`Error in ${label}:`, error instanceof Error ? error.name : 'unexpected')
      return reply({ status: 'error' }, 500)
    }
  }
}
