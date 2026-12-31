import { adminReply, adminSession } from '@/lib/admin-session.server'
import { featureUsageOf } from '@/lib/feature-usage/usage'

// FT-0412: GET /api/admin/feature-usage, how much each feature is used, behind Data Management. Full administrators only: checked here, and again inside
// public.admin_feature_usage (MIG-192). Counted when it is asked for; nothing is kept or cached. The answer is rebuilt from the figures this version knows, so
// that nothing else the database might say gets out: numbers and dates, no member.

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const { data, error } = await session.supabase.rpc('admin_feature_usage')
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only administrators can see how features are used.' }, 403)
      console.error('Error counting the feature usage:', error.code ?? 'unexpected')
      return adminReply({ error: 'Could not count the feature usage' }, 500)
    }
    const usage = featureUsageOf(data)
    if (!usage) {
      console.error('Error counting the feature usage: an answer of another form')
      return adminReply({ error: 'Could not count the feature usage' }, 500)
    }
    return adminReply(usage)
  } catch (error) {
    console.error('Error in GET /api/admin/feature-usage:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
