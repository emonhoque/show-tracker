'use server'

import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { removalRejectionIsConfirmed } from './member-removal'
import {
  associationPreviewSchema, associationResultSchema, memberHistorySchema, releaseResultSchema, UNKNOWN_HISTORY_MESSAGE,
  type AssociationPreview, type HeldIdentity, type HistoryOutcome,
} from './member-history'

// A member's historical records (MIG-063). The database decides: every function checks private.is_admin() itself, refuses your own
// account, and revalidates the preview's digest inside the change's own transaction. These actions only carry the request and
// translate the answer.

const memberId = z.uuid()
const identityIds = z.array(z.uuid()).min(1).max(10)
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const previewRequest = z.object({ userId: memberId, identityIds })
const associateRequest = previewRequest.extend({ confirm: z.string().max(80), digest })
const releaseRequest = z.object({ userId: memberId, identityId: z.uuid(), digest })

const SIGN_IN = 'Sign in again to manage historical records.'
const ADMIN_ONLY = 'Administrator access is required.'
const NOT_A_MEMBER = 'This member is no longer in the list. Reload the page.'
const UNVERIFIED = 'This member has not verified their email address yet.'

export async function loadMemberHistory(userId: unknown): Promise<{ identities: HeldIdentity[] } | { error: string }> {
  const { user, supabase } = await getAuthenticatedUser()
  if (!user) return { error: SIGN_IN }
  const id = memberId.safeParse(userId)
  if (!id.success) return { error: 'Choose a member from the list.' }

  const { data, error } = await supabase.rpc('admin_member_history', { p_user: id.data })
  if (error?.code === '42501') return { error: ADMIN_ONLY }
  if (data?.status === 'not_a_member') return { error: NOT_A_MEMBER }
  const history = memberHistorySchema.safeParse(data)
  if (error || !history.success) return { error: 'Could not load this member’s historical records. Try again.' }
  return { identities: history.data.identities }
}

export async function previewHistoryAssociation(input: unknown): Promise<{ preview: AssociationPreview } | { error: string }> {
  const { user, supabase } = await getAuthenticatedUser()
  if (!user) return { error: SIGN_IN }
  const request = previewRequest.safeParse(input)
  if (!request.success) return { error: 'Choose between one and ten names.' }

  const { data, error } = await supabase.rpc('admin_history_association_preview', { p_user: request.data.userId, p_identity_ids: request.data.identityIds })
  if (error?.code === '42501') return { error: ADMIN_ONLY }
  if (data?.status === 'not_a_member') return { error: NOT_A_MEMBER }
  if (data?.status === 'email_not_verified') return { error: UNVERIFIED }
  const preview = associationPreviewSchema.safeParse(data)
  if (error || !preview.success) return { error: 'Could not check what would be added. Try again.' }
  return { preview: preview.data }
}

type Refusal = { code?: string; hint?: string }

/** One write, with the three kinds of answer: done, a confirmed refusal (nothing changed), or unknown. */
async function change(run: () => PromiseLike<{ data: unknown; error: Refusal | null }>, result: z.ZodType, explain: (error: Refusal) => HistoryOutcome): Promise<HistoryOutcome> {
  let data: unknown, error: Refusal | null
  try {
    ;({ data, error } = await run())
  } catch {
    return { error: UNKNOWN_HISTORY_MESSAGE, unknown: true }
  }
  if (error) return removalRejectionIsConfirmed(error) ? explain(error) : { error: UNKNOWN_HISTORY_MESSAGE, unknown: true }
  return result.safeParse(data).success ? { done: true } : { error: UNKNOWN_HISTORY_MESSAGE, unknown: true }
}

function refusal(error: Refusal, otherwise: string): HistoryOutcome {
  if (error.code === '42501') return { error: ADMIN_ONLY }
  if (error.code === 'PT409') return { error: 'The records changed after you opened them. Review them again.', stale: true }
  if (error.code === '40001' || error.code === '40P01') return { error: 'The database was busy and nothing changed. Review it again.', stale: true }
  return { error: otherwise }
}

export async function associateHistory(input: unknown): Promise<HistoryOutcome> {
  const { user, supabase } = await getAuthenticatedUser()
  if (!user) return { error: SIGN_IN }
  const request = associateRequest.safeParse(input)
  if (!request.success) return { error: 'Type the username to confirm.' }
  const { userId, identityIds: ids, confirm, digest: approved } = request.data

  return change(
    () => supabase.rpc('admin_associate_history', { p_user: userId, p_identity_ids: ids, p_confirm: confirm, p_digest: approved }),
    associationResultSchema,
    (error) => {
      if (error.code === '22023' && error.hint === 'confirmation') return { error: 'The text does not match. Check it and try again.' }
      if (error.code === 'P0002') return { error: error.hint === 'email_not_verified' ? UNVERIFIED : NOT_A_MEMBER }
      if (error.code === '23503') return { error: 'These names can no longer be associated with this member. Review them again.', stale: true }
      return refusal(error, 'The database refused the change and nothing was added. Try again.')
    },
  )
}

export async function releaseHistory(input: unknown): Promise<HistoryOutcome> {
  const { user, supabase } = await getAuthenticatedUser()
  if (!user) return { error: SIGN_IN }
  const request = releaseRequest.safeParse(input)
  if (!request.success) return { error: 'Choose a name from the list.' }
  const { userId, identityId, digest: approved } = request.data

  return change(
    () => supabase.rpc('admin_release_history', { p_user: userId, p_identity: identityId, p_digest: approved }),
    releaseResultSchema,
    (error) => {
      if (error.code === 'P0002') return { error: 'That name is no longer associated with this member.', stale: true }
      if (error.code === '23503') return { error: 'These records can no longer be released. The reason is shown below.', stale: true }
      return refusal(error, 'The database refused the change and nothing was released. Try again.')
    },
  )
}
