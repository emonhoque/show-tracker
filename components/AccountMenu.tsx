'use client'

import { useActionState, useState } from 'react'
import { flushSync } from 'react-dom'
import Link from 'next/link'
import { Bell, LogOut, Palette, Settings, User } from 'lucide-react'
import { signOut } from '@/app/auth/actions'
import { Avatar } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useTheme } from '@/components/ThemeProvider'
import { defaultThemeId, themeRegistry } from '@/lib/theme-registry'
import { useNotifications } from '@/components/notifications/NotificationsProvider'
import { forgetThisDevice } from '@/lib/notifications/push-client'
import { settingsHref } from '@/lib/settings-sections'
import { requestUnsavedExitDecision } from '@/lib/confirm-unsaved-exit'
import { clearOfflineCopy } from '@/lib/offline/store'
import { clearAllRecentlyViewed } from '@/components/search/RecentlyViewed'
import { discardAllSettingsDrafts } from '@/lib/settings-drafts-browser'
import { cn } from '@/lib/utils'

const compactItemClass = 'min-h-11 px-3 py-1.5'

/**
 * The shared account menu (MAINT-05, DEC-109). The avatar opens a menu with the member's name, My profile,
 * Settings, Appearance and Sign out. Used by the desktop navigation and the mobile Home header; the caller
 * passes the trigger's size and placement. Sign out is the existing server action (secure logout flow).
 */
export function AccountMenu({ displayName, avatarUrl, profileHref = null, username = null, avatarSize, triggerClassName }: {
  displayName: string | null
  avatarUrl: string | null
  /** The member's community profile: the name at the top of the menu opens it. */
  profileHref?: string | null
  /** Shown beneath the name. */
  username?: string | null
  avatarSize: number
  triggerClassName?: string
}) {
  const [open, setOpen] = useState(false)
  const { unread } = useNotifications()
  const { preferences } = useTheme()
  const themeLabel = themeRegistry[preferences.theme_id ?? defaultThemeId].label
  const [signOutError, signOutAction, signingOut] = useActionState(async () => {
    let decision: Promise<boolean> | null = null
    // A form action is a Transition. Commit its confirmation and close the popup before awaiting the decision,
    // otherwise React can defer the confirmation itself until the still-pending action finishes.
    flushSync(() => {
      decision = requestUnsavedExitDecision()
      if (decision) setOpen(false)
    })
    if (decision && !(await decision)) return ''
    // FT-0227: the next person on a shared device must never be sent this member's notifications. Best effort and time-boxed.
    await forgetThisDevice()
    // FT-0275: nor see this member's saved shows. Local, so it works offline too.
    await clearOfflineCopy()
    clearAllRecentlyViewed()
    discardAllSettingsDrafts() // FT-0263: unsaved Settings text goes with the session
    const error = await signOut()
    if (error) setOpen(true)
    return error
  }, '')
  const known = Boolean(displayName || avatarUrl)
  const identityText = (
    <span className="grid min-w-0">
      <span className="truncate font-semibold">{displayName ?? 'Your account'}</span>
      {username && <span className="truncate text-xs text-muted-foreground">@{username}</span>}
    </span>
  )

  return (
    // Non-modal: Radix's default modal menu locks body scroll (overflow:hidden), which removes the document
    // scrollbar and shifts the layout sideways while the menu is open (MAINT-05 acceptance finding). Escape,
    // outside-click dismissal, keyboard navigation and focus return do not depend on the lock.
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={unread > 0 ? `Account menu, ${unread} unread notification${unread === 1 ? '' : 's'}` : 'Account menu'}
          className={cn('relative rounded-full', triggerClassName)}
        >
          {known
            ? <Avatar name={displayName ?? ''} url={avatarUrl} size={avatarSize} className="text-xs" />
            : <span aria-hidden="true" style={{ width: avatarSize, height: avatarSize }} className="grid place-items-center rounded-full bg-primary-fill text-primary-foreground"><User className="size-4" /></span>}
          {unread > 0 && <span aria-hidden="true" data-slot="unread-dot" className="absolute -right-0.5 -top-0.5 size-3 rounded-full border-2 border-background bg-primary-fill" />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} collisionPadding={8} className="w-64 max-w-[calc(100vw-1rem)]">
        {profileHref ? (
          // The name and photo open the member's community profile, the page other members see.
          <DropdownMenuItem asChild className="min-h-0 gap-3 px-3 py-2">
            <Link href={profileHref} aria-label={`${displayName ?? 'Your account'}, your community profile`}>
              {known
                ? <Avatar name={displayName ?? ''} url={avatarUrl} size={40} />
                : <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-fill text-primary-foreground"><User className="size-5" /></span>}
              {identityText}
            </Link>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuLabel className="flex items-center gap-3 px-3 py-2">
            {known
              ? <Avatar name={displayName ?? ''} url={avatarUrl} size={40} />
              : <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-fill text-primary-foreground"><User className="size-5" /></span>}
            {identityText}
          </DropdownMenuLabel>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className={compactItemClass}>
          <Link href="/notifications">
            <Bell aria-hidden="true" />Notifications
            {unread > 0 && <span className="ms-auto rounded-full bg-primary-fill px-2 text-xs font-semibold text-primary-foreground">{unread > 99 ? '99+' : unread}<span className="sr-only"> unread</span></span>}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className={compactItemClass}>
          <Link href="/profile/settings"><Settings aria-hidden="true" />Settings</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className={compactItemClass}>
          <Link href={settingsHref('appearance')}><Palette aria-hidden="true" />Appearance<span className="ms-auto text-xs text-muted-foreground">{themeLabel}</span></Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <form action={signOutAction}>
          {/* Stay open while the request runs so a failure can be reported here. */}
          <DropdownMenuItem asChild disabled={signingOut} className={compactItemClass} onSelect={(event) => event.preventDefault()}>
            <button type="submit" className="w-full text-left"><LogOut aria-hidden="true" />{signingOut ? 'Signing out…' : 'Sign out'}</button>
          </DropdownMenuItem>
        </form>
        {signOutError && <p role="alert" className="px-3 py-1.5 text-sm text-danger">{signOutError}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
