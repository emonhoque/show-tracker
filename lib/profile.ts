import { z } from 'zod'
import { DISPLAY_NAME_MAX } from '@/lib/member-profile-rules'

export const displayNameSchema = z.string().trim().min(1).max(DISPLAY_NAME_MAX)

/** What the database stores for a new account whose sign-up brought no name (`handle_new_user`). It is not a name anyone chose. */
export const PLACEHOLDER_DISPLAY_NAME = 'New member'
