'use client'

import { useRef, useState } from 'react'
import { Bell, CheckCheck, MoreHorizontal, Music, Trophy, X } from 'lucide-react'
import { SwipeRow } from '@/components/notifications/SwipeRow'
import { UndoNotice } from '@/components/notifications/UndoNotice'
import { Button, IconButton } from '@/components/ui/button'
import '@/components/notifications/notifications.css'

// "The Notification Center", interactive (WS-L): the real swipe row and the Center's own styles, on three made-up notifications. Mark
// read, dismiss, undo and Reset demo change this component's state only; nothing is delivered or stored.
interface Row { id: string; title: string; body: string; reason: string; time: string; read: boolean; dismissed: boolean; kind: 'change' | 'badge' | 'bucket' }
const START: Row[] = [
  { id: 'a', title: 'Fixture Fest 2 moved', body: 'Doors are now at 7:30 PM.', reason: 'You are going to this show.', time: '9:12 AM', read: false, dismissed: false, kind: 'change' },
  { id: 'b', title: 'Badge unlocked: Double Digits', body: 'You have been to 10 shows.', reason: 'Achievements', time: '8:40 AM', read: false, dismissed: false, kind: 'badge' },
  { id: 'c', title: 'Example Band added a show', body: 'Saturday at Example Hall.', reason: 'On your bucket list.', time: 'Yesterday', read: true, dismissed: false, kind: 'bucket' },
]
const ICON = { change: Bell, badge: Trophy, bucket: Music }

export function NotificationsDemo() {
  const [rows, setRows] = useState<Row[]>(START)
  const [menu, setMenu] = useState<string | null>(null)
  const [undo, setUndo] = useState<{ id: string; key: number } | null>(null)
  const count = useRef(0)
  const patch = (id: string, change: Partial<Row>) => setRows((list) => list.map((row) => (row.id === id ? { ...row, ...change } : row)))
  const dismiss = (row: Row) => { patch(row.id, { dismissed: true }); setMenu(null); setUndo({ id: row.id, key: ++count.current }) }
  const visible = rows.filter((row) => !row.dismissed)
  return (
    <div className="explore-demo-body">
      <p className="explore-demo-meta">Swipe a row on a touch screen, or use its ⋯ button. Left dismisses, right marks read or unread.</p>
      {visible.length === 0 ? <p className="explore-demo-meta">Everything is dismissed. Choose Reset demo to start again.</p> : (
        <ul className="notification-group-card" aria-label="Example notifications">
          {visible.map((row) => {
            const Icon = ICON[row.kind]
            const ReadIcon = row.read ? Bell : CheckCheck
            const readLabel = row.read ? 'Mark unread' : 'Mark read'
            return (
              <SwipeRow key={row.id} className="notification-item" surfaceClassName="notification-surface" data-read={row.read} data-dismissed="false"
                left={{ label: 'Dismiss', icon: <X />, removes: true, onCommit: () => dismiss(row) }}
                right={{ label: readLabel, icon: <ReadIcon />, removes: false, onCommit: () => patch(row.id, { read: !row.read }) }}>
                <span className="notification-icon" aria-hidden="true"><Icon /></span>
                <div className="notification-text">
                  <div className="notification-heading-row">
                    <span className="notification-title">{!row.read && <span className="sr-only">Unread: </span>}{row.title}</span>
                    <span className="notification-trailing">
                      <time className="notification-time">{row.time}</time>
                      {!row.read && <span className="notification-dot" aria-hidden="true" />}
                      <IconButton type="button" variant="ghost" className="notification-more" label={`Actions: ${row.title}`} title="Actions" aria-haspopup="menu" aria-expanded={menu === row.id}
                        onClick={() => setMenu((current) => (current === row.id ? null : row.id))}><MoreHorizontal aria-hidden="true" /></IconButton>
                    </span>
                  </div>
                  <p className="notification-body">{row.body}</p>
                  <p className="notification-reason">{row.reason}</p>
                </div>
                {menu === row.id && (
                  <div role="menu" aria-label={`Actions: ${row.title}`} className="notification-menu">
                    <button type="button" role="menuitem" onClick={() => { patch(row.id, { read: !row.read }); setMenu(null) }}><ReadIcon aria-hidden="true" />{readLabel}</button>
                    <button type="button" role="menuitem" onClick={() => dismiss(row)}><X aria-hidden="true" />Dismiss</button>
                  </div>
                )}
              </SwipeRow>
            )
          })}
        </ul>
      )}
      <Button type="button" variant="ghost" className="w-fit" onClick={() => { setRows(START); setMenu(null); setUndo(null) }}>Reset demo</Button>
      {undo && <UndoNotice key={undo.key} message="Dismissed" working={false} onUndo={() => { patch(undo.id, { dismissed: false }); setUndo(null) }} onClose={() => setUndo(null)} />}
    </div>
  )
}
