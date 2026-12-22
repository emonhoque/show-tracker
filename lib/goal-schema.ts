// The body of a goal, for creating and editing (WS-J, FT-0201). One schema, so the form means the same thing either way.
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { GOAL_KINDS, GOAL_TARGET_MAX, PERIOD_KINDS, periodProblem } from '@/lib/goals'

export const goalBody = z.strictObject({
  kind: z.enum(GOAL_KINDS),
  target: z.number().int().min(1).max(GOAL_TARGET_MAX),
  artist_id: uuidParam.nullish(),
  period_kind: z.enum(PERIOD_KINDS),
  period_start: z.string().nullish(),
  period_end: z.string().nullish(),
}).superRefine((goal, context) => {
  if ((goal.kind === 'artist') !== Boolean(goal.artist_id)) context.addIssue({ code: 'custom', message: goal.kind === 'artist' ? 'Choose an artist.' : 'Only an artist goal names an artist.' })
  const problem = periodProblem({ period_kind: goal.period_kind, period_start: goal.period_start ?? null, period_end: goal.period_end ?? null })
  if (problem) context.addIssue({ code: 'custom', message: problem })
})
