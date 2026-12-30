import { NextRequest } from 'next/server'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { isTicketLinkFlag, queryObject, showDirectoryQuery, type ShowDirectoryPage } from '@/lib/admin-directories'
import { idsWithFlag, readTicketLinks } from '@/lib/ticket-link-review.server'
import { ticketLinkNote } from '@/lib/ticket-link-review'

// MAINT-22 (22A): one page of the Show Management directory. For whoever may manage shows, checked here and again inside
// public.admin_show_directory (MIG-164), which runs on the person's own session (SECURITY INVOKER): row-level
// security applies and nothing is elevated. Read-only; bounded to 100 rows a page.
// FT-0239: a ticket link filter is worked out here by the review that Data Management counts with; the function then searches,
// sorts and pages the shows it names ('listed'). A database without that filter refuses it instead of listing everything.

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const session = await permissionSession('shows.manage')
    if (!session.ok) return session.response
    const parsed = showDirectoryQuery.safeParse(queryObject(new URL(request.url).searchParams))
    if (!parsed.success) return adminReply({ error: 'Invalid directory request' }, 400)
    const { flag, ...filters } = parsed.data
    const review = isTicketLinkFlag(flag) ? await readTicketLinks(session.supabase) : null
    const { data, error } = await session.supabase.rpc('admin_show_directory',
      { p: review && isTicketLinkFlag(flag) ? { ...filters, flag: 'listed', ids: idsWithFlag(review, flag) } : parsed.data })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'You don’t have permission to manage shows.' }, 403)
      if (error.code === '22023') return adminReply({ error: 'Invalid directory request' }, 400)
      console.error('Error reading the show directory:', error.code ?? 'unexpected')
      return adminReply({ error: 'Could not load shows' }, 500)
    }
    if (!review) return adminReply(data)
    const page = data as ShowDirectoryPage
    return adminReply({ ...page, shows: page.shows.map((show) => {
      const [listed, finding] = [review.shows.get(show.id), review.findings.get(show.id)]
      return listed && finding ? { ...show, ticket_link: ticketLinkNote(listed, finding) } : show
    }) })
  } catch (error) {
    console.error('Error in GET /api/shows/directory:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
