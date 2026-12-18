'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Bell, BellOff, CheckCheck, Circle, CircleDot, Inbox, RotateCcw, Settings, X } from 'lucide-react'
import { useNotifications } from '@/components/notifications/NotificationsProvider'
import { Button, IconButton } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/select'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { MEMBER_CATEGORIES } from '@/lib/notifications/categories'
import { emptyCenterText } from '@/lib/notifications/availability'
import type { FeedItem } from '@/lib/notifications/feed'
import { useIsClient } from '@/lib/hooks/browser-state'

/*
 * The Notification Center (FT-0227): everything the member was told, newest first, with what is still unread marked in text
 * as well as colour. Each notification says why the member received it and links to what it is about; marking it read,
 * unread or dismissed never changes what it links to. Dismissed notifications are kept under "Dismissed" until retention
 * removes them (90 days). Actions save at once and put the row back when a save fails.
 */

type Filter = 'all' | 'unread' | 'dismissed'
interface Page { items: FeedItem[]; unread: number; nextBefore: string | null; scheduled?: boolean }

const CATEGORY_LABEL: Record<string, string> = { ...Object.fromEntries(MEMBER_CATEGORIES.map((category) => [category.id, category.label])), system: 'Test', attendance_review: 'After the show', festival_schedule: 'Festival sets', bucket_list: 'Bucket list' }

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })
const dayWithYear = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })

function when(at: string, now: number) {
  const date = new Date(at)
  const seconds = Math.round((now - date.getTime()) / 1000)
  if (seconds < 60) return 'Just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`
  return (date.getFullYear() === new Date(now).getFullYear() ? day : dayWithYear).format(date)
}

export function NotificationCenter() {
  const mounted = useIsClient()
  const router = useRouter()
  const { setUnread, unread } = useNotifications()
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
  const changeCategory = (next: string) => { setItems(null); setFailed(false); setCategory(next) }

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
    content = <div aria-label="Loading notifications" className="grid gap-3"><Skeleton className="h-24 w-full rounded-card" /><Skeleton className="h-24 w-full rounded-card" /><Skeleton className="h-24 w-full rounded-card" /></div>
  } else if (failed) {
    content = <ErrorState title="Could not load your notifications" onRetry={() => { setItems(null); setFailed(false); setAttempt((count) => count + 1) }} />
  } else if (!items?.length) {
    content = filter === 'dismissed'
      ? <EmptyState icon={Inbox} title="Nothing dismissed" description="Notifications you dismiss are kept here for 90 days." />
      : filter === 'unread'
        ? <EmptyState icon={CheckCheck} title="You are all caught up" description="New notifications appear here and in the account menu." />
        : <EmptyState icon={BellOff} title="No notifications yet" description={emptyCenterText(scheduled)}
          actionLabel="Notification settings" onAction={() => router.push('/profile/settings/notifications')} />
  } else {
    content = (
      <>
        <ul className="notification-list" aria-label="Notifications">
          {items.map((item) => (
            <li key={item.id} className="notification-item" data-read={item.read} data-dismissed={item.dismissed}>
              <span className="notification-marker" aria-hidden="true">{item.read ? <Circle /> : <CircleDot />}</span>
              <div className="notification-text">
                <p className="notification-meta">
                  {!item.read && <span className="notification-unread">Unread</span>}
                  <span>{CATEGORY_LABEL[item.category] ?? 'Notification'}</span>
                  <time dateTime={item.at}>{when(item.at, now)}</time>
                </p>
                <Link href={item.url} onClick={() => open(item)} className="notification-title">{item.title}</Link>
                {item.body && <p className="notification-body">{item.body}</p>}
                <p className="notification-reason">{item.reason}</p>
              </div>
              <div className="notification-actions">
                {item.dismissed ? (
                  <IconButton variant="ghost" label={`Restore: ${item.title}`} title="Restore" disabled={busy} onClick={() => act('restore', [item.id], () => null)}><RotateCcw /></IconButton>
                ) : (
                  <>
                    <IconButton variant="ghost" label={`${item.read ? 'Mark unread' : 'Mark read'}: ${item.title}`} title={item.read ? 'Mark unread' : 'Mark read'} disabled={busy}
                      onClick={() => (item.read ? act('unread', [item.id], (row) => ({ ...row, read: false })) : markRead(item))}>
                      {item.read ? <Bell /> : <CheckCheck />}
                    </IconButton>
                    <IconButton variant="ghost" label={`Dismiss: ${item.title}`} title="Dismiss" disabled={busy} onClick={() => act('dismiss', [item.id], () => null)}><X /></IconButton>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
        {nextBefore && <div className="notification-more"><Button variant="outline" loading={loadingMore} onClick={more}>Show older</Button></div>}
      </>
    )
  }

  return (
    <main id="main-content" tabIndex={-1} className="show-page notification-page">
      <header className="app-page-header mb-4">
        <h1 className="notification-heading">Notifications</h1>
        <div className="flex shrink-0 items-center gap-2">
          {filter !== 'dismissed' && unread > 0 && (
            <Button variant="outline" disabled={busy} onClick={() => act('read', 'all', (row) => ({ ...row, read: true }))}><CheckCheck aria-hidden="true" />Mark all read</Button>
          )}
          <IconButton variant="outline" label="Notification settings" title="Notification settings" onClick={() => router.push('/profile/settings/notifications')}><Settings /></IconButton>
        </div>
      </header>
      <div className="notification-toolbar">
        <SegmentedControl<Filter> label="Show" value={filter} onValueChange={change}
          options={[{ value: 'all', label: 'All' }, { value: 'unread', label: unread ? `Unread (${unread > 99 ? '99+' : unread})` : 'Unread' }, { value: 'dismissed', label: 'Dismissed' }]} />
        <NativeSelect aria-label="Category" value={category} onChange={(event) => changeCategory(event.target.value)} wrapperClassName="notification-category">
          <option value="">All categories</option>
          {MEMBER_CATEGORIES.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
        </NativeSelect>
      </div>
      <p role="status" className="sr-only">{unread === 0 ? 'No unread notifications' : `${unread} unread notification${unread === 1 ? '' : 's'}`}</p>
      {message && <p role="alert" className="notification-error">{message}</p>}
      {content}
    </main>
  )
}
