'use client'

import { useImperativeHandle, useState, useTransition, type Ref, type RefObject } from 'react'
import Link from '@/components/PressLink'
import { Bell, Compass, LogOut, Palette, Settings, User } from 'lucide-react'
import { SignOutDialog } from '@/components/SignOutDialog'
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
import { settingsHref } from '@/lib/settings-sections'
import { requestUnsavedExitDecision } from '@/lib/confirm-unsaved-exit'
import { signOutThisDevice } from '@/lib/sign-out-client'

const compactItemClass = 'min-h-11 px-3 py-1.5'

/** Stands where Radix expects its own trigger, and hands it the button of the page's header, which is there long before this file is. */
function HeaderButton({ button, ref }: { button: RefObject<HTMLButtonElement | null>; ref?: Ref<HTMLButtonElement> }) {
  useImperativeHandle(ref, () => button.current!)
  return null
}

/**
 * The shared account menu (MAINT-05, DEC-109): the member's name, My profile, Settings, Appearance and Sign out. Its button is in the
 * page's header (AccountMenuButton.tsx), which loads this file once the page has loaded and says when the menu is open. Sign out asks
 * first, then ends this device's session only (FT-0354).
 */
export function AccountMenu({ id, labelledBy, open, onOpenChange: setOpen, trigger, unread, displayName, avatarUrl, profileHref = null, username = null, showExplore = false }: {
  id: string
  /** The button's id. */
  labelledBy: string
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger: RefObject<HTMLButtonElement | null>
  unread: number
  displayName: string | null
  avatarUrl: string | null
  /** The member's community profile: the name at the top of the menu opens it. */
  profileHref?: string | null
  /** Shown beneath the name. */
  username?: string | null
  /** Explore Show Tracker has a published guide for this member (WS-K). */
  showExplore?: boolean
}) {
  const { preferences } = useTheme()
  const themeLabel = themeRegistry[preferences.theme_id ?? defaultThemeId].label
  const [confirming, setConfirming] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const [signingOut, startSignOut] = useTransition()
  const performSignOut = () => {
    setSignOutError('')
    startSignOut(async () => { setSignOutError(await signOutThisDevice()) })
  }
  // Unsaved Settings text has its own question ("Discard changes and sign out?"), which then is the confirmation. Otherwise ask here.
  const requestSignOut = () => {
    const decision = requestUnsavedExitDecision()
    setOpen(false)
    if (decision) void decision.then((approved) => { if (approved) performSignOut() })
    else setConfirming(true)
  }
  const known = Boolean(displayName || avatarUrl)
  const identityText = (
    <span className="grid min-w-0">
      <span className="truncate font-semibold">{displayName ?? 'Your account'}</span>
      {username && <span className="truncate text-xs text-muted-foreground">@{username}</span>}
    </span>
  )

  return (
    <>
    {/* Non-modal: Radix's default modal menu locks body scroll (overflow:hidden), which removes the document
        scrollbar and shifts the layout sideways while the menu is open (MAINT-05 acceptance finding). Escape,
        outside-click dismissal, keyboard navigation and focus return do not depend on the lock. */}
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild><HeaderButton button={trigger} /></DropdownMenuTrigger>
      <DropdownMenuContent id={id} aria-labelledby={labelledBy} align="end" sideOffset={8} collisionPadding={8} className="w-64 max-w-[calc(100vw-1rem)]">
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
        {showExplore && (
          <DropdownMenuItem asChild className={compactItemClass}>
            <Link href="/explore"><Compass aria-hidden="true" />Explore Show Tracker</Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild className={compactItemClass}>
          <Link href="/profile/settings"><Settings aria-hidden="true" />Settings</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className={compactItemClass}>
          <Link href={settingsHref('appearance')}><Palette aria-hidden="true" />Appearance<span className="ms-auto text-xs text-muted-foreground">{themeLabel}</span></Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className={compactItemClass} onSelect={requestSignOut}>
          <LogOut aria-hidden="true" />Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <SignOutDialog
      open={confirming}
      onOpenChange={(next) => { if (!next) setSignOutError(''); setConfirming(next) }}
      onConfirm={performSignOut}
      loading={signingOut}
      error={signOutError}
      onCloseAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus() }}
    />
    </>
  )
}
