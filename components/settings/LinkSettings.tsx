'use client'

import { useState } from 'react'
import { MapPin, Music } from 'lucide-react'
import { FieldError } from '@/components/ui/form'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { useLinkServices } from '@/components/links/LinkServices'
import { LINK_SERVICES, type LinkKind, type LinkServices } from '@/lib/link-services'

const ROWS = [
  { kind: 'music', title: 'Music', about: 'Artists and releases open here first.', icon: Music },
  { kind: 'maps', title: 'Directions', about: 'Venues and directions open here first.', icon: MapPin },
] as const

/** Settings → Features: which music service and maps app links open first (FT-0286). Saved at once; the other one stays on every page. */
export function LinkSettings() {
  const { services, choose } = useLinkServices()
  const [failed, setFailed] = useState<LinkKind | null>(null)
  const change = async <K extends LinkKind>(kind: K, service: LinkServices[K]) => {
    setFailed(null)
    if (!await choose(kind, service)) setFailed(kind)
  }
  return (
    <section className="settings-section" aria-labelledby="link-services-title">
      <h3 id="link-services-title" className="settings-item-label">Open links with</h3>
      <ul className="settings-group">
        {ROWS.map(({ kind, title, about, icon: Icon }) => (
          <li key={kind} className="settings-item link-service-row">
            <span className="settings-item-icon" aria-hidden="true"><Icon /></span>
            <div className="settings-item-text">
              <span className="settings-item-title">{title}</span>
              <span className="settings-item-body">{about}</span>
            </div>
            <SegmentedControl label={`Preferred service: ${title}`} value={services[kind]} onValueChange={(service) => void change(kind, service)}
              options={LINK_SERVICES[kind].map(({ id, label }) => ({ value: id, label }))} />
            {failed === kind && <div className="settings-error"><FieldError>Your choice could not be saved. Try again.</FieldError></div>}
          </li>
        ))}
      </ul>
      <p className="settings-note">The other one is always there too.</p>
    </section>
  )
}
