import { BrandMark } from '@/components/BrandMark'
import { LaunchSplashController } from '@/components/launch-splash/LaunchSplashController'
import { STARTUP_BACKGROUND, STARTUP_MARK_POINTS } from '@/lib/brand/assets'
import { TALLY_DARK_GROUND, TALLY_LIGHT_GROUND, TALLY_OPTICAL_OFFSET_X, TALLY_STROKES, TALLY_STROKE_WIDTH, type TallyPalette } from '@/lib/brand/tally'
import { LAUNCH_SPLASH_GATE_SCRIPT, LAUNCH_SPLASH_ID } from '@/lib/launch-splash/launch-splash'
import './launch-splash.css'

/*
 * The installed-app launch animation (FT-0273). Rendered first in <body>, hidden (data-launch="off") unless the inline gate
 * script finds a fresh launch of the installed app; then it is the first frame, a copy of the native startup screen, and the
 * mark flies to the header logo. Everything about when and why is in lib/launch-splash/launch-splash.ts.
 *
 * To remove the feature: delete this component's use in app/layout.tsx and the measure script in AppNavigation.tsx. Nothing else
 * refers to it.
 *
 * `holdPossible`: the app may open a concert on its own at this launch (lib/companion/launch.ts), so the overlay waits for the
 * "Opening your concert" cover instead of flying to a header the cover will hide.
 */
export function LaunchSplash({ holdPossible }: { holdPossible: boolean }) {
  return (
    <>
      {/* Attributes written by the inline scripts before hydration are expected: the overlay is decoration, owned by them. */}
      <div
        id={LAUNCH_SPLASH_ID}
        className="launch-splash"
        data-launch="off"
        data-hold-possible={holdPossible ? '' : undefined}
        aria-hidden="true"
        suppressHydrationWarning
        style={{ '--launch-ground-light': STARTUP_BACKGROUND.light, '--launch-ground-dark': STARTUP_BACKGROUND.dark } as React.CSSProperties}
      >
        <div className="launch-splash-ground" />
        <div className="launch-splash-flight" data-launch-flight="" style={{ width: STARTUP_MARK_POINTS, height: STARTUP_MARK_POINTS }}>
          {/* The system's own appearance picks the startup screen, so the first frame follows it, not the app's theme setting. */}
          <SplashMark scheme="light" palette={TALLY_LIGHT_GROUND} />
          <SplashMark scheme="dark" palette={TALLY_DARK_GROUND} />
          {/* The app's own colours take over as the mark lands, so it joins the header logo whichever way the two differ. */}
          <BrandMark className="launch-splash-landing" />
        </div>
      </div>
      <script dangerouslySetInnerHTML={{ __html: LAUNCH_SPLASH_GATE_SCRIPT }} />
      <LaunchSplashController />
    </>
  )
}

function SplashMark({ scheme, palette }: { scheme: 'light' | 'dark'; palette: TallyPalette }) {
  // The native image draws the mark with its ink centred (an optical offset of 1.5 units); the offset eases away in flight.
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 100 100" className="launch-splash-mark" data-scheme={scheme}
      style={{ '--launch-offset': `${TALLY_OPTICAL_OFFSET_X}%` } as React.CSSProperties}>
      {TALLY_STROKES.map(({ id, from, to }) => (
        <line key={id} x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} stroke={palette[id]} strokeWidth={TALLY_STROKE_WIDTH} strokeLinecap="round" />
      ))}
    </svg>
  )
}
