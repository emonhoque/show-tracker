'use client'

import { useEffect } from 'react'
import { markUnsaved } from '@/lib/unsaved-work'

/** For an editor in a dialog or a page: a sign-out in this tab or another asks first while something typed here is not saved. */
export function useUnsavedWork(unsaved: boolean) {
  useEffect(() => (unsaved ? markUnsaved() : undefined), [unsaved])
}
