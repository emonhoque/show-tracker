// The body of a goal, for creating and editing (WS-J, FT-0201). One schema, so the form means the same thing either way.
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { identityDecisionSchema } from '@/lib/artist-identity-guard'
import { SPOTIFY_ID } from '@/lib/entities'
import { GOAL_KINDS, GOAL_TARGET_MAX, PERIOD_KINDS, periodProblem } from '@/lib/goals'

export const goalBody = z.strictObject({
  kind: z.enum(GOAL_KINDS),
  target: z.number().int().min(1).max(GOAL_TARGET_MAX),
  artist_id: uuidParam.nullish(),
  /** Instead of `artist_id`: an artist picked from Spotify that Show Tracker may not have yet. It is found or added when the goal is saved. */
  spotify_artist_id: z.string().regex(SPOTIFY_ID, 'Invalid Spotify ID').nullish(),
  /** The answer to "this artist may already be here", with `spotify_artist_id` only. */
  decision: identityDecisionSchema.optional(),
  period_kind: z.enum(PERIOD_KINDS),
  period_start: z.string().nullish(),
  period_end: z.string().nullish(),
}).superRefine((goal, context) => {
  const named = Number(Boolean(goal.artist_id)) + Number(Boolean(goal.spotify_artist_id))
  if (named !== (goal.kind === 'artist' ? 1 : 0)) context.addIssue({ code: 'custom', message: goal.kind === 'artist' ? 'Choose an artist.' : 'Only an artist goal names an artist.' })
  const problem = periodProblem({ period_kind: goal.period_kind, period_start: goal.period_start ?? null, period_end: goal.period_end ?? null })
  if (problem) context.addIssue({ code: 'custom', message: problem })
})
