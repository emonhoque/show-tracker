'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Award, Bell, ChevronsLeftRight, BellOff, BellRing, CalendarClock, CheckCheck, ClipboardCheck, FlaskConical, Inbox, ListChecks, MoreHorizontal, Music, RotateCcw, Settings, X,
  type LucideIcon,
} from 'lucide-react'
import { useNotifications } from '@/components/notifications/NotificationsProvider'
import { SwipeRow } from '@/components/notifications/SwipeRow'
import { UndoNotice } from '@/components/notifications/UndoNotice'
import { Alert } from '@/components/ui/alert'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { MEMBER_CATEGORIES } from '@/lib/notifications/categories'
import { emptyCenterText } from '@/lib/notifications/availability'
import type { FeedItem } from '@/lib/notifications/feed'
import { groupByDay, timeOnRow } from '@/lib/notifications/groups'
import { contextLine, messageLine } from '@/lib/notifications/row-text'
import { useIsClient } from '@/lib/hooks/browser-state'

/*
 * The Notification Center (FT-0227): everything the member was told, as a day-by-day timeline, newest first. Unread rows are
 * marked by a dot, a heavier title and a tinted surface, and say "Unread" to assistive technology, so colour is never the only
 * signal. The whole row opens what the notification is about; each one still says why the member received it. Marking read,
 * unread or dismissed never changes where it links. Dismissed notifications are kept under "Dismissed" until retention removes
 * them (90 days). Actions save at once and put the row back when a save fails.
 *
 * V2.2 WS-B (FT-0344): the page follows the V2.1.6 language (bare category icons, plain day headings, one bordered group per day);
 * on a touch screen a row can be swiped (left dismisses, right marks read or unread; `SwipeRow`), the row's buttons remain the
 * equivalent for everyone, and a dismissal, a read change or "Mark all read" can be undone for six seconds. Undo is a second,
 * guarded change that names the stamp and rows of the first (app/api/notifications/route.ts), so it puts back exactly what was
 * changed and leaves anything changed since alone.
 */

type Filter = 'all' | 'unread' | 'dismissed'
interface Page { items: FeedItem[]; unread: number; nextBefore: string | null; scheduled?: boolean }
/** The answer to a saved change: the stamp and the rows it touched, which Undo names. */
interface Saved { updated: number; unread?: number; at?: string; ids?: string[] }

const HINT_KEY = 'show-tracker-notification-swipe-hint'

const CATEGORY_ICON: Record<string, LucideIcon> = {
  show_changes: CalendarClock, show_reminders: BellRing, achievements: Award, attendance_review: ClipboardCheck,
  festival_schedule: Music, bucket_list: ListChecks, system: FlaskConical,
}

export function NotificationCenter() {
  const mounted = useIsClient()
  const router = useRouter()
  const { setUnread: setSharedUnread } = useNotifications()
  // The page counts from its own responses (the account menu's count is kept in step), so it never depends on the shared poller being on.
  const [unread, setCount] = useState(0)
  const setUnread = useCallback((count: number) => { setCount(count); setSharedUnread(count) }, [setSharedUnread])
  const [filter, setFilter] = useState<Filter>('all')
  const [category, setCategory] = useState('')
  const [items, setItems] = useState<FeedItem[] | null>(null)
  const [nextBefore, setNextBefore] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [announce, setAnnounce] = useState('')
  const [undo, setUndo] = useState<{ key: number; message: string; run: () => Promise<Saved | null> } | null>(null)
  const [undoing, setUndoing] = useState(false)
  const focusAfter = useRef<string | null>(null)
  const undoCount = useRef(0)
  // The row whose press-and-hold menu is open: the touch screen's alternative to a swipe, needing no permanent button.
  const [menuId, setMenuId] = useState<string | null>(null)
  const menuReady = useRef(false)
  // The menu appears under the resting finger, and letting go sends a click to whatever is there: a click this soon is that one, not a choice.
  const choose = (run: () => void) => { if (!menuReady.current) return; setMenuId(null); run() }
  // The swipe hint (shown on touch screens only, by CSS) stays until the member has swiped once or closed it; kept on this device.
  const [hintSeen, setHintSeen] = useState(true)
  useEffect(() => { queueMicrotask(() => { try { setHintSeen(localStorage.getItem(HINT_KEY) === '1') } catch { setHintSeen(false) } }) }, [])
  const seeHint = () => { setHintSeen(true); try { localStorage.setItem(HINT_KEY, '1') } catch { /* private mode: it shows again next visit */ } }
  // The list as it is now, for a change that runs later (Undo was made when the list was another one).
  const latest = useRef<FeedItem[] | null>(null)
  useEffect(() => { latest.current = items })
  const pageRef = useRef<HTMLElement>(null)
  const [attempt, setAttempt] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  // Whether scheduled notifications run, from the server (availability.ts); the empty state only mentions what can arrive.
  const [scheduled, setScheduled] = useState(false)
  const request = useRef<AbortController | null>(null)

  const query = useCallback((before?: string) => {
    const params = new URLSearchParams({ filter, limit: '25' })
    if (category) params.set('category', category)
    if (before) params.set('before', before)
    return `/api/notifications?${params}`
  }, [filter, category])

  useEffect(() => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    queueMicrotask(async () => {
      try {
        const response = await fetch(query(), { cache: 'no-store', signal: controller.signal })
        if (response.status === 401) { router.push('/auth/login'); return }
        if (!response.ok) throw new Error('Could not load')
        const page = await response.json() as Page
        if (controller.signal.aborted) return
        setItems(page.items); setNextBefore(page.nextBefore); setUnread(page.unread); setScheduled(page.scheduled === true); setFailed(false); setNow(Date.now())
      } catch {
        if (!controller.signal.aborted) setFailed(true)
      }
    })
    return () => controller.abort()
  }, [query, attempt, router, setUnread])

  // A new view is a new list, so an Undo and an open menu that belonged to the old one go with it.
  const change = (next: Filter) => { setItems(null); setFailed(false); setUndo(null); setMenuId(null); setFilter(next) }
  const changeCategory = (next: string) => { if (next === category) return; setItems(null); setFailed(false); setUndo(null); setMenuId(null); setCategory(next) }

  useEffect(() => {
    if (!menuId) return
    document.querySelector<HTMLElement>(`[data-notification-id="${menuId}"] [role="menuitem"]`)?.focus({ preventScroll: true })
    const outside = (event: Event) => { if (!(event.target as Element | null)?.closest?.('.notification-menu, .notification-more')) setMenuId(null) }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setMenuId(null)
      document.querySelector<HTMLElement>(`[data-notification-id="${menuId}"] .notification-more`)?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape) }
  }, [menuId])

  useEffect(() => {
    const target = focusAfter.current
    if (!target) return
    focusAfter.current = null
    const next = target === 'page' ? pageRef.current : document.querySelector<HTMLElement>(`[data-notification-id="${target}"] .notification-title`)
    next?.focus({ preventScroll: true })
  }, [items])

  const more = async () => {
    if (!nextBefore || loadingMore) return
    setLoadingMore(true)
    try {
      const response = await fetch(query(nextBefore), { cache: 'no-store' })
      if (!response.ok) throw new Error('Could not load')
      const page = await response.json() as Page
      setItems((current) => [...(current ?? []), ...page.items.filter((item) => !(current ?? []).some((existing) => existing.id === item.id))])
      setNextBefore(page.nextBefore); setUnread(page.unread)
    } catch {
      setMessage('More notifications could not be loaded. Try again.')
    } finally {
      setLoadingMore(false)
    }
  }

  /** Sends one change; the list is updated first and put back if the server refuses it. */
  const commit = async (body: Record<string, unknown>, apply: (list: FeedItem[]) => FeedItem[], keepalive = false): Promise<Saved | null> => {
    const previous = latest.current
    setItems((current) => apply(current ?? []))
    setBusy(true); setMessage('')
    try {
      const response = await fetch('/api/notifications', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, keepalive, body: JSON.stringify(body) })
      const saved = await response.json().catch(() => ({})) as Saved & { error?: string }
      if (!response.ok) throw new Error(saved.error || 'Could not save.')
      if (typeof saved.unread === 'number') setUnread(saved.unread)
      return saved
    } catch (error) {
      setItems(previous)
      setMessage(error instanceof Error ? error.message : 'Your notifications could not be updated. Try again.')
      return null
    } finally {
      setBusy(false)
    }
  }

  const offerUndo = (text: string, run: () => Promise<Saved | null>, announcement: string) => {
    setAnnounce(announcement)
    undoCount.current += 1
    setUndo({ key: undoCount.current, message: text, run })
  }
  const runUndo = async () => {
    const pending = undo
    if (!pending || undoing) return
    setUndoing(true)
    const saved = await pending.run()
    setUndoing(false); setUndo(null)
    setAnnounce(saved ? 'Undone.' : 'Could not undo. Try again.')
  }

  /** Puts rows back into the list in their place (newest first), replacing a row that is still there. */
  const reinstate = (list: FeedItem[], restored: FeedItem[]) => {
    const ids = new Set(restored.map((item) => item.id))
    return [...list.filter((item) => !ids.has(item.id)), ...restored].sort((x, y) => (x.at === y.at ? (x.id < y.id ? 1 : -1) : x.at < y.at ? 1 : -1))
  }

  /** Where keyboard focus goes when a row leaves the list: the next row, else the one before, else the page. */
  const focusFrom = (id: string) => {
    const list = items ?? []
    const index = list.findIndex((item) => item.id === id)
    focusAfter.current = list[index + 1]?.id ?? list[index - 1]?.id ?? 'page'
  }

  const markRead = async (item: FeedItem) => {
    const leaves = filter === 'unread'
    if (leaves) focusFrom(item.id)
    const saved = await commit({ action: 'read', ids: [item.id] }, (list) => (leaves ? list.filter((row) => row.id !== item.id) : list.map((row) => (row.id === item.id ? { ...row, read: true } : row))))
    if (saved?.at && saved.ids?.includes(item.id)) {
      offerUndo('Marked as read', () => commit({ action: 'unread', ids: [item.id], if_read_at: saved.at }, (list) => reinstate(list, [{ ...item, read: false }])), `Marked as read: ${item.title}. Undo is available.`)
    }
  }
  const markUnread = async (item: FeedItem) => {
    const saved = await commit({ action: 'unread', ids: [item.id] }, (list) => list.map((row) => (row.id === item.id ? { ...row, read: false } : row)))
    if (saved?.ids?.includes(item.id)) {
      offerUndo('Marked as unread', () => commit({ action: 'read', ids: [item.id] }, (list) => reinstate(list, [{ ...item, read: true }])), `Marked as unread: ${item.title}. Undo is available.`)
    }
  }
  const toggleRead = (item: FeedItem) => (item.read ? markUnread(item) : markRead(item))
  const dismiss = async (item: FeedItem) => {
    focusFrom(item.id)
    const saved = await commit({ action: 'dismiss', ids: [item.id] }, (list) => list.filter((row) => row.id !== item.id))
    if (saved?.at && saved.ids?.includes(item.id)) {
      // Dismissing also marked an unread row read; Undo clears that mark too, but only the one the dismissal made.
      const body = item.read ? { action: 'restore', ids: [item.id], if_dismissed_at: saved.at } : { action: 'restore', ids: [item.id], if_dismissed_at: saved.at, if_read_at: saved.at, unread: true }
      offerUndo('Dismissed', () => commit(body, (list) => reinstate(list, [{ ...item, dismissed: false }])), `Dismissed: ${item.title}. Undo is available.`)
    }
  }
  const restore = (item: FeedItem) => commit({ action: 'restore', ids: [item.id] }, (list) => list.filter((row) => row.id !== item.id))
  const markAllRead = async () => {
    const unreadRows = (items ?? []).filter((item) => !item.read)
    const saved = await commit({ action: 'read', all: true }, (list) => (filter === 'unread' ? [] : list.map((row) => ({ ...row, read: true }))))
    if (saved?.at && saved.updated > 0) {
      // Undo names the stamp, not a list, so it also reaches the notifications that were not loaded on this page.
      offerUndo(saved.updated === 1 ? 'Marked 1 notification as read' : `Marked ${saved.updated} notifications as read`,
        () => commit({ action: 'unread', all: true, if_read_at: saved.at }, (list) => reinstate(list, unreadRows.map((item) => ({ ...item, read: false })))),
        `Marked ${saved.updated} as read. Undo is available.`)
    }
  }
  const open = (item: FeedItem) => { if (!item.read) void commit({ action: 'read', ids: [item.id] }, (list) => list.map((row) => (row.id === item.id ? { ...row, read: true } : row)), true) }

  let content: React.ReactNode
  if (!mounted || (!items && !failed)) {
    content = (
      <div aria-label="Loading notifications" className="notification-skeleton">
        <Skeleton className="h-4 w-20" />
        <div className="notification-group-card">
          {[0, 1, 2].map((row) => (
            <div key={row} className="notification-skeleton-row">
              <Skeleton className="size-10 rounded-full" />
              <div className="grid flex-1 gap-2"><Skeleton className="h-4 w-3/5" /><Skeleton className="h-3.5 w-4/5" /></div>
            </div>
          ))}
        </div>
      </div>
    )
  } else if (failed) {
    content = <ErrorState title="Could not load your notifications" onRetry={() => { setItems(null); setFailed(false); setAttempt((count) => count + 1) }} />
  } else if (!items?.length) {
    content = filter === 'dismissed'
      ? <EmptyState icon={Inbox} title="Nothing dismissed" description="Notifications you dismiss are kept here for 90 days." />
      : filter === 'unread'
        ? <EmptyState icon={CheckCheck} title="You are all caught up" description="New notifications appear here and in the account menu." />
        : category
          ? <EmptyState icon={BellOff} title="Nothing in this category" description="Choose another category, or show all of them."
            actionLabel="Show all categories" onAction={() => changeCategory('')} />
          : <EmptyState icon={BellOff} title="No notifications yet" description={emptyCenterText(scheduled)}
            actionLabel="Notification settings" onAction={() => router.push('/profile/settings/notifications')} />
  } else {
    content = (
      <>
        {!hintSeen && filter !== 'dismissed' && (
          <div className="notification-hint">
            <ChevronsLeftRight aria-hidden="true" />
            <p>Swipe a notification left to dismiss it, or right to mark it read or unread. Pressing and holding one shows the same choices.</p>
            <IconButton label="Hide this tip" size="icon-sm" onClick={seeHint}><X /></IconButton>
          </div>
        )}
        {filter === 'dismissed' && <p className="notification-lead">Dismissed notifications are kept for 90 days, then removed.</p>}
        <div className="notification-timeline motion-arrive">
          {groupByDay(items, now).map((group) => (
            <section key={group.key} aria-labelledby={`notification-day-${group.key}`} className="notification-group">
              <h2 id={`notification-day-${group.key}`} className="notification-day">{group.label}</h2>
              <ul className="notification-group-card" aria-label={`Notifications, ${group.label}`}>
                {group.items.map((item) => {
                  const Icon = CATEGORY_ICON[item.category] ?? Bell
                  const ReadIcon = item.read ? Bell : CheckCheck
                  const readLabel = item.read ? 'Mark unread' : 'Mark read'
                  return (
                    <SwipeRow key={item.id} className="notification-item" surfaceClassName="notification-surface" data-notification-id={item.id} data-read={item.read} data-dismissed={item.dismissed}
                      disabled={busy || item.dismissed}
                      onLongPress={item.dismissed ? undefined : () => { menuReady.current = false; window.setTimeout(() => { menuReady.current = true }, 450); setMenuId(item.id) }}
                      left={item.dismissed ? undefined : { label: 'Dismiss', icon: <X />, removes: true, onCommit: () => { seeHint(); void dismiss(item) } }}
                      right={item.dismissed ? undefined : { label: readLabel, icon: <ReadIcon />, removes: filter === 'unread' && !item.read, onCommit: () => { seeHint(); void toggleRead(item) } }}>
                      <span className="notification-icon" aria-hidden="true"><Icon /></span>
                      <div className="notification-text">
                        <div className="notification-heading-row">
                          <Link href={item.url} onClick={() => open(item)} className="notification-title">
                            {!item.read && <span className="sr-only">Unread: </span>}{item.title}
                          </Link>
                          <span className="notification-trailing">
                            <time dateTime={item.at} className="notification-time">{timeOnRow(item.at, now)}</time>
                            {!item.read && <span className="notification-dot" aria-hidden="true" />}
                            {/* Always visible, so touch, keyboard and switch users have the actions without swiping or pressing and holding (WS-Q, Q-02). */}
                            {!item.dismissed && (
                              <IconButton type="button" variant="ghost" className="notification-more" label={`Actions: ${item.title}`} title="Actions" aria-haspopup="menu" aria-expanded={menuId === item.id}
                                disabled={busy} onClick={() => { menuReady.current = true; setMenuId((current) => (current === item.id ? null : item.id)) }}>
                                <MoreHorizontal aria-hidden="true" />
                              </IconButton>
                            )}
                          </span>
                        </div>
                        {messageLine(item) && <p className="notification-body">{messageLine(item)}</p>}
                        {contextLine(item) && <p className="notification-reason">{contextLine(item)}</p>}
                      </div>
                      {menuId === item.id && (
                        <div role="menu" aria-label={`Actions: ${item.title}`} className="notification-menu">
                          <button type="button" role="menuitem" onClick={() => choose(() => void toggleRead(item))}><ReadIcon aria-hidden="true" />{readLabel}</button>
                          <button type="button" role="menuitem" onClick={() => choose(() => void dismiss(item))}><X aria-hidden="true" />Dismiss</button>
                        </div>
                      )}
                      <div className="notification-actions" data-always={item.dismissed || undefined}>
                        {item.dismissed ? (
                          <Button variant="ghost" size="sm" aria-label={`Restore: ${item.title}`} title="Restore" disabled={busy} onClick={() => restore(item)}>
                            <RotateCcw aria-hidden="true" /><span className="notification-action-label">Restore</span>
                          </Button>
                        ) : (
                          <>
                            <Button variant="ghost" size="sm" aria-label={`${readLabel}: ${item.title}`} title={readLabel} disabled={busy} onClick={() => void toggleRead(item)}>
                              <ReadIcon aria-hidden="true" /><span className="notification-action-label">{readLabel}</span>
                            </Button>
                            <Button variant="ghost" size="sm" aria-label={`Dismiss: ${item.title}`} title="Dismiss" disabled={busy} onClick={() => void dismiss(item)}>
                              <X aria-hidden="true" /><span className="notification-action-label">Dismiss</span>
                            </Button>
                          </>
                        )}
                      </div>
                    </SwipeRow>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
        {nextBefore && <div className="notification-more"><Button variant="outline" loading={loadingMore} onClick={more}>Show older</Button></div>}
      </>
    )
  }

  return (
    <main id="main-content" ref={pageRef} tabIndex={-1} className="show-page notification-page">
      <header className="app-page-header mb-4">
        <div className="notification-title-block">
          <h1 className="notification-heading">Notifications</h1>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {filter !== 'dismissed' && unread > 0 && (
            <Button variant="outline" disabled={busy} onClick={() => void markAllRead()}><CheckCheck aria-hidden="true" />Mark all read</Button>
          )}
          <IconButton variant="outline" label="Notification settings" title="Notification settings" onClick={() => router.push('/profile/settings/notifications')}><Settings /></IconButton>
        </div>
      </header>
      <div className="notification-toolbar">
        <SegmentedControl<Filter> label="Show" value={filter} onValueChange={change} className="notification-filter"
          options={[{ value: 'all', label: 'All' }, { value: 'unread', label: unread ? `Unread (${unread > 99 ? '99+' : unread})` : 'Unread' }, { value: 'dismissed', label: 'Dismissed' }]} />
        <ChipGroup label="Category" scroll>
          <FilterChip selected={category === ''} onClick={() => changeCategory('')}>All categories</FilterChip>
          {MEMBER_CATEGORIES.map((entry) => {
            const Icon = CATEGORY_ICON[entry.id] ?? Bell
            return <FilterChip key={entry.id} selected={category === entry.id} icon={<Icon aria-hidden="true" />} onClick={() => changeCategory(entry.id)}>{entry.label}</FilterChip>
          })}
        </ChipGroup>
      </div>
      <p role="status" className="sr-only">{unread === 0 ? 'No unread notifications' : `${unread} unread notification${unread === 1 ? '' : 's'}`}</p>
      <p aria-live="polite" className="sr-only">{announce}</p>
      {message && <Alert tone="danger" className="notification-error">{message}</Alert>}
      {content}
      {undo && <UndoNotice key={undo.key} message={undo.message} working={undoing} onUndo={() => void runUndo()} onClose={() => setUndo(null)} />}
    </main>
  )
}
