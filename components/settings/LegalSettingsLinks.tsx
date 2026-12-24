import Link from '@/components/PressLink'
import { ChevronRight, FileText, Shield } from 'lucide-react'

// Settings → Privacy (FC-041): the public Privacy Policy and Terms of Service. Members reach them here; signed-out
// visitors reach them from the sign-in screens.
const documents = [
  { href: '/privacy', label: 'Privacy Policy', summary: 'What Show Tracker collects and who can see it.', Icon: Shield },
  { href: '/terms', label: 'Terms of Service', summary: 'The rules for using Show Tracker.', Icon: FileText },
] as const

export function LegalSettingsLinks() {
  return (
    <section aria-labelledby="settings-legal-heading" className="settings-legal">
      <h3 id="settings-legal-heading" className="settings-section-title">Legal</h3>
      <ul className="settings-rows">
        {documents.map(({ href, label, summary, Icon }) => (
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
        ))}
      </ul>
    </section>
  )
}
