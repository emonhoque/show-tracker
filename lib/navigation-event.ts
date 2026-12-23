// The start of a navigation, announced on the window by instrumentation-client.ts and heard by lib/navigation-history.ts. An event
// and not a shared variable: the two are built into separate entries of the client bundle.

export const NAVIGATE_EVENT = 'show-tracker:navigate'

export interface NavigateDetail { url: string; type: 'push' | 'replace' | 'traverse' }
