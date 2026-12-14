import type { InstallPlatform } from '@/lib/install/platform'

/** Member-facing wording for installing (FC-054, DEC-503): "Install Show Tracker", never "PWA". One place for every surface. */
export const INSTALL_LABEL = 'Install Show Tracker'

export function installSummary(platform: InstallPlatform): string {
  return platform === 'ios'
    ? 'Add Show Tracker to your Home Screen and open it like any other app, full screen.'
    : 'Open Show Tracker in its own window, straight from your Home Screen, dock or desktop, like any other app.'
}

/**
 * Manual steps where the browser has no install dialog to show (or none is ready), or null where there are none to give.
 * Kept short and generic where menu labels differ between versions (researched December 2026, assignment record).
 */
export function installSteps(platform: InstallPlatform): readonly string[] | null {
  switch (platform) {
    case 'ios':
      return [
        'Tap Share. In Safari it can be inside the ⋯ menu.',
        'Choose Add to Home Screen. If it isn’t listed, scroll down or tap Edit Actions.',
        'If you see Open as Web App, leave it on. Then tap Add.',
      ]
    case 'macos-safari':
      return [
        'In Safari, choose File → Add to Dock.',
        'Click Add. This needs macOS Sonoma or later.',
      ]
    case 'android-firefox':
      return [
        'Open the browser menu (⋮).',
        'Choose Add to Home screen or Install, then confirm.',
      ]
    case 'chromium':
      return [
        'Look for Install in the address bar or in the browser menu.',
        'If there isn’t one, Show Tracker may already be installed on this device.',
      ]
    case 'unsupported':
      return null
  }
}
