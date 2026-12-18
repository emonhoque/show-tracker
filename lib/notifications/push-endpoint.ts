/*
 * Which push services a device may register. The server POSTs to the endpoint a browser hands it, so an arbitrary address
 * would let a member make the server call any host (server-side request forgery). Browsers get their endpoint from their
 * own vendor's push service; these are the services of the browsers the application supports (Safari and the installed iOS
 * web app, Chrome, Edge and other Chromium browsers, Firefox). Anything else is refused at registration and again before a
 * send. The database only requires https.
 */

const SUFFIXES = [
  'fcm.googleapis.com', // Chrome, Edge, Brave, Opera, Samsung Internet and other Chromium browsers
  'push.services.mozilla.com', // Firefox (updates.push.services.mozilla.com)
  'push.apple.com', // Safari and the installed iOS and macOS web app (web.push.apple.com)
  'notify.windows.com', // Edge on Windows (wns2-*.notify.windows.com)
] as const

export function isAllowedPushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false
  let url: URL
  try { url = new URL(value) } catch { return false }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false
  const host = url.hostname.toLowerCase()
  return SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
}
