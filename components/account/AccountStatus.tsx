'use client'

import { createContext, useContext, type ReactNode } from 'react'

/**
 * Whether the signed-in account is an administrator, as the root layout read it for this page load (lib/auth/account.ts),
 * so detail pages do not each ask `/api/profile` again on every visit only to decide whether to draw administrator controls.
 * `null` when it is not known (no session, the read failed, or a page outside the layout such as the offline shell): callers
 * then fall back to asking the server (lib/hooks/use-admin-status.ts). It only decides what is drawn: every administrator
 * action is refused on the server for anyone who is not one.
 *
 * The layout persists across client navigations and is rendered again by sign-in, sign-out and any full load, so the value is
 * the account's own for this page lifetime.
 */
const AdminStatusContext = createContext<boolean | null>(null)

export function AdminStatusProvider({ isAdmin, children }: { isAdmin: boolean | null; children: ReactNode }) {
  return <AdminStatusContext.Provider value={isAdmin}>{children}</AdminStatusContext.Provider>
}

export const useLayoutAdminStatus = () => useContext(AdminStatusContext)
