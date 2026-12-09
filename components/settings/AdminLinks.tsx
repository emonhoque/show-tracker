import Link from 'next/link'
import { ChevronRight, Disc3, FileUp, History, Layers, Mic2, Shield, UserRoundPlus } from 'lucide-react'
import { administrationSections } from '@/lib/settings-sections'

// Administrative destinations. Each is also protected server-side; this list only decides what an administrator sees,
// and the page renders it for administrators only.
const icons = { registration: UserRoundPlus, 'secret-badges': Shield, 'bulk-import': FileUp, 'artist-management': Mic2, 'release-management': Disc3, 'group-management': Layers, 'audit-log': History }

export function AdminLinks() {
  return (
    <ul className="settings-rows">
      {administrationSections.map(({ id, href, label, summary }) => {
        const Icon = icons[id]
        return (
        <li key={href}>
          <Link href={href} className="settings-row">
            <span className="settings-row-icon" aria-hidden="true"><Icon /></span>
            <span className="settings-row-text">
              <span className="settings-row-label">{label}</span>
              <span className="settings-row-desc">{summary}</span>
            </span>
            <ChevronRight aria-hidden="true" className="settings-row-chevron" />
          </Link>
        </li>
        )
      })}
    </ul>
  )
}
