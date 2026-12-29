import { healthAnswer, healthChecksOn } from '@/lib/monitoring/health.server'

// Does the application answer? For an outside monitor, public, off until the owner turns it on. It reads and asks nothing (lib/monitoring/README.md).
export const dynamic = 'force-dynamic'
export const maxDuration = 10

export function GET() {
  return healthAnswer(healthChecksOn() ? 'ok' : 'off')
}
