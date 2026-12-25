'use client'

import { useEffect, useState } from 'react'

/*
 * The member's choice to have "Show Tracker" written on exported images (FT-0388), for an export dialog. `shown` is null until it has
 * been read, so a picture is drawn once; a choice that cannot be read draws the name, as before. A change is applied at once and
 * saved on the account; if it cannot be saved it still applies to this dialog, and `unsaved` says so.
 */
export function useExportBrandName() {
  const [shown, setShown] = useState<boolean | null>(null)
  const [unsaved, setUnsaved] = useState(false)

  useEffect(() => {
    let live = true
    fetch('/api/profile/export-brand-name', { cache: 'no-store' })
      .then(async (response) => (response.ok ? (await response.json()).export_brand_name !== false : true))
      .catch(() => true)
      .then((value) => { if (live) setShown((current) => current ?? value) })
    return () => { live = false }
  }, [])

  const change = async (value: boolean) => {
    setShown(value)
    setUnsaved(false)
    try {
      const response = await fetch('/api/profile/export-brand-name', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ export_brand_name: value }) })
      if (!response.ok) throw new Error()
    } catch {
      setUnsaved(true)
    }
  }

  return { shown, change, unsaved }
}
