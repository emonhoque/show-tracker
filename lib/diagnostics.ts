// The diagnostics a member can copy from Settings (FT-0338), written to be pasted into a message to whoever looks after the app.
// Sanitised by construction: the text is built only from the fields of DiagnosticInfo below, every one a coarse fact about this
// device or build. There is no account id, name, email, address of a page, token, saved show, user-agent string or any other
// request detail, and nothing here is read from the server.

export interface DiagnosticInfo {
  version: string
  /** 'installed app' or 'browser tab'. */
  mode: string
  platform: string
  online: boolean
  serviceWorker: 'active' | 'installing' | 'none' | 'unsupported'
  offline: { saving: 'on' | 'paused' | 'unsupported'; shows: number; lastSuccessAt: string | null; lastOutcome: string | null }
  theme: string | null
  appearance: string | null
  timeZone: string
  language: string
  viewport: string
  storageUsedMb: number | null
  generatedAt: string
}

const line = (label: string, value: string | number | null) => `${label}: ${value ?? 'unknown'}`

export function formatDiagnostics(info: DiagnosticInfo): string {
  return [
    'Show Tracker diagnostics',
    line('Version', info.version),
    line('Running as', info.mode),
    line('Platform', info.platform),
    line('Connection', info.online ? 'online' : 'offline'),
    line('Service worker', info.serviceWorker),
    line('Offline saving', info.offline.saving),
    line('Saved shows', info.offline.shows),
    line('Last successful offline sync', info.offline.lastSuccessAt),
    line('Last sync result', info.offline.lastOutcome),
    line('Theme', info.theme),
    line('Appearance', info.appearance),
    line('Time zone', info.timeZone),
    line('Language', info.language),
    line('Viewport', info.viewport),
    line('Storage used (MB)', info.storageUsedMb),
    line('Generated', info.generatedAt),
  ].join('\n')
}
