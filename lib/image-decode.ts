// Decodes a picked photo in the browser, with its orientation applied, ready to be drawn onto a smaller canvas. Shared by
// the poster and merchandise uploads (lib/image-upload-client.ts) and the profile photo editor (lib/avatar-crop.ts).
//
// The photo is drawn from an <img> element, not from an ImageBitmap, because of iPhones: createImageBitmap makes a second,
// full-size copy of the pixels (about 98 MB for a 24-megapixel photo), which can fail or end the page on iOS. Drawing an
// <img> onto the small canvas needs no such copy.

export interface DecodedImage {
  source: CanvasImageSource
  /** Size as displayed, after the orientation is applied. */
  width: number
  height: number
  /** Frees the decoded pixels. Call it when drawing is finished. */
  release: () => void
}

function decodeWithElement(blob: Blob): Promise<DecodedImage> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const image = new Image()
    const release = () => {
      image.onload = image.onerror = null
      image.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
    const fail = () => { release(); reject(new Error('The image could not be decoded.')) }
    image.onerror = fail
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) return fail()
      resolve({ source: image, width: image.naturalWidth, height: image.naturalHeight, release })
    }
    image.src = url
  })
}

/**
 * Rejects when the browser cannot read the image. An <img> also "loads" a damaged file and draws it as grey blocks, so
 * createImageBitmap checks the file first; scaled to one pixel, it keeps no full-size copy.
 */
export async function decodeImage(bytes: Uint8Array, type: string): Promise<DecodedImage> {
  const blob = new Blob([bytes as BlobPart], { type })
  if (typeof createImageBitmap === 'function') (await createImageBitmap(blob, { resizeWidth: 1, resizeHeight: 1 })).close()
  return decodeWithElement(blob)
}
