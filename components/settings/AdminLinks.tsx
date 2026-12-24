import Link from '@/components/PressLink'
import { ChevronRight } from 'lucide-react'
import { administrationIcons } from '@/components/settings/admin-icons'
import { administrationByGroup } from '@/lib/settings-sections'

// Administrative destinations, grouped by category (MAINT-22, 22E). Each is also protected server-side; this list only
// decides what an administrator sees, and the page renders it for administrators only.
export function AdminLinks() {
  return (
    <div className="settings-admin-directory">
      {administrationByGroup().map((group) => (
        <section key={group.id} aria-labelledby={`settings-admin-directory-${group.id}`}>
          <h3 id={`settings-admin-directory-${group.id}`} className="settings-admin-group-label">{group.label}</h3>
          <ul className="settings-rows">
            {group.sections.map(({ id, href, label, summary }) => {
              const Icon = administrationIcons[id]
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
        </section>
      ))}
    </div>
  )
}
