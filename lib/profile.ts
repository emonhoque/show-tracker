import { z } from 'zod'

export const displayNameSchema = z.string().trim().min(1).max(50)

/** What the database stores for a new account whose sign-up brought no name (`handle_new_user`). It is not a name anyone chose. */
export const PLACEHOLDER_DISPLAY_NAME = 'New member'
