import { z } from 'zod'

export const displayNameSchema = z.string().trim().min(1).max(50)
