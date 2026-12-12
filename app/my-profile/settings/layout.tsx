import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import SettingsWorkspace from '@/components/settings/SettingsWorkspace'
import { sectionTitle } from '@/lib/page-title'

export const metadata: Metadata = { title: sectionTitle('Settings') }

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return <SettingsWorkspace>{children}</SettingsWorkspace>
}
