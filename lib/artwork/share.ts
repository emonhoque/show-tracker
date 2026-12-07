// Handing a finished PNG to the member: the show artwork and the Recap artwork use the same two ways.

export const isPhone = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  // Revoking at once can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/** Phones get the share sheet when it accepts files; everyone else, and a failed share, gets a download. */
export async function shareOrDownload(blob: Blob, name: string): Promise<'shared' | 'cancelled' | 'downloaded'> {
  const file = new File([blob], name, { type: 'image/png' })
  if (isPhone() && navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return 'shared'
    } catch (error) {
      if ((error as Error).name === 'AbortError') return 'cancelled'
    }
  }
  download(blob, name)
  return 'downloaded'
}
