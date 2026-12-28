'use client'

import * as React from 'react'
import { FileDown } from 'lucide-react'
import { cn } from '@/lib/utils'

const hasFiles = (event: { dataTransfer: DataTransfer | null }) => Boolean(event.dataTransfer?.types.includes('Files'))

/**
 * While the calling view is on the page, a file dropped beside a drop area does nothing. Without this the browser opens the file and leaves the
 * page, and an unfinished review is gone. Answers whether a file is being dragged over the window.
 */
function useFileDrag(): boolean {
  const [dragging, setDragging] = React.useState(false)
  React.useEffect(() => {
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return
      setDragging(true)
      // An area that takes the file has said so already.
      if (!event.defaultPrevented && event.dataTransfer) event.dataTransfer.dropEffect = 'none'
      event.preventDefault()
    }
    const leave = (event: DragEvent) => { if (event.relatedTarget === null) setDragging(false) }
    const drop = (event: DragEvent) => { setDragging(false); if (hasFiles(event)) event.preventDefault() }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop) }
  }, [])
  return dragging
}

/**
 * An area that takes a dropped file, around the button that opens the file picker. The button stays the way for keyboard, touch and assistive
 * technology; dropping is only a shortcut beside it. The area is outlined as soon as a file is over the window and says so when it is above it.
 */
function FileDrop({ onFiles, label = 'Drop the file here', className, children }: {
  /** What was dropped. More than one is for the caller to refuse. */
  onFiles: (files: File[]) => void
  label?: string
  className?: string
  children: React.ReactNode
}) {
  const near = useFileDrag()
  const [above, setAbove] = React.useState(false)
  return (
    <section
      data-slot="file-drop"
      data-state={above ? 'over' : near ? 'near' : undefined}
      onDragEnter={(event) => { if (hasFiles(event)) setAbove(true) }}
      onDragOver={(event) => { if (hasFiles(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' } }}
      // Moving onto the button inside is not leaving.
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setAbove(false) }}
      onDrop={(event) => {
        setAbove(false)
        if (!hasFiles(event)) return
        event.preventDefault()
        const files = [...event.dataTransfer.files]
        if (files.length) onFiles(files)
      }}
      className={cn('relative grid justify-items-center gap-2.5 rounded-card border border-dashed border-border px-4 py-7 text-center transition-colors data-[state=near]:border-primary data-[state=over]:border-primary', className)}
    >
      {children}
      {above && (
        <div data-slot="drop-overlay" className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 rounded-card border-2 border-dashed border-primary bg-background/95 text-sm font-medium text-foreground">
          <FileDown aria-hidden="true" className="size-5" />
          {label}
        </div>
      )}
    </section>
  )
}

export { FileDrop, useFileDrag }
