// The global account menu can unmount its popup before a confirmation is answered. Ask the mounted Settings
// guard for a decision before invoking the existing sign-out action, rather than replaying a detached form.
export const unsavedExitEvent = 'show-tracker:confirm-unsaved-exit'
export type UnsavedExitDetail = { decision: Promise<boolean> | null }

export function requestUnsavedExitDecision(): Promise<boolean> | null {
  const event = new CustomEvent<UnsavedExitDetail>(unsavedExitEvent, { detail: { decision: null } })
  window.dispatchEvent(event)
  return event.detail.decision
}
