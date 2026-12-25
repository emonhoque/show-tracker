'use client'

import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { User } from 'lucide-react'
import { useNotifications } from '@/components/notifications/NotificationsProvider'
import { Avatar } from '@/components/ui/avatar'
import { loadLater } from '@/lib/load-later'
import { rememberMenuTrigger } from '@/lib/menu-trigger'
import { cn } from '@/lib/utils'

const { Part: AccountMenu, load: loadAccountMenu } = loadLater(() => import('@/components/AccountMenu').then((module) => module.AccountMenu))

/**
 * The avatar in the page's header, which opens the account menu (AccountMenu.tsx). Every page carries this part, so it stays small: the menu,
 * its positioning and what signing out needs come after the page has loaded, or with the first press. The button answers a press, a tap and
 * the keyboard as Radix's own menu button does, and stays the same element whether the menu is there yet or not, so focus is never lost.
 */
export function AccountMenuButton({ displayName, avatarUrl, profileHref = null, username = null, showExplore = false, avatarSize, triggerClassName }: {
  displayName: string | null
  avatarUrl: string | null
  /** The member's community profile: the name at the top of the menu opens it. */
  profileHref?: string | null
  /** Shown beneath the name. */
  username?: string | null
  /** Explore Show Tracker has a published guide for this member (WS-K). */
  showExplore?: boolean
  avatarSize: number
  triggerClassName?: string
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const { unread } = useNotifications()
  const button = useRef<HTMLButtonElement>(null)
  const change = (next: boolean) => {
    setOpen(next)
    // Pressed before the menu was there: it opens as soon as it is. Without a connection there is no menu to open.
    if (next) loadAccountMenu().catch(() => setOpen(false))
  }
  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    rememberMenuTrigger(event.currentTarget)
    if (event.button !== 0 || event.ctrlKey) return
    // The menu takes the focus when it opens, so the button does not.
    if (!open) event.preventDefault()
    change(!open)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    rememberMenuTrigger(event.currentTarget)
    if (!['Enter', ' ', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    change(event.key === 'ArrowDown' || !open)
  }

  return (
    <>
      <button
        ref={button}
        id={id}
        type="button"
        aria-label={unread > 0 ? `Account menu, ${unread} unread notification${unread === 1 ? '' : 's'}` : 'Account menu'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}menu` : undefined}
        data-slot="dropdown-menu-trigger"
        data-state={open ? 'open' : 'closed'}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        className={cn('relative rounded-full', triggerClassName)}
      >
        {displayName || avatarUrl
          ? <Avatar name={displayName ?? ''} url={avatarUrl} size={avatarSize} className="text-xs" />
          : <span aria-hidden="true" style={{ width: avatarSize, height: avatarSize }} className="grid place-items-center rounded-full bg-primary-fill text-primary-foreground"><User className="size-4" /></span>}
        {unread > 0 && <span aria-hidden="true" data-slot="unread-dot" className="absolute -right-0.5 -top-0.5 size-3 rounded-full border-2 border-background bg-primary-fill" />}
      </button>
      <AccountMenu id={`${id}menu`} labelledBy={id} open={open} onOpenChange={change} trigger={button} unread={unread} displayName={displayName} avatarUrl={avatarUrl}
        profileHref={profileHref} username={username} showExplore={showExplore} />
    </>
  )
}
