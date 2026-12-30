'use client'

// The Add show and Edit show forms, fetched apart from the pages that offer them: the lineup editor, the pickers and the image
// upload are more code than most of those pages, and most visits open neither form. A page that offers one calls `useShowFormsReady`,
// which brings the code once the page has settled, so the press that opens a form still finds it there.

import { useEffect } from 'react'
import dynamic from 'next/dynamic'

export const AddShowDialog = dynamic(() => import('@/components/show-editor/AddShowDialog').then((module) => module.AddShowDialog), { ssr: false })
export const EditShowDialog = dynamic(() => import('@/components/show-editor/EditShowDialog').then((module) => module.EditShowDialog), { ssr: false })
/** Administrators only, and rarely opened: its code comes when it is. */
export const ShowStatusDialog = dynamic(() => import('@/components/show-editor/ShowStatusDialog').then((module) => module.ShowStatusDialog), { ssr: false })

/** Long enough for the page's own content, pictures and list to have arrived on a slow phone. */
const SETTLED_MS = 2500

export function useShowFormsReady() {
  useEffect(() => {
    const timer = setTimeout(() => {
      // Offline, or gone after a new version: the form is asked for again when it is opened.
      for (const code of [import('@/components/show-editor/AddShowDialog'), import('@/components/show-editor/EditShowDialog')]) code.catch(() => {})
    }, SETTLED_MS)
    return () => clearTimeout(timer)
  }, [])
}
