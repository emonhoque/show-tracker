'use client'

import { useState } from 'react'
import { Bell, BellOff, Check, MoreHorizontal, Plus, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { IdentityThumb } from '@/components/ui/identity-row'
import '@/components/bucket-list/bucket-list.css'

// "Your bucket list", interactive (WS-L): the list rows with the Bucket list page's own styles, on made-up artists. Adding, alerts,
// removing and "going to the show" change this component's state only.
interface Entry { name: string; alerts: boolean; show: string | null; seen: boolean }
const CHOICES = ['Example Band', 'Fixture Collective', 'Sample Duo']
const START: Entry[] = [{ name: 'Demo Orchestra', alerts: false, show: 'Sat Mar 6 · Example Hall', seen: false }]

export function BucketListDemo() {
  const [entries, setEntries] = useState<Entry[]>(START)
  const listed = new Set(entries.map((entry) => entry.name))
  const open = entries.filter((entry) => !entry.seen)
  const done = entries.filter((entry) => entry.seen)
  const set = (name: string, change: Partial<Entry>) => setEntries((list) => list.map((entry) => (entry.name === name ? { ...entry, ...change } : entry)))
  const row = (entry: Entry) => (
    <li key={entry.name} className="bucket-row">
      <IdentityThumb />
      <div className="bucket-main">
        <p className="bucket-title"><span className="bucket-name">{entry.name}</span>
          {!entry.seen && entry.alerts && <Badge variant="outline"><Bell aria-hidden="true" />Alerts on</Badge>}</p>
        {entry.seen ? <p className="bucket-note"><Check aria-hidden="true" /> Seen after you listed them</p>
          : entry.show ? <p className="bucket-note">{entry.show}</p> : <p className="bucket-note">No upcoming show yet.</p>}
        {!entry.seen && entry.show && <Button type="button" variant="outline" size="sm" className="mt-1 w-fit" onClick={() => set(entry.name, { seen: true })}>I went to this show</Button>}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={`More options for ${entry.name}`} size="icon" variant="ghost"><MoreHorizontal aria-hidden="true" /></IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {!entry.seen && (
            <DropdownMenuItem onSelect={() => set(entry.name, { alerts: !entry.alerts })}>
              {entry.alerts ? <><BellOff />Turn off alerts</> : <><Bell />Alert me about new shows</>}
            </DropdownMenuItem>
          )}
          {!entry.seen && <DropdownMenuSeparator />}
          <DropdownMenuItem variant="destructive" onSelect={() => setEntries((list) => list.filter((candidate) => candidate.name !== entry.name))}><Trash2 />Remove from bucket list</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  )
  return (
    <div className="explore-demo-body bucket-list">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Artists to add">
        {CHOICES.map((name) => (
          <Button key={name} type="button" size="sm" variant="outline" disabled={listed.has(name)}
            onClick={() => setEntries((list) => [...list, { name, alerts: false, show: null, seen: false }])}><Plus aria-hidden="true" />{name}</Button>
        ))}
      </div>
      {open.length > 0 && <><h3 className="bucket-heading">Still to see</h3><ul className="bucket-entries">{open.map(row)}</ul></>}
      {done.length > 0 && <><h3 className="bucket-heading">Seen</h3><ul className="bucket-entries">{done.map(row)}</ul></>}
      {entries.length === 0 && <p className="explore-demo-meta">Nothing on your list. Add an artist above.</p>}
      <Button type="button" variant="ghost" className="w-fit" onClick={() => setEntries(START)}>Reset demo</Button>
    </div>
  )
}
