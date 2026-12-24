import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { GET as readProfile } from '@/app/api/profile/route'
import SettingsWorkspace from '@/components/settings/SettingsWorkspace'
import { PageAnswers } from '@/lib/page-answers.server'
import { sectionTitle } from '@/lib/page-title'

export const metadata: Metadata = { title: sectionTitle('Settings') }

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <PageAnswers reads={[{ url: '/api/profile', handler: readProfile }]}>
      <SettingsWorkspace>{children}</SettingsWorkspace>
    </PageAnswers>
  )
}
