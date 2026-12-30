'use client'

import { useEffect, useState } from 'react'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { FieldError, Switch } from '@/components/ui/form'
import { useFeatures } from '@/components/features/FeatureVisibility'
import { featureIcon, shownSections } from '@/components/ProfileTabs'
import { featureVisible, type FeatureId } from '@/lib/features'
import { keptWhileHidden } from '@/lib/feature-words'
import { goalTitle, type GoalView } from '@/lib/goals'
import { answerKeeper, useFirstAnswer } from '@/lib/page-answers'
import { profileOverviewUrl, type ProfileOverview, type ProfileSummaries } from '@/lib/profile-overview'

const OVERVIEW = profileOverviewUrl(true)
const ALWAYS = { passport: 'Passport', badges: 'Badges', recap: 'Recap' }

/**
 * Settings → Features (FT-0384): one switch for each optional feature, saved at once, with what the member's Profile then holds. A row says
 * what its feature is for, or what is kept while it is hidden. Hiding the bucket list stops something the member may count on, its alerts,
 * so that is asked first, together with a goal that counts the list.
 */
export function FeatureSettings() {
  const { features, choices, off, setVisible } = useFeatures()
  const always = ['Shows', 'tickets', 'Calendar', 'Music', ...(['passport', 'badges', 'recap'] as const).filter((id) => !off.includes(id)).map((id) => ALWAYS[id])]
  const summaries = useSummaries()
  const [failed, setFailed] = useState<FeatureId | null>(null)
  const [asking, setAsking] = useState(false)
  const goal = useBucketGoal(featureVisible(choices, 'goals') && featureVisible(choices, 'bucket_list'))

  const change = async (id: FeatureId, visible: boolean) => {
    setFailed(null)
    if (!await setVisible(id, visible)) setFailed(id)
  }

  return (
    <div className="settings-section">
      <div className="feature-preview">
        <p id="feature-preview-title" className="settings-item-label">Your Profile</p>
        <ul aria-labelledby="feature-preview-title">
          {shownSections(choices, off).map(({ href, label, icon: Icon }) => <li key={href}><Icon aria-hidden="true" />{label}</li>)}
        </ul>
      </div>

      <ul className="settings-group">
        {features.map(({ id, label, about }) => {
          const Icon = featureIcon(id), shown = featureVisible(choices, id), note = `feature-${id}`
          return (
            <li key={id} className="settings-item feature-row" data-hidden={shown ? undefined : ''}>
              <span className="settings-item-icon" aria-hidden="true"><Icon /></span>
              <div className="settings-item-text">
                <span className="settings-item-title">{label}</span>
                <span id={note} className="settings-item-body">{shown ? about : keptWhileHidden(id, summaries)}</span>
              </div>
              <Switch checked={shown} aria-label={`Show ${label}`} aria-describedby={note}
                onCheckedChange={(visible) => (id === 'bucket_list' && !visible ? setAsking(true) : void change(id, visible))} />
              {failed === id && <div className="settings-error"><FieldError>Your choice could not be saved. Try again.</FieldError></div>}
            </li>
          )
        })}
      </ul>
      <p className="settings-note">{always.slice(0, -1).join(', ')} and {always.at(-1)} are always there, and badges you earned stay yours. Only you see any of these, so nobody notices a change.</p>

      <ConfirmDialog open={asking} onOpenChange={setAsking} tone="default" title="Hide your bucket list?" confirmLabel="Hide bucket list"
        description={<>
          Its alerts pause: nothing tells you when an artist on it is added to a show. Your artists and your alert choices are kept, and shows still ahead can be announced once you show it again.
          {goal && <> Your goal “{goalTitle(goal, goal.artist_name)}” stays and keeps counting.</>}
        </>}
        onConfirm={() => { setAsking(false); void change('bucket_list', false) }} />
    </div>
  )
}

/** The numbers of what is kept. Without them the rows say the same in words. */
function useSummaries(): ProfileSummaries | null {
  const first = useFirstAnswer<ProfileOverview>(OVERVIEW)
  const [read, setRead] = useState<ProfileSummaries | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const keep = answerKeeper(OVERVIEW)
    fetch(OVERVIEW, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) return
      const data = await response.json() as ProfileOverview
      if (controller.signal.aborted) return
      keep(data)
      setRead(data.sections)
    }).catch(() => { /* the words stand without numbers */ })
    return () => controller.abort()
  }, [])
  return read ?? first?.data.sections ?? null
}

/** The running goal that counts the bucket list, while both are shown. */
function useBucketGoal(wanted: boolean): GoalView | null {
  const [goal, setGoal] = useState<GoalView | null>(null)
  useEffect(() => {
    if (!wanted) return
    const controller = new AbortController()
    fetch('/api/goals', { signal: controller.signal }).then(async (response) => {
      const data = response.ok ? await response.json() as { goals?: GoalView[] } : null
      if (!controller.signal.aborted) setGoal(data?.goals?.find((own) => own.kind === 'bucket_list' && own.state === 'active' && !own.reached) ?? null)
    }).catch(() => { /* the question stands without it */ })
    return () => controller.abort()
  }, [wanted])
  return wanted ? goal : null
}
