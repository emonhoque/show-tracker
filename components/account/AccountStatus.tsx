'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { mayWith, type AdminAccess, type Permission } from '@/lib/permissions'

/**
 * What the signed-in account may administer, as the root layout read it for this page load (lib/auth/account.ts),
 * so detail pages do not each ask `/api/profile` again on every visit only to decide whether to draw administrator controls.
 * `null` when it is not known (no session, the read failed, or a page outside the layout such as the offline shell): callers
 * then fall back to asking the server (lib/hooks/use-admin-status.ts). It only decides what is drawn: every administrative
 * action is refused on the server for anyone who may not do it.
 *
 * The layout persists across client navigations and is rendered again by sign-in, sign-out and any full load, so the value is
 * the account's own for this page lifetime.
 */
const AdminAccessContext = createContext<AdminAccess | null>(null)

export function AdminStatusProvider({ access, children }: { access: AdminAccess | null; children: ReactNode }) {
  return <AdminAccessContext.Provider value={access}>{children}</AdminAccessContext.Provider>
}

export const useAdminAccess = () => useContext(AdminAccessContext)

/** Whether the account is a full administrator; null when not known. */
export const useLayoutAdminStatus = () => useContext(AdminAccessContext)?.administrator ?? null

/** Whether to draw what this permission allows (V2.3.6). Not known counts as no. */
export const useMay = (permission: Permission) => mayWith(useContext(AdminAccessContext), permission)
