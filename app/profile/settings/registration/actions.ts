'use server'

import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { isAdministrator } from '@/lib/admin'
import { readPushover } from '@/lib/admin-alerts/config.server'
import { reportAdminAlert } from '@/lib/admin-alerts/index.server'
import { afterAnswer } from '@/lib/after-answer'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { PAGE_NOT_NAMED, pageNames } from '@/lib/auth/page-member.server'
import { copyAccountRecordsSoon } from '@/lib/accounts/records.server'
import { registrationModeSchema, registrationSettingsSchema } from '@/lib/auth/registration'
import { getMemberPage, memberOrder, type MemberPage } from '@/app/profile/settings/registration/members.server'
import { deleteOwnedBlob } from '@/lib/profile-photo.server'
import { removalPreviewSchema, removalRejectionIsConfirmed, removalResultSchema, UNKNOWN_REMOVAL_MESSAGE, type MemberRemovalPreview, type RemoveMemberOutcome } from '@/app/profile/settings/registration/member-removal'

const registrationUpdate = z.object({
  mode: registrationModeSchema,
  revision: z.number().int().nonnegative(),
  confirmedOpen: z.boolean(),
})

export async function saveRegistrationMode(input: unknown) {
  const { user, supabase } = await getAuthenticatedUser()
  if (!user) return { error: 'Sign in again to change registration settings.' }

  const update = registrationUpdate.safeParse(input)
  if (!update.success) return { error: 'Choose a valid registration mode.' }
  const { mode, revision, confirmedOpen } = update.data
  if (mode === 'open' && !confirmedOpen) return { error: 'Confirm that you want to enable open registration.' }

  // The database authorizes against app_admins using the authenticated session.
  const { data, error } = await supabase.rpc('set_registration_mode', {
    p_mode: mode,
    p_expected_revision: revision,
  })
  if (error?.code === '42501') return { error: 'Administrator access is required.' }
  // The setter raises PT409 (HTTP 409) for a stale revision, because some PostgREST versions retry
  // 40001 until the gateway times out. Older databases raised 40001, so both mean a stale revision.
  if (error?.code === 'PT409' || error?.code === '40001') {
    return { error: 'Another administrator changed registration settings. Reload before saving.', stale: true }
  }
  const settings = registrationSettingsSchema.safeParse(data)
  if (error || !settings.success) return { error: 'Could not save registration settings. Try again.' }
  return { settings: settings.data }
}

export async function loadMembersForSearch(_previous: unknown, order: string) {
  const { user, supabase } = await getAuthenticatedUser()
  if (!user) return { error: 'Sign in again to search members.' }

  // The existing directory RPC checks administrator access on every page.
  const members: MemberPage['members'] = []
  for (let page = 1; ; page++) {
    const result = await getMemberPage(supabase, page, memberOrder.parse(order))
    if (!result) return { error: 'Try again in a moment.' }
    members.push(...result.members)
    if (!result.has_more) return { members }
  }
}

// Member removal (Bundle 4, B-112). The database decides: both functions check private.is_admin() themselves, take the removal lock, refuse yourself and the
// last administrator, and revalidate the preview's digest inside the removal's own transaction. These actions only carry the request and translate the answer.
const memberId = z.uuid()
const removalRequest = z.object({ userId: memberId, confirm: z.string().max(80), digest: z.string().regex(/^[0-9a-f]{64}$/) })

export async function previewMemberRemoval(userId: unknown): Promise<{ preview: MemberRemovalPreview } | { error: string; gone?: boolean }> {
  const { user, supabase } = await getAuthenticatedUser()
  if (!user) return { error: 'Sign in again to remove a member.' }
  const id = memberId.safeParse(userId)
  if (!id.success) return { error: 'Choose a member from the list.' }

  const { data, error } = await supabase.rpc('admin_member_removal_preview', { p_user: id.data })
  if (error?.code === '42501') return { error: 'Administrator access is required.' }
  if (error) return { error: 'Could not load what removing this member would change. Try again.' }
  if (data && typeof data === 'object' && 'status' in data && data.status !== 'ok') return { error: 'This member is no longer in the list. Reload the page.', gone: true }
  const preview = removalPreviewSchema.safeParse(data)
  if (!preview.success) return { error: 'Could not load what removing this member would change. Try again.' }
  return { preview: preview.data }
}

export async function removeMember(input: unknown): Promise<RemoveMemberOutcome> {
  const { user, supabase } = await getAuthenticatedUser()
  if (!user) return { error: 'Sign in again to remove a member.' }
  if (!await pageNames(user.id)) return { error: PAGE_NOT_NAMED }
  const request = removalRequest.safeParse(input)
  if (!request.success) return { error: 'Type the username to confirm.' }

  // Asked before, because the role goes with the account, and only where the owner can be told.
  const wasAdministrator = readPushover().setup === 'ready' && await isAdministrator(request.data.userId).catch(() => false)

  let data: unknown, error: { code?: string; hint?: string } | null
  try {
    ;({ data, error } = await supabase.rpc('admin_remove_member', {
      p_user: request.data.userId, p_confirm: request.data.confirm, p_digest: request.data.digest,
    }))
  } catch {
    // The request may have reached the database and committed: the answer is lost, so the outcome is unknown, not "nothing changed".
    return { error: UNKNOWN_REMOVAL_MESSAGE, unknown: true }
  }
  if (error) {
    if (!removalRejectionIsConfirmed(error)) return { error: UNKNOWN_REMOVAL_MESSAGE, unknown: true }
    if (error.code === '42501') return { error: 'Administrator access is required.' }
    // PT409: the member changed after the preview was loaded, or while the removal was running (HTTP 409 so PostgREST does not retry it).
    if (error.code === 'PT409') return { error: 'This member changed after you opened the preview. The impact below is up to date; review it and confirm again.', stale: true }
    // A serialization failure or a detected deadlock rolled the whole removal back.
    if (error.code === '40001' || error.code === '40P01') return { error: 'The database was busy and nothing was removed. The impact below is up to date; review it and confirm again.', stale: true }
    if (error.code === 'P0002') return { error: 'This member has already been removed. Reload the page.', gone: true }
    if (error.code === '22023') return { error: 'The text does not match the username. Check it and try again.' }
    if (error.code === '23503' && error.hint === 'self') return { error: 'You cannot remove your own account.' }
    if (error.code === '23503' && error.hint === 'last_admin') return { error: 'The last administrator cannot be removed.' }
    if (error.code === '23503' && error.hint === 'appeal_open') return { error: 'This member’s appeal is still open. Answer it first, in Appeals.' }
    if (error.code === '23503' && error.hint === 'deletion_held') return { error: 'This member’s deletion is on hold. Choose Review deletion first.' }
    return { error: 'The database refused the removal and nothing was changed. Try again.' }
  }
  copyAccountRecordsSoon()
  if (wasAdministrator) afterAnswer('Administrator alert', () => reportAdminAlert({ category: 'administrator_access', subject: 'full_administrators', facts: {}, event: randomUUID() }))
  const result = removalResultSchema.safeParse(data)
  // An answer that cannot be read is not a refusal: the removal may have completed.
  if (!result.success) return { error: UNKNOWN_REMOVAL_MESSAGE, unknown: true }
  // The database has already removed the account and this is final. The photo file is cleaned up only when it is provably this member's own
  // upload, and a failure here is reported beside the success, never in place of it.
  let photoNotDeleted = false
  try {
    photoNotDeleted = (await deleteOwnedBlob(result.data.profile_photo_url ?? null, request.data.userId)) === false
  } catch {
    photoNotDeleted = true
  }
  return photoNotDeleted ? { removed: true, photoNotDeleted: true } : { removed: true }
}
