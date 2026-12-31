import 'server-only'
import { isDemoMode } from '@/lib/supabase/project-guard'

/*
 * The Pushover credentials and what this deployment may do with them. Read for each use, never kept, logged, stored in the database or part of
 * an answer: only the words of `PushoverSetup` ever leave this file's callers.
 *
 *   PUSHOVER_APP_TOKEN   the application's API token, 30 letters and digits. Secret.
 *   PUSHOVER_USER_KEY    the one recipient: the owner's user key (or a group key), 30 letters and digits. Secret.
 *
 * Both or neither. Alerts leave the production deployment alone (VERCEL_ENV, as for Discord, DEC-020); a Preview or a local build that holds keys
 * of its own can only send the administrator's test.
 */

export interface PushoverCredentials { token: string; recipient: string }
/** `unusable`: something is set, but not two well-formed values. */
export type PushoverSetup = 'demo' | 'not_configured' | 'unusable' | 'tests_only' | 'ready'

const KEY = /^[A-Za-z0-9]{30}$/
type Env = Record<string, string | undefined>

export function readPushover(env: Env = process.env): { setup: PushoverSetup; credentials: PushoverCredentials | null } {
  if (isDemoMode()) return { setup: 'demo', credentials: null }
  const token = env.PUSHOVER_APP_TOKEN?.trim(), recipient = env.PUSHOVER_USER_KEY?.trim()
  if (!token && !recipient) return { setup: 'not_configured', credentials: null }
  if (!token || !recipient || !KEY.test(token) || !KEY.test(recipient)) return { setup: 'unusable', credentials: null }
  return { setup: env.VERCEL_ENV === 'production' ? 'ready' : 'tests_only', credentials: { token, recipient } }
}
