'use client'

// Importing the install client starts listening for Chromium's `beforeinstallprompt` and `appinstalled` as soon as this
// chunk loads, and adopts any prompt public/install-capture.js kept before then (FC-054). The root layout mounts this on
// every page; it renders nothing.
import '@/lib/install/client'

export function InstallCapture() {
  return null
}
