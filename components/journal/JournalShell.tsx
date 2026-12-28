import type { ReactNode } from 'react'
import { ProfileShell } from '@/components/ProfileShell'
import './journal.css'

/** A page below the Journal: a title bar with the way back to it, and no tabs. */
export const JournalShell = ({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) => (
  <ProfileShell kind="settings" title={title} parent={{ href: '/profile/journal', label: 'Journal' }} actions={actions} mainClassName="jg-main">{children}</ProfileShell>
)
