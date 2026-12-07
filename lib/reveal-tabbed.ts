// A browser does not always scroll to a tabbed-to control that is only partly out of a scrolling box (and a dialog's
// wrap-around does not scroll at all), which leaves its focus ring cut off. Keyboard only: a click is never moved.
export const revealTabbed = (event: { key: string; target: EventTarget }) => {
  if (event.key !== 'Tab') return
  const target = event.target as HTMLElement
  ;(target.closest('label') ?? target).scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}
