'use client'

import * as React from 'react'
import Image from 'next/image'
import { ImagePlus } from 'lucide-react'

import { IMAGE_ACCEPT } from '@/lib/image-limits'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

/**
 * Image upload area shared by the Add/Edit Show dialogs. With no image it is
 * a dashed drop target whose file input is a real, focusable control (the
 * whole area is its label, so click, Enter/Space and drag-and-drop all work);
 * with an image it shows a contained preview plus Change and Remove actions,
 * and dropping another file on it replaces the image, announced by an overlay
 * while the file is held over it. The label names the whole group, so "Change image" and
 * "Remove" say of what. The caller owns the file state and validation.
 */
function ImageDropzone({
  id,
  label,
  hint,
  previewUrl,
  hasImage,
  onSelect,
  onRemove,
  dragHandlers,
  className,
  previewAlt = 'Poster preview',
  replaceLabel = 'Drop to replace image',
}: {
  /** Unique id for the file input (two dropzones may exist on a page). */
  id: string
  label: string
  hint: string
  previewUrl: string | null
  hasImage: boolean
  onSelect: (event: React.ChangeEvent<HTMLInputElement>) => void
  onRemove: () => void
  dragHandlers: Pick<React.HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDragEnter' | 'onDragLeave' | 'onDrop'>
  className?: string
  /** Accessible description of the preview image. */
  previewAlt?: string
  /** Shown over the current image while a file is dragged over it. */
  replaceLabel?: string
}) {
  const [dragging, setDragging] = React.useState(false)
  const labelId = React.useId()
  const replaceHandlers: typeof dragHandlers = {
    onDragOver: dragHandlers.onDragOver,
    onDragEnter: (event) => {
      if (event.dataTransfer?.types.includes('Files')) setDragging(true)
      dragHandlers.onDragEnter?.(event)
    },
    onDragLeave: (event) => {
      // Moving between the preview and its buttons is not leaving.
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
      dragHandlers.onDragLeave?.(event)
    },
    onDrop: (event) => {
      setDragging(false)
      dragHandlers.onDrop?.(event)
    },
  }
  return (
    <div role="group" aria-labelledby={labelId} className={cn('grid gap-1.5', className)}>
      <span id={labelId} className="text-sm font-medium text-foreground">{label}</span>
      {!hasImage ? (
        <label
          htmlFor={id}
          {...dragHandlers}
          data-focus-proxy=""
          className="relative flex cursor-pointer flex-col items-center gap-1.5 rounded-control border-2 border-dashed border-border p-4 text-center text-sm text-muted-foreground transition-colors hover:border-primary hover:bg-accent hover:text-foreground"
        >
          <input id={id} type="file" accept={IMAGE_ACCEPT} onChange={onSelect} className="sr-only" />
          <ImagePlus aria-hidden="true" className="size-5" />
          <span>Click to upload or drag and drop</span>
          <span className="text-xs">{hint}</span>
        </label>
      ) : (
        <div {...replaceHandlers} className="relative grid gap-2">
          {previewUrl && (
            <Image
              src={previewUrl}
              alt={previewAlt}
              width={400}
              height={128}
              className="max-h-32 w-full rounded-control bg-muted object-contain"
            />
          )}
          <div className="flex gap-2">
            <Button asChild variant="outline" className="relative flex-1">
              <label htmlFor={`${id}-change`} data-focus-proxy="">
                <input id={`${id}-change`} type="file" accept={IMAGE_ACCEPT} onChange={onSelect} className="sr-only" />
                Change image
              </label>
            </Button>
            <Button type="button" variant="outline" onClick={onRemove} className="text-danger hover:bg-danger/10">
              Remove
            </Button>
          </div>
          {dragging && (
            <div data-slot="drop-overlay" className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 rounded-control border-2 border-dashed border-primary bg-background/90 text-sm font-medium text-foreground">
              <ImagePlus aria-hidden="true" className="size-5" />
              {replaceLabel}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export { ImageDropzone }
