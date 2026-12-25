'use client'

/*
 * The posters and artist pictures public/sw.js keeps in Cache Storage, so they are there at once when the application is opened again.
 * They are public files, but which ones are there says what a member looked at: they go at sign-out with everything else, and none is
 * kept while saving is turned off on this device (Settings, Offline). The worker cannot read that switch, so a cache of its own name
 * stands for it. Keep both names identical to those in public/sw.js.
 */
export const PICTURES = 'show-tracker-pictures'
export const PICTURES_OFF = 'show-tracker-pictures-off'

export async function forgetPictures(): Promise<void> {
  try {
    if (typeof caches !== 'undefined') await caches.delete(PICTURES)
  } catch {
    // Storage is unavailable, so nothing is stored.
  }
}

/** Whether the worker may keep pictures on this device. */
export async function allowPictures(allowed: boolean): Promise<void> {
  try {
    if (typeof caches === 'undefined') return
    if (allowed) await caches.delete(PICTURES_OFF)
    else await caches.open(PICTURES_OFF)
  } catch {
    // As above.
  }
}
