import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { parseEmailLink } from '@/lib/auth/email-link'
import { safeNextPath } from '@/lib/auth/redirect'
import { ConfirmLinkForm } from './ConfirmLinkForm'

// `same-origin`, not the auth pages' `no-referrer`: under `no-referrer` a form sent before the page has loaded its
// scripts carries `Origin: null`, which the action's origin check refuses. The link still never leaves this origin.
export const metadata: Metadata = { title: 'Confirm Email Link', referrer: 'same-origin' }

/**
 * Where an Auth email link lands (templates link to {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=<type>).
 * Opening it reads the address bar and nothing else: no call reaches Auth, so a mail scanner or a link preview cannot
 * spend the one-time token. Pressing the button does (./actions.ts).
 */
export default async function ConfirmEmailLink({ searchParams }: PageProps<'/auth/confirm'>) {
  // Demo Mode (TD-01b): no sign-up, password or email flows; visitors choose a demo account on the sign-in page.
  if (isDemoMode()) redirect('/auth/login')
  const { token_hash, type, next } = await searchParams
  const link = parseEmailLink(token_hash, type)
  if (!link) redirect('/auth/login?error=link_invalid_or_expired')
  return <ConfirmLinkForm tokenHash={link.tokenHash} type={link.type} next={safeNextPath(typeof next === 'string' ? next : null)} />
}
