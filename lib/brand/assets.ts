// ---------------------------------------------------------------------------
// Bundled brand assets (DEC-500, FC-052): where they are served and which iOS startup images exist. The files are
// generated from lib/brand/tally.ts by scripts/generate-brand-assets.mjs; app/layout.tsx, the web manifests, the service
// worker and the tests all name them through this module or check against it.
//
//   public/assets/brand/<version>/                 icons, favicons, the Windows tile and the email logo
//   public/assets/brand/<version>/splash/          iOS and iPadOS startup images, light and dark
//
// The version folder is permanent once published: an installed app, a cached manifest or a sent email may still
// reference it. A changed drawing ships as a new version folder; an old folder is never rewritten.
// ---------------------------------------------------------------------------

import { TALLY_DARK_GROUND, TALLY_LIGHT_GROUND, TALLY_OPTICAL_OFFSET_X, TALLY_TILE, tallyMarkLines } from '@/lib/brand/tally'

export const BRAND_ASSET_VERSION = 'v1'
export const BRAND_ASSET_PATH = `/assets/brand/${BRAND_ASSET_VERSION}`

export const BRAND_ICONS = {
  faviconSvg: `${BRAND_ASSET_PATH}/favicon.svg`,
  favicon16: `${BRAND_ASSET_PATH}/favicon-16x16.png`,
  favicon32: `${BRAND_ASSET_PATH}/favicon-32x32.png`,
  favicon48: `${BRAND_ASSET_PATH}/favicon-48x48.png`,
  faviconIco: `${BRAND_ASSET_PATH}/favicon.ico`,
  appleTouch: `${BRAND_ASSET_PATH}/apple-touch-icon.png`,
  any192: `${BRAND_ASSET_PATH}/icon-192.png`,
  any512: `${BRAND_ASSET_PATH}/icon-512.png`,
  maskable192: `${BRAND_ASSET_PATH}/icon-maskable-192.png`,
  maskable512: `${BRAND_ASSET_PATH}/icon-maskable-512.png`,
  tile150: `${BRAND_ASSET_PATH}/mstile-150x150.png`,
} as const

/**
 * The mark on its rounded tile for the top bar of every email (DEC-500 D-6), 56 px shown at 28. Always the production
 * address: an email is opened long after it is sent, by clients that cannot reach a preview or local server, and the file
 * must stay at this address for as long as any sent email points to it.
 */
export const EMAIL_LOGO_URL = `https://edmadoptionclinic.org${BRAND_ASSET_PATH}/email-logo-56.png`

// ---- iOS and iPadOS startup images (DEC-500 D-2, D-4) -----------------------------------------------------------------
// iOS shows an `apple-touch-startup-image` only when its media query matches the device exactly and the image is the full
// screen in device pixels. The table is the iOS 27 and iPadOS 27 full-screen sizes in the accepted review package's
// platform research (December 2026). Not covered, and shown the system's blank screen instead: iPhone Duo (sources
// disagree), Display Zoom, and iPad windows in Split View, Slide Over or Stage Manager.

export interface StartupDevice {
  models: string
  /** Portrait size in points: the media query's device-width and device-height in both orientations. */
  points: readonly [number, number]
  pixelRatio: 2 | 3
  /** Sources disagree; harmless if it never matches. */
  optional?: true
}

export const STARTUP_DEVICES: readonly StartupDevice[] = [
  { models: 'iPhone SE (2nd, 3rd generation)', points: [375, 667], pixelRatio: 2 },
  { models: 'iPhone 11 Pro, 12 mini, 13 mini', points: [375, 812], pixelRatio: 3 },
  { models: 'iPhone 12 mini, 13 mini (alternative)', points: [360, 780], pixelRatio: 3, optional: true },
  { models: 'iPhone 11', points: [414, 896], pixelRatio: 2 },
  { models: 'iPhone 11 Pro Max', points: [414, 896], pixelRatio: 3 },
  { models: 'iPhone 12, 12 Pro, 13, 13 Pro, 14, 16e, 17e', points: [390, 844], pixelRatio: 3 },
  { models: 'iPhone 12 Pro Max, 13 Pro Max, 14 Plus', points: [428, 926], pixelRatio: 3 },
  { models: 'iPhone 14 Pro, 15, 15 Pro, 16', points: [393, 852], pixelRatio: 3 },
  { models: 'iPhone 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus', points: [430, 932], pixelRatio: 3 },
  { models: 'iPhone 16 Pro, 17, 17 Pro, 18 Pro', points: [402, 874], pixelRatio: 3 },
  { models: 'iPhone 16 Pro Max, 17 Pro Max, 18 Pro Max', points: [440, 956], pixelRatio: 3 },
  { models: 'iPhone Air', points: [420, 912], pixelRatio: 3 },
  { models: 'iPad (9th generation)', points: [810, 1080], pixelRatio: 2 },
  { models: 'iPad (10th generation, A16), iPad Air 11-inch', points: [820, 1180], pixelRatio: 2 },
  { models: 'iPad mini (6th generation, A17 Pro)', points: [744, 1133], pixelRatio: 2 },
  { models: 'iPad mini (A20 Pro)', points: [756, 1158], pixelRatio: 2 },
  { models: 'iPad Pro 11-inch (2nd to 4th generation)', points: [834, 1194], pixelRatio: 2 },
  { models: 'iPad Pro 11-inch (M4, M5)', points: [834, 1210], pixelRatio: 2 },
  { models: 'iPad Pro 12.9-inch (4th to 6th generation), iPad Air 13-inch', points: [1024, 1366], pixelRatio: 2 },
  { models: 'iPad Pro 13-inch (M4, M5)', points: [1032, 1376], pixelRatio: 2 },
]

export type Appearance = 'light' | 'dark'
export type Orientation = 'portrait' | 'landscape'

export interface StartupImage {
  url: string
  media: string
  width: number
  height: number
  appearance: Appearance
  orientation: Orientation
  device: StartupDevice
}

/** Every startup image: each device in portrait and landscape, in light and dark (iOS picks one at install). */
export const STARTUP_IMAGES: readonly StartupImage[] = (['light', 'dark'] as const).flatMap((appearance) =>
  STARTUP_DEVICES.flatMap((device) => (['portrait', 'landscape'] as const).map((orientation) => {
    const [w, h] = device.points.map((pt) => pt * device.pixelRatio)
    const [width, height] = orientation === 'portrait' ? [w, h] : [h, w]
    return {
      url: `${BRAND_ASSET_PATH}/splash/apple-splash-${appearance}-${width}x${height}.png`,
      media: `(prefers-color-scheme: ${appearance}) and (device-width: ${device.points[0]}px) and (device-height: ${device.points[1]}px)`
        + ` and (-webkit-device-pixel-ratio: ${device.pixelRatio}) and (orientation: ${orientation})`,
      width, height, appearance, orientation, device,
    }
  })))

/** The startup screen ground: white with the light-ground mark, or the launcher tile's colour with the dark-ground mark. */
export const STARTUP_BACKGROUND: Readonly<Record<Appearance, string>> = { light: '#FFFFFF', dark: TALLY_TILE }
/** The mark box is 120 points on every device, so it is the same physical size on every iPhone and iPad. */
export const STARTUP_MARK_POINTS = 120

/** The full-screen startup image: the mark, centred by its ink, on the plain ground. */
export function startupImageSvg({ width, height, appearance, device }: Pick<StartupImage, 'width' | 'height' | 'appearance' | 'device'>): string {
  const box = STARTUP_MARK_POINTS * device.pixelRatio
  const k = box / 100
  const palette = appearance === 'dark' ? TALLY_DARK_GROUND : TALLY_LIGHT_GROUND
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<rect width="${width}" height="${height}" fill="${STARTUP_BACKGROUND[appearance]}"/>`
    + `<g transform="translate(${width / 2 - box / 2 + TALLY_OPTICAL_OFFSET_X * k} ${height / 2 - box / 2}) scale(${k})">${tallyMarkLines(palette)}</g></svg>`
}
