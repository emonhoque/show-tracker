'use client'

import { useMemo, useState } from 'react'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SearchField } from '@/components/ui/search-field'
import { usePeople } from '@/components/admin/access'
import type { FeaturePerson } from '@/lib/feature-admin'
import { matchesSearch } from '@/lib/search'

/** Which members a feature is for. Who was selected when it opened stands first, so the list never moves under a press. Nothing is saved here. */
export function MembersDialog({ label, note, selected, onDone, onClose }: { label: string; /** What else a member needs. */ note?: string; selected: readonly FeaturePerson[]; onDone: (people: FeaturePerson[]) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const [first] = useState(selected)
  const [chosen, setChosen] = useState<readonly FeaturePerson[]>(selected)
  const found = usePeople(text)
  const people = useMemo(() => {
    const before = first.filter((one) => matchesSearch([one.name, one.username], text))
    return [...before, ...(found.people ?? []).filter(({ id }) => !first.some((one) => one.id === id))]
  }, [first, found.people, text])
  const toggle = (person: FeaturePerson, on: boolean) => setChosen((now) => (on ? [...now, person] : now.filter(({ id }) => id !== person.id)))
  const left = found.total - (found.people?.length ?? 0)
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="picker">
        <DialogHeader>
          <DialogTitle>Select members</DialogTitle>
          <DialogDescription>{label}.{note && ` ${note}`}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <SearchField label="Search members" value={text} onValueChange={setText} />
          <ul className="access-pick" aria-busy={found.loading || undefined}>
            {people.map((person) => (
              <li key={person.id}>
                <label data-focus-proxy="">
                  <input type="checkbox" checked={chosen.some(({ id }) => id === person.id)} disabled={!person.active && ![...first, ...chosen].some(({ id }) => id === person.id)} onChange={(event) => toggle(person, event.target.checked)} />
                  <Avatar name={person.name} url={person.avatar_url} size={36} className="text-xs" />
                  <span>{person.name}<small>{person.active ? person.username && `@${person.username}` : 'Suspended'}</small></span>
                </label>
              </li>
            ))}
          </ul>
          {found.error ? <p role="alert" className="settings-error">{found.error} <Button type="button" variant="link" onClick={found.more}>Try again</Button></p>
            : people.length === 0 ? <p className="access-empty" role="status">{found.loading ? 'Loading members…' : 'No members found.'}</p>
              : left > 0 && found.text === text.trim() && <Button type="button" variant="outline" className="mt-2 w-full" loading={found.loading} onClick={found.more}>Show more</Button>}
        </DialogBody>
        <DialogFooter>
          <p className="access-pick-count" role="status">{chosen.length} selected</p>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={chosen.length === 0} onClick={() => onDone([...chosen])}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
