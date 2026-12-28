import type { ReactNode } from 'react'
import { ProfileShell } from '@/components/ProfileShell'
import { placeHref, type Shown } from '@/components/studio/StudioHost'
import './studio.css'

/** A page below Studio: a title bar with the way back to what it belongs to, and no tabs. */
export const StudioShell = ({ title, from, actions, children }: { title: string; from: Shown; actions?: ReactNode; children: ReactNode }) => (
  <ProfileShell kind="settings" title={title} parent={{ href: placeHref({ at: 'studio', shown: from }), label: 'Studio' }} actions={actions} mainClassName="st-main">{children}</ProfileShell>
)
