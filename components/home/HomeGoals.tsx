import Link from 'next/link'
import { ProgressBar } from '@/components/ui/progress'
import { goalTitle, type GoalView } from '@/lib/goals'
import '@/components/goals/goals.css'

/**
 * Goals on Home (WS-J): shown only to a member with a running goal, as at most two quiet lines (the ones closest to done) and a
 * link to the full list. A member without goals sees nothing at all, and nothing here asks for an action.
 */
export function HomeGoals({ goals }: { goals: readonly GoalView[] }) {
  if (goals.length === 0) return null
  return (
    <section className="home-goals" aria-labelledby="home-goals-title">
      <div className="home-goals-head">
        <h2 id="home-goals-title" className="home-goals-title">Goals</h2>
        <Link className="home-goals-link" href="/profile/goals">All goals</Link>
      </div>
      <ul className="home-goals-list">
        {goals.map((goal) => (
          <li key={goal.id} className="home-goals-row">
            <span>{goalTitle(goal, goal.artist_name)}</span>
            <span className="goal-figure">{goal.current} of {goal.target}</span>
            <ProgressBar className="goal-bar" value={goal.current} max={goal.target} size="sm" decorative />
          </li>
        ))}
      </ul>
    </section>
  )
}
