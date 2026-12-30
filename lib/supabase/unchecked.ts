/*
 * The clients of this server whose Auth check could not be made: the sign-in service was down, too slow or too busy to say. Such a
 * request has no user, exactly as a signed-out one has, but it must not be told that it is signed out: a 401 makes the application
 * delete what it saved on the device, and many pages send the member to sign in (SEC-050). Kept per client, which belongs to one request.
 */
const unchecked = new WeakSet<object>()

export function markUnchecked(client: object): void {
  unchecked.add(client)
}

export function couldNotCheck(client: object): boolean {
  return unchecked.has(client)
}

/** The clients whose member Auth refused because the account is suspended (lib/suspended.ts): no user either, but not signed out. */
const suspended = new WeakSet<object>()

export function markSuspended(client: object): void {
  suspended.add(client)
}

export function isSuspended(client: object): boolean {
  return suspended.has(client)
}
