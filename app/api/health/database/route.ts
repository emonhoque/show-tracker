import { databaseAnswers, healthAnswer, healthChecksOn } from '@/lib/monitoring/health.server'

// Does the database answer? For an outside monitor, public, off until the owner turns it on. Yes or no, and never why (lib/monitoring/README.md).
export const dynamic = 'force-dynamic'
export const maxDuration = 15

export async function GET() {
  if (!healthChecksOn()) return healthAnswer('off')
  return healthAnswer(await databaseAnswers() ? 'ok' : 'unavailable')
}
