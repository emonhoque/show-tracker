import type { ReactNode } from 'react'
import SettingsWorkspace from '@/components/settings/SettingsWorkspace'

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return <SettingsWorkspace>{children}</SettingsWorkspace>
}
