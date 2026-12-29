'use client'

import { Button } from '@/components/ui/button'
import type { AccessStatus, PersonWithPermissions } from '@/app/api/admin/access/route'
import { grantableAreas, type PermissionText } from '@/lib/permissions'

/** The other way round: for each area what its permissions mean, and who has them. */
export function AccessAreas({ status, onOpen }: { status: AccessStatus; onOpen: (member: string) => void }) {
  const having = ({ permission }: PermissionText) => status.people.filter((person) => person.permissions.some((held) => held.permission === permission))
  return (
    <div className="grid gap-3">
      <p className="admin-card-lede">Full administrators can do all of it, and are not listed.</p>
      <ul className="admin-cards">
        {grantableAreas(status.grantable).map((area) => (
          <li key={area.id} className="admin-card">
            <h3 className="admin-card-title">{area.label}</h3>
            <Holders text={area.manage} people={having(area.manage)} onOpen={onOpen} />
            {area.stronger && <Holders strong text={area.stronger} people={having(area.stronger)} onOpen={onOpen} />}
            {area.not && <p className="admin-card-lede">{area.not}</p>}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Holders({ text, people, strong = false, onOpen }: { text: PermissionText; people: PersonWithPermissions[]; strong?: boolean; onOpen: (member: string) => void }) {
  return (
    <section className="access-permission" data-strong={strong ? '' : undefined} aria-label={text.label}>
      <h4>{text.label}</h4>
      <p className="admin-card-lede">Can {text.can}.{text.sees ? ` Sees ${text.sees}.` : ''}</p>
      {people.length === 0 ? <p className="access-nobody">Nobody.</p> : (
        <ul className="access-holders">
          {people.map((person) => (
            <li key={person.id}><Button type="button" variant="outline" onClick={() => onOpen(person.id)}>{person.name}<span className="sr-only">, open</span>{!person.active && ' (suspended)'}</Button></li>
          ))}
        </ul>
      )}
    </section>
  )
}
