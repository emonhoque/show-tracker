// ---------------------------------------------------------------------------
// The installed-app launch animation (FT-0273, V2.1.4). On a fresh launch of the home-screen app the page's first frame is an
// app-controlled copy of the native startup screen (the Tally mark, centred, on the same ground: lib/brand/assets.ts), and the
// mark then travels into the header logo while the ground fades away. Motion is transform and opacity only, runs from CSS (no
// script is needed once it starts), and never holds anything back: the page underneath is rendered, readable and interactive
// from the first frame (the overlay ignores pointer events), and the whole thing is over in about 1.2 s.
//
// What it does NOT do: it does not control, detect or dismiss the system's own startup screen (iOS offers no event for that);
// it only continues the same picture from the first frame the page can paint. Verified behaviour on a physical iPhone is owed
// by the owner (see the V2.1.4 acceptance checklist).
//
// The decision "is this a fresh launch of the installed app?" is made before the first paint by a tiny inline script
// (LAUNCH_SPLASH_GATE_SCRIPT), because the server cannot know. It plays only when ALL of these hold:
//   - the page runs as an installed app: `(display-mode: standalone)` or iOS's `navigator.standalone`;
//   - this is the first document of the app's browsing session: no `st-launch-splash` mark in sessionStorage (the mark is made
//     here and now, so a reload, a hard navigation, a sign-in redirect or a document restored after the system discarded it
//     never replays). A home-screen app's sessionStorage lives as long as its process, so a cold launch has none and a
//     foreground resume keeps it; this is the same signal the concert launch (lib/companion/launch.ts) uses;
//   - the browser says this document was a plain navigation (not a reload, not back/forward), when it says anything;
//   - the page is visible (a document prepared in the background would play unseen), and reduced motion is not requested;
//   - sessionStorage works (without it the launch cannot be identified reliably, so nothing plays).
// Known limits: a process the system kept alive but reloaded is not seen as fresh; a cold launch that the browser reports as a
// reload is skipped; sessionStorage that survives a relaunch (not expected on iOS or Chromium) would skip it.
//
// Where it lands: the header logo of the shell ([data-slot="app-navigation"] .brand-mark), measured by a second tiny inline
// script placed right after the header (LAUNCH_SPLASH_MEASURE_SCRIPT) so the flight starts at the first paint, not after
// hydration. Pages without that header (sign-in, the legal pages) get a plain fade of the same overlay instead. When the app is
// about to open the concert on its own (lib/companion/launch.ts), the overlay holds still until the "Opening your concert" cover
// is up and then fades over it; a flight into a header the cover hides would be wrong.
// ---------------------------------------------------------------------------

import { LAUNCH_SETTING_KEY } from '@/lib/companion/launch'

export const LAUNCH_SPLASH_ID = 'st-launch-splash'
/** sessionStorage mark: the first document of this app session has been seen. */
export const LAUNCH_SPLASH_SESSION_KEY = 'st-launch-splash'

/** The states of the overlay's `data-launch` attribute. `off` (the server's value) shows nothing. */
export type LaunchSplashState = 'off' | 'armed' | 'flying' | 'fading' | 'done'

/** Total motion, in milliseconds: the flight (after a short beat) and the ground fade. Mirrored in launch-splash.css. */
export const LAUNCH_SPLASH_TIMING = { flightDelay: 100, flight: 1000, groundDelay: 100, ground: 1000, fade: 220, hold: 2400 } as const
/** When the header's own logo takes over from the travelling one. */
export const LAUNCH_SPLASH_LANDS_AT = LAUNCH_SPLASH_TIMING.flightDelay + LAUNCH_SPLASH_TIMING.flight

/**
 * Runs first thing in <body>, right after the overlay element. Arms it (`data-launch="armed"`) on a fresh launch of the
 * installed app. ES5 on purpose: it is inlined into every document and runs before anything else.
 */
export const LAUNCH_SPLASH_GATE_SCRIPT = `(function(){try{
var d=document,w=window,n=navigator,el=d.getElementById(${JSON.stringify(LAUNCH_SPLASH_ID)});
if(!el)return;
var mm=function(q){return w.matchMedia?w.matchMedia(q).matches:false};
if(!(mm('(display-mode: standalone)')||n.standalone===true))return;
var s=w.sessionStorage,k=${JSON.stringify(LAUNCH_SPLASH_SESSION_KEY)};
if(s.getItem(k))return;
s.setItem(k,'1');
if(mm('(prefers-reduced-motion: reduce)'))return;
if(d.visibilityState&&d.visibilityState!=='visible')return;
var e=w.performance&&w.performance.getEntriesByType&&w.performance.getEntriesByType('navigation')[0];
if(e&&e.type&&e.type!=='navigate')return;
if(el.hasAttribute('data-hold-possible')){
var on=true;try{on=w.localStorage.getItem(${JSON.stringify(LAUNCH_SETTING_KEY)})!=='off'}catch(x){}
if(on&&w.location.pathname==='/')el.setAttribute('data-hold','')}
var iw=w.innerWidth,ih=w.innerHeight,sx=iw/2,sy=ih/2,sw=w.screen&&w.screen.width,sh=w.screen&&w.screen.height;
if(n.standalone===true&&sw&&sh){var tall=Math.max(sw,sh),H=ih>=iw?tall:Math.min(sw,sh),y=ih-H/2;if(y>0&&y<ih)sy=y}
el.style.setProperty('--launch-sx',sx+'px');
el.style.setProperty('--launch-sy',sy+'px');
el.setAttribute('data-launch','armed')
}catch(x){}})();`

/**
 * Runs right after the header, so the logo exists and its place is final. Measures the travelling mark and the header's logo and
 * hands the difference to the stylesheet as custom properties. Starts the flight unless the overlay is holding for the concert
 * cover (then the controller starts it, or fades, once the cover question is settled).
 */
export const LAUNCH_SPLASH_MEASURE_SCRIPT = `(function(){try{
var d=document,el=d.getElementById(${JSON.stringify(LAUNCH_SPLASH_ID)});
if(!el||el.getAttribute('data-launch')!=='armed')return;
var logo=d.querySelector('[data-slot="app-navigation"] .brand-mark'),mark=el.querySelector('[data-launch-flight]');
if(!logo||!mark)return;
var a=logo.getBoundingClientRect(),size=mark.offsetWidth,st=el.style;
if(!a.width||!size)return;
var sx=parseFloat(st.getPropertyValue('--launch-sx')),sy=parseFloat(st.getPropertyValue('--launch-sy'));
if(isNaN(sx)||isNaN(sy))return;
st.setProperty('--launch-dx',(a.left+a.width/2-sx)+'px');
st.setProperty('--launch-dy',(a.top+a.height/2-sy)+'px');
st.setProperty('--launch-scale',String(a.width/size));
if(!el.hasAttribute('data-hold'))el.setAttribute('data-launch','flying')
}catch(x){}})();`

/**
 * The flight of the mark to the header logo. It was switched off at the V2.1.4 review (FT-0273) because on a device it overshot the logo's
 * resting place and snapped back: the destination was a distance from a viewport-centred box, so any change of the viewport after the
 * measurement moved the landing. The mark's box is now placed AT the logo's measured centre and only travels from the screen centre to
 * zero offset, so the flight ends on the logo's own place by construction (see planFlight), and the controller re-measures after hydration.
 */
export const LAUNCH_SPLASH_FLIGHT_ENABLED = true

/** What the controller does once the page has hydrated, given what the overlay looks like by then. */
export function settleLaunchSplash(input: { state: string | null; measured: boolean; coverUp: boolean }): LaunchSplashState | null {
  if (input.state === 'armed') return !LAUNCH_SPLASH_FLIGHT_ENABLED || input.coverUp || !input.measured ? 'fading' : 'flying'
  return null
}

/**
 * The flight: its box starts where the native startup image draws the mark (`start`, in viewport coordinates) and travels (dx, dy) to the
 * logo's centre, scaled to the logo's size. The start is the native image's centre, not the viewport's: with the `default` status bar the
 * installed app's viewport begins below the status bar while the image is centred on the whole screen, so the viewport's centre sits lower
 * and the mark would jump down before flying up.
 */
export function planFlight(start: { x: number; y: number }, logo: { left: number; top: number; width: number; height: number }, size: number) {
  return { dx: logo.left + logo.width / 2 - start.x, dy: logo.top + logo.height / 2 - start.y, scale: logo.width / size }
}

/**
 * Where the native startup image centres the mark, in the page's viewport coordinates. The image is centred on the whole screen; the
 * installed iPhone app's viewport spans the screen from below the status bar to the bottom edge (viewport-fit=cover), so the centre is
 * `innerHeight - screenHeight / 2` down. Anything that is not an installed iOS app, or gives an implausible answer, uses the viewport's centre.
 * (The inline gate script does the same sum; keep them equal.)
 */
export function nativeMarkCentre(input: { innerWidth: number; innerHeight: number; screenWidth: number; screenHeight: number; iosStandalone: boolean }) {
  const { innerWidth: iw, innerHeight: ih } = input
  const x = iw / 2
  if (!input.iosStandalone) return { x, y: ih / 2 }
  const tall = Math.max(input.screenWidth, input.screenHeight)
  const height = ih >= iw ? tall : Math.min(input.screenWidth, input.screenHeight)
  const y = ih - height / 2
  return { x, y: y > 0 && y < ih ? y : ih / 2 }
}
