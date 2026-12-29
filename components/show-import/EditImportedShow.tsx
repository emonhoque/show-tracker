'use client'

import { useCallback, useEffect, useState } from 'react'
import { EditShowDialog } from '@/components/show-editor/EditShowDialog'
import { useToast } from '@/components/ui/toast'
import { hasShowStarted } from '@/lib/attendance'
import type { Show } from '@/lib/types'

/** Edit Show for a show the import just added. It exists now, so this is the ordinary form and saves at once. */
export function EditImportedShow({ showId, onClose }: { showId: string; onClose: () => void }) {
  const { showToast } = useToast()
  const [show, setShow] = useState<Show | null>(null)
  const failed = useCallback(() => { showToast({ title: 'The show could not be opened', type: 'error', duration: 5000 }); onClose() }, [showToast, onClose])
  useEffect(() => {
    let dropped = false
    fetch(`/api/shows/${showId}`, { cache: 'no-store' }).then((response) => (response.ok ? response.json() as Promise<Show> : Promise.reject(new Error('read failed'))))
      .then((found) => { if (!dropped) setShow(found) }).catch(() => { if (!dropped) failed() })
    return () => { dropped = true }
    // Read once for the show it was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showId])
  return <EditShowDialog open mayGroup onOpenChange={(open) => { if (!open) onClose() }} show={show} isPast={show ? hasShowStarted(show.date_time) : false}
    onShowUpdated={() => { showToast({ title: 'Show updated', type: 'success', duration: 4000 }); onClose() }} />
}
