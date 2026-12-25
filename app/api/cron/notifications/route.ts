import { NextRequest, NextResponse } from 'next/server'
import { isAuthorizedCronRequest } from '@/lib/cron-auth'
import { runNotificationJob } from '@/lib/notifications/job'
import { notificationRuntime } from '@/lib/notifications/runtime.server'

// FT-0226, FT-0295: one bounded run of the notification job (show changes, show reminders, planning and sending push, and
// retention four times a day). Called by the V2 project's own scheduler (a Supabase pg_cron + pg_net job the owner creates;
// Vercel Hobby cron runs only daily) every five minutes, never from the browser. Exactly `Authorization: Bearer <CRON_SECRET>`,
// failing closed; without it nothing is read or written. One run at a time (the job ledger's lease): an overlapping call
// answers "busy". The run stops itself after about 40 seconds. Without VAPID keys push is off and the run still creates and
// plans notifications. The scheduler itself is configured outside this repository.

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

async function handle(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) return reply({ error: 'Unauthorized' }, 401)
  try {
    // Retained elevation: a scheduled job has no member session. Created only after the cron secret is verified.
    const { store, sender } = notificationRuntime()
    const summary = await runNotificationJob(store, sender)
    return reply(summary, summary.status === 'failed' ? 500 : 200)
  } catch (error) {
    console.error('Error in the notification job:', error instanceof Error ? error.name : 'unexpected')
    return reply({ status: 'error' }, 500)
  }
}

export const GET = handle
export const POST = handle
