import { z } from 'zod'
import { MIN_PASSWORD_LENGTH } from '@/lib/auth/password-rule'

export * from '@/lib/auth/password-rule'

export const newPasswordSchema = z.string().min(MIN_PASSWORD_LENGTH)
