'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { IdentityList, IdentityRow } from '@/components/ui/identity-row'
import { SearchField } from '@/components/ui/search-field'
import type { AccessPerson } from '@/app/api/admin/access/route'
import { findPeople, TRY_AGAIN } from '@/components/admin/access'
import { failureText } from '@/lib/failure-text'

/** Finds one member by name. `without`: people it does not offer, with the reason shown instead of a button. */
export function PersonPicker({ title, description, without, action, onPick, onClose, error, busy = false }: {
  title: string
  description?: ReactNode
  without: (person: AccessPerson) => string | null
  action: string
  onPick: (person: AccessPerson) => void
  onClose: () => void
  error?: string
  busy?: boolean
}) {
  const [text, setText] = useState('')
  const [found, setFound] = useState<{ people: AccessPerson[] } | { failed: string } | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const request = new AbortController()
    const wait = window.setTimeout(() => {
      findPeople(text, request.signal).then((people) => { if (!request.signal.aborted) setFound({ people }) })
        .catch((caught) => { if (!request.signal.aborted) setFound({ failed: failureText(caught, TRY_AGAIN) }) })
    }, text ? 200 : 0)
    return () => { window.clearTimeout(wait); request.abort() }
  }, [text, attempt])
  const people = found && 'people' in found ? found.people : null
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="form" busy={busy}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <DialogBody>
          <SearchField label="Search members" placeholder="Search by name" value={text} onValueChange={setText} />
          <p role="status" className="sr-only">{people ? `${people.length} ${people.length === 1 ? 'member' : 'members'} found` : ''}</p>
          {found && 'failed' in found && <p role="alert" className="settings-error">{found.failed} <Button type="button" variant="link" onClick={() => { setFound(null); setAttempt((n) => n + 1) }}>Try again</Button></p>}
          {people?.length === 0 && <p className="admin-card-lede">Nobody has a name like that.</p>}
          {people && people.length > 0 && (
            <IdentityList>
              {people.map((person) => {
                const reason = without(person)
                return (
                  <IdentityRow key={person.id} thumb={<Avatar name={person.name} url={person.avatar_url} size={36} className="text-xs" />} title={person.name}
                    meta={reason ?? (person.username ? `@${person.username}` : undefined)}
                    actions={!reason && <Button type="button" variant="outline" disabled={busy} aria-label={`${action} ${person.name}`} onClick={() => onPick(person)}>{action}</Button>} />
                )
              })}
            </IdentityList>
          )}
        </DialogBody>
        <DialogFooter error={error}><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
