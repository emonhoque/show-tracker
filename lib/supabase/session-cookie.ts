import type { CookieOptionsWithName } from '@supabase/ssr'

/**
 * Attributes of the ordinary session cookie `sb-<ref>-auth-token` (its chunks `.0`, `.1`, … and the sign-in code
 * verifier included), shared by the two clients that read and write it: the proxy (`lib/supabase/proxy.ts`) and server
 * code (`lib/supabase/server.ts`). @supabase/ssr merges these over its own defaults on every write and every removal,
 * and always sets the lifetime itself (400 days, or 0 to remove), so none is given here (SEC-033).
 *
 * `secure` in a production build, which every hosted deployment is (Preview and Production, both HTTPS only): the
 * browser never sends the session over plain HTTP. `next dev` over plain HTTP keeps working without it, like the
 * application's other cookies. A local production build over plain HTTP still signs in on localhost and 127.0.0.1 in
 * Chromium, which treats loopback addresses as secure; for plain HTTP anywhere else, use `next dev`.
 */
export function sessionCookieOptions(): CookieOptionsWithName {
  return {
    path: '/',
    sameSite: 'lax',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
  }
}
