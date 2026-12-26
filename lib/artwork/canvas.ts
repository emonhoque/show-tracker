// The canvas every saved picture is drawn on: made, written as a file and given back in one place. An iPhone keeps a canvas's
// memory until it is collected, and several large ones together end the page, so the size goes to zero as soon as it is done with,
// also when drawing fails.

interface Size { width: number; height: number }

/** Runs `work` with a canvas of this size and gives its memory back afterwards. */
export async function withCanvas<T>({ width, height }: Size, work: (ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement) => T | Promise<T>): Promise<T> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    // A software canvas rasterizes the same way every time; a GPU one varies the anti-aliasing of large type.
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Canvas is unavailable')
    return await work(context, canvas)
  } finally {
    canvas.width = canvas.height = 0
  }
}

/** The canvas as a file, or null when the browser cannot write it. A type it does not know comes back as a PNG: check `type`. */
export function canvasFile(canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try { canvas.toBlob(resolve, type, quality) } catch { resolve(null) }
  })
}

/** A picture as a PNG file. */
export function drawToFile(size: Size, draw: (ctx: CanvasRenderingContext2D) => void): Promise<Blob> {
  return withCanvas(size, async (ctx, canvas) => {
    draw(ctx)
    const file = await canvasFile(canvas)
    if (!file) throw new Error('Could not encode the image')
    return file
  })
}

/** The colours of a picture as RGBA bytes, from a copy of this size. Throws when the browser does not let the page read it. */
export function pixelsOf(source: CanvasImageSource, width: number, height = width): Uint8ClampedArray {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  context.drawImage(source, 0, 0, width, height)
  return context.getImageData(0, 0, width, height).data
}
