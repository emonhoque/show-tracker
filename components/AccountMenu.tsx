'use client'

import { useActionState, useState } from 'react'
import { flushSync } from 'react-dom'
import Link from 'next/link'
import { LogOut, Palette, Settings, User } from 'lucide-react'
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
import { settingsHref } from '@/lib/settings-sections'
import { requestUnsavedExitDecision } from '@/lib/confirm-unsaved-exit'
import { cn } from '@/lib/utils'

const itemClass = 'min-h-[var(--control-height)] px-3'

/**
 * The shared account menu (MAINT-05, DEC-109). The avatar opens a menu with the member's name, My profile,
 * Settings, Appearance and Sign out. Used by the desktop navigation and the mobile Home header; the caller
 * passes the trigger's size and placement. Sign out is the existing server action (secure logout flow).
 */
export function AccountMenu({ displayName, avatarUrl, avatarSize, triggerClassName }: {
  displayName: string | null
  avatarUrl: string | null
  avatarSize: number
  triggerClassName?: string
}) {
  const [open, setOpen] = useState(false)
  const [signOutError, signOutAction, signingOut] = useActionState(async () => {
    let decision: Promise<boolean> | null = null
    // A form action is a Transition. Commit its confirmation and close the popup before awaiting the decision,
    // otherwise React can defer the confirmation itself until the still-pending action finishes.
    flushSync(() => {
      decision = requestUnsavedExitDecision()
      if (decision) setOpen(false)
    })
    if (decision && !(await decision)) return ''
    const error = await signOut()
    if (error) setOpen(true)
    return error
  }, '')
  const known = Boolean(displayName || avatarUrl)

  return (
    // Non-modal: Radix's default modal menu locks body scroll (overflow:hidden), which removes the document
    // scrollbar and shifts the layout sideways while the menu is open (MAINT-05 acceptance finding). Escape,
    // outside-click dismissal, keyboard navigation and focus return do not depend on the lock.
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Account menu"
          className={cn('rounded-full focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring', triggerClassName)}
        >
          {known
            ? <Avatar name={displayName ?? ''} url={avatarUrl} size={avatarSize} className="text-xs" />
            : <span aria-hidden="true" style={{ width: avatarSize, height: avatarSize }} className="grid place-items-center rounded-full bg-primary-fill text-primary-foreground"><User className="size-4" /></span>}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} collisionPadding={8} className="w-64 max-w-[calc(100vw-1rem)]">
        <DropdownMenuLabel className="flex items-center gap-3 px-3 py-2.5">
          {known
            ? <Avatar name={displayName ?? ''} url={avatarUrl} size={40} />
            : <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-fill text-primary-foreground"><User className="size-5" /></span>}
          <span className="min-w-0 truncate font-semibold">{displayName ?? 'Your account'}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className={itemClass}>
          <Link href="/my-profile"><User aria-hidden="true" />My profile</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className={itemClass}>
          <Link href="/my-profile/settings"><Settings aria-hidden="true" />Settings</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className={itemClass}>
          <Link href={settingsHref('appearance')}><Palette aria-hidden="true" />Appearance</Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <form action={signOutAction}>
          {/* Stay open while the request runs so a failure can be reported here. */}
          <DropdownMenuItem asChild disabled={signingOut} className={itemClass} onSelect={(event) => event.preventDefault()}>
            <button type="submit" className="w-full text-left"><LogOut aria-hidden="true" />{signingOut ? 'Signing out…' : 'Sign out'}</button>
          </DropdownMenuItem>
        </form>
        {signOutError && <p role="alert" className="px-3 py-1.5 text-sm text-danger">{signOutError}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
