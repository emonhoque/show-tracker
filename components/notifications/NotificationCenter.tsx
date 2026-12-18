'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Award, Bell, BellOff, BellRing, CalendarClock, CheckCheck, ClipboardCheck, FlaskConical, Inbox, ListChecks, Music, RotateCcw, Settings, X,
  type LucideIcon,
} from 'lucide-react'
import { useNotifications } from '@/components/notifications/NotificationsProvider'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup, FilterChip } from '@/components/ui/chip'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { MEMBER_CATEGORIES } from '@/lib/notifications/categories'
import { emptyCenterText } from '@/lib/notifications/availability'
import type { FeedItem } from '@/lib/notifications/feed'
import { groupByDay, timeOnRow } from '@/lib/notifications/groups'
import { useIsClient } from '@/lib/hooks/browser-state'

/*
 * The Notification Center (FT-0227): everything the member was told, as a day-by-day timeline, newest first. Unread rows are
 * marked by a dot, a heavier title and a tinted surface, and say "Unread" to assistive technology, so colour is never the only
 * signal. The whole row opens what the notification is about; each one still says why the member received it. Marking read,
 * unread or dismissed never changes where it links. Dismissed notifications are kept under "Dismissed" until retention removes
 * them (90 days). Actions save at once and put the row back when a save fails.
 */

type Filter = 'all' | 'unread' | 'dismissed'
interface Page { items: FeedItem[]; unread: number; nextBefore: string | null; scheduled?: boolean }

const CATEGORY_LABEL: Record<string, string> = { ...Object.fromEntries(MEMBER_CATEGORIES.map((category) => [category.id, category.label])), system: 'Test', attendance_review: 'After the show', festival_schedule: 'Festival sets', bucket_list: 'Bucket list' }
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

  const change = (next: Filter) => { setItems(null); setFailed(false); setFilter(next) }
  const changeCategory = (next: string) => { if (next === category) return; setItems(null); setFailed(false); setCategory(next) }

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
  const act = async (action: 'read' | 'unread' | 'dismiss' | 'restore', ids: string[] | 'all', apply: (item: FeedItem) => FeedItem | null, keepalive = false) => {
    const previous = items
    const touched = new Set(ids === 'all' ? (items ?? []).map((item) => item.id) : ids)
    setItems((current) => (current ?? []).flatMap((item) => (touched.has(item.id) ? (apply(item) ? [apply(item) as FeedItem] : []) : [item])))
    setBusy(true); setMessage('')
    try {
      const response = await fetch('/api/notifications', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, keepalive,
        body: JSON.stringify(ids === 'all' ? { action, all: true } : { action, ids }),
      })
      const body = await response.json().catch(() => ({})) as { unread?: number; error?: string }
      if (!response.ok) throw new Error(body.error || 'Could not save.')
      if (typeof body.unread === 'number') setUnread(body.unread)
      if (filter === 'unread' && action === 'read') setItems((current) => (current ?? []).filter((item) => !touched.has(item.id)))
    } catch (error) {
      setItems(previous)
      setMessage(error instanceof Error ? error.message : 'Your notifications could not be updated. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const markRead = (item: FeedItem) => act('read', [item.id], (row) => ({ ...row, read: true }))
  const open = (item: FeedItem) => { if (!item.read) void act('read', [item.id], (row) => ({ ...row, read: true }), true) }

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
        {filter === 'dismissed' && <p className="notification-lead">Dismissed notifications are kept for 90 days, then removed.</p>}
        <div className="notification-timeline">
          {groupByDay(items, now).map((group) => (
            <section key={group.key} aria-labelledby={`notification-day-${group.key}`} className="notification-group">
              <h2 id={`notification-day-${group.key}`} className="notification-day">{group.label}</h2>
              <ul className="notification-group-card" aria-label={`Notifications, ${group.label}`}>
                {group.items.map((item) => {
                  const Icon = CATEGORY_ICON[item.category] ?? Bell
                  return (
                    <li key={item.id} className="notification-item" data-read={item.read} data-dismissed={item.dismissed}>
                      <span className="notification-icon" aria-hidden="true"><Icon /></span>
                      <div className="notification-text">
                        <div className="notification-heading-row">
                          <Link href={item.url} onClick={() => open(item)} className="notification-title">
                            {!item.read && <span className="sr-only">Unread: </span>}{item.title}
                          </Link>
                          <span className="notification-trailing">
                            <time dateTime={item.at} className="notification-time">{timeOnRow(item.at, now)}</time>
                            {!item.read && <span className="notification-dot" aria-hidden="true" />}
                          </span>
                        </div>
                        {item.body && <p className="notification-body">{item.body}</p>}
                        <p className="notification-reason"><span className="notification-category-tag">{CATEGORY_LABEL[item.category] ?? 'Notification'}</span>{item.reason}</p>
                      </div>
                      <div className="notification-actions">
                        {item.dismissed ? (
                          <Button variant="ghost" size="sm" aria-label={`Restore: ${item.title}`} title="Restore" disabled={busy} onClick={() => act('restore', [item.id], () => null)}>
                            <RotateCcw aria-hidden="true" /><span className="notification-action-label">Restore</span>
                          </Button>
                        ) : (
                          <>
                            <Button variant="ghost" size="sm" aria-label={`${item.read ? 'Mark unread' : 'Mark read'}: ${item.title}`} title={item.read ? 'Mark unread' : 'Mark read'} disabled={busy}
                              onClick={() => (item.read ? act('unread', [item.id], (row) => ({ ...row, read: false })) : markRead(item))}>
                              {item.read ? <Bell aria-hidden="true" /> : <CheckCheck aria-hidden="true" />}<span className="notification-action-label">{item.read ? 'Mark unread' : 'Mark read'}</span>
                            </Button>
                            <Button variant="ghost" size="sm" aria-label={`Dismiss: ${item.title}`} title="Dismiss" disabled={busy} onClick={() => act('dismiss', [item.id], () => null)}>
                              <X aria-hidden="true" /><span className="notification-action-label">Dismiss</span>
                            </Button>
                          </>
                        )}
                      </div>
                    </li>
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
    <main id="main-content" tabIndex={-1} className="show-page notification-page">
      <header className="app-page-header mb-4">
        <div className="notification-title-block">
          <h1 className="notification-heading">Notifications</h1>
          <p className="notification-summary" aria-hidden="true">{unread === 0 ? 'You are all caught up' : `${unread > 99 ? '99+' : unread} unread`}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {filter !== 'dismissed' && unread > 0 && (
            <Button variant="outline" disabled={busy} onClick={() => act('read', 'all', (row) => ({ ...row, read: true }))}><CheckCheck aria-hidden="true" />Mark all read</Button>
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
      {message && <p role="alert" className="notification-error">{message}</p>}
      {content}
    </main>
  )
}
