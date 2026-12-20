import { LAUNCH_SPLASH_MEASURE_SCRIPT } from '@/lib/launch-splash/launch-splash'

/** Placed right after the header (AppNavigation): starts the flight to the header logo before the first paint. See lib/launch-splash/launch-splash.ts. */
export function LaunchSplashMeasure() {
  return <script dangerouslySetInnerHTML={{ __html: LAUNCH_SPLASH_MEASURE_SCRIPT }} />
}
