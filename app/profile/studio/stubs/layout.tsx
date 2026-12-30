import { requireStudioPart } from '@/lib/studio/server/access.server'

export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireStudioPart('ticket_stubs')
  return children
}
